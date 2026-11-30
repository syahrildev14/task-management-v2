/**
 * ==========================================================
 * MODUL       : src/server/services/workload.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Analisis kapasitas & beban kerja (per member / tim), workload warning, rekomendasi assignee,
 *               rekomendasi rebalancing. Semua berbasis ESTIMASI MENIT + jam kerja aktual.
 * DIPANGGIL   : halaman /workload, /my-capacity, /my-day, dashboard, AI tools (get_employee_workload,
 *               get_available_capacity, recommend_assignee, analyze_team_workload)
 * MEMANGGIL   : db, domain/workload, schedule.service, settings.service
 * RISIKO      : Query N+1 untuk tim besar — semua data dimuat batch (1 query assignment + 1 query segmen).
 * ==========================================================
 */
import { db } from "@/server/db";
import { requireAnyPermission, requirePermission, type AuthContext } from "@/server/auth/context";
import { notFound } from "@/server/errors";
import { getCalculators } from "@/server/services/schedule.service";
import { getSettings } from "@/server/services/settings.service";
import { computeMemberWorkload, rankCandidates, workloadWarnings, type MemberWorkload, type OpenAssignment, type WorkloadWarning } from "@/server/domain/workload";
import { localDateKey } from "@/server/domain/business-hours";
import { writeAudit } from "@/server/audit";

export type MemberWorkloadRow = {
  userId: string;
  name: string;
  position: string | null;
  capacityPercent: number;
  workload: MemberWorkload;
  warnings: WorkloadWarning[];
  assignments: OpenAssignment[];
  todayCapacity: number;
  todayLoad: number;
};

/**
 * Hitung workload untuk sekumpulan user (default: seluruh user aktif organisasi).
 * @param horizonDays panjang jendela perencanaan (default dari settings.workload.horizonDays)
 */
export async function computeWorkloads(orgId: string, opts: { userIds?: string[]; horizonDays?: number; now?: Date } = {}): Promise<MemberWorkloadRow[]> {
  const now = opts.now ?? new Date();
  const settings = await getSettings(orgId);
  const horizonDays = opts.horizonDays ?? settings.workload.horizonDays;
  const users = await db.user.findMany({
    where: { organizationId: orgId, isActive: true, deletedAt: null, ...(opts.userIds ? { id: { in: opts.userIds } } : {}) },
    select: { id: true, name: true, position: true, capacityPercent: true },
    orderBy: { name: "asc" },
  });
  const userIds = users.map((u) => u.id);
  const assignments = await db.taskAssignee.findMany({
    where: { userId: { in: userIds }, isActive: true, task: { organizationId: orgId, deletedAt: null, status: { in: ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA", "REVIEW"] } } },
    include: { task: { include: { _count: { select: { assignees: { where: { isActive: true } } } } } } },
  });
  const taskIds = [...new Set(assignments.map((a) => a.taskId))];
  const segments = await db.taskTimeSegment.findMany({ where: { taskId: { in: taskIds }, userId: { in: userIds } } });
  const calcs = await getCalculators(orgId, userIds);

  const rows: MemberWorkloadRow[] = users.map((u) => {
    const calc = calcs.get(u.id)!;
    const mine: OpenAssignment[] = assignments
      .filter((a) => a.userId === u.id)
      .map((a) => {
        const segs = segments.filter((s) => s.taskId === a.taskId && s.userId === u.id);
        const last = segs.reduce<Date | null>((m, s) => { const t = s.endedAt ?? now; return !m || t > m ? t : m; }, null);
        return {
          taskId: a.taskId, code: a.task.code, title: a.task.title, status: a.task.status, priority: a.task.priority,
          estimatedMinutes: a.task.estimatedMinutes, assigneeCount: a.task._count.assignees,
          actualMinutesByUser: calc.sumSegmentsMinutes(segs, now), startDate: a.task.startDate, dueDate: a.task.dueDate,
          // Tanpa segmen: aktivitas terakhir = waktu assign (untuk deteksi "tidak ada progres").
          lastActivityAt: last ?? a.assignedAt,
        };
      });
    const workload = computeMemberWorkload(mine, calc, { now, horizonDays, capacityPercent: u.capacityPercent, staleHours: settings.workload.staleHours });
    return { userId: u.id, name: u.name, position: u.position, capacityPercent: u.capacityPercent, workload, warnings: [], assignments: mine, todayCapacity: workload.days[0]?.capacity ?? 0, todayLoad: workload.days[0]?.load ?? 0 };
  });

  // Warning butuh rata-rata tim -> dihitung setelah semua member selesai.
  const finite = rows.map((r) => r.workload.utilization).filter((x) => Number.isFinite(x));
  const avg = finite.length ? finite.reduce((s, x) => s + x, 0) / finite.length : 0;
  for (const r of rows) {
    const tz = calcs.get(r.userId)!.timezone;
    const perDay = new Map<string, number>();
    for (const a of r.assignments) if (a.dueDate && a.dueDate >= now && a.status !== "REVIEW") {
      const k = localDateKey(a.dueDate, tz);
      perDay.set(k, (perDay.get(k) ?? 0) + 1);
    }
    r.warnings = workloadWarnings(r.workload, perDay, avg, settings.workload);
  }
  return rows;
}

export async function teamWorkload(ctx: AuthContext, opts: { horizonDays?: number } = {}) {
  requirePermission(ctx, "workload.view");
  const rows = await computeWorkloads(ctx.orgId, opts);
  const totalCap = rows.reduce((s, r) => s + r.workload.totalCapacity, 0);
  const totalLoad = rows.reduce((s, r) => s + r.workload.totalLoad, 0);
  return { rows, totalCapacity: totalCap, totalLoad, utilization: totalCap ? totalLoad / totalCap : 0 };
}

/** Workload milik sendiri (My Capacity / My Day). Tidak butuh workload.view. */
export async function myWorkload(ctx: AuthContext, horizonDays?: number) {
  const [row] = await computeWorkloads(ctx.orgId, { userIds: [ctx.userId], horizonDays });
  if (!row) throw notFound();
  return row;
}

/** candidateUserIds: bila diisi, HANYA user ini yang dinilai (dipakai AI: hanya role Member). Kosong = semua user aktif. */
export type RecommendInput = { estimatedMinutes: number; dueDate?: Date | null; categoryId?: string | null; excludeUserIds?: string[]; taskId?: string | null; candidateUserIds?: string[] };

/**
 * Rekomendasi kandidat assignee. Admin TETAP memutuskan — fungsi ini tidak meng-assign apa pun.
 * Jejak rekomendasi disimpan (assignment_recommendations) untuk audit keputusan.
 */
export async function recommendAssignees(ctx: AuthContext, input: RecommendInput, opts: { log?: boolean; limit?: number } = {}) {
  requireAnyPermission(ctx, ["workload.recommend", "task.assign"]);
  const now = new Date();
  const rows = await computeWorkloads(ctx.orgId, { horizonDays: 30, now, userIds: input.candidateUserIds });
  const calcs = await getCalculators(ctx.orgId, rows.map((r) => r.userId));
  const skills = input.categoryId ? await db.memberSkill.findMany({ where: { organizationId: ctx.orgId, categoryId: input.categoryId } }) : [];
  // Riwayat on-time 90 hari terakhir sebagai informasi PENDUKUNG (bobot kecil).
  const since = new Date(now.getTime() - 90 * 86400000);
  const kpi = await db.taskKpiResult.groupBy({ by: ["userId", "onTime"], where: { organizationId: ctx.orgId, approvedAt: { gte: since } }, _count: { _all: true } });

  const candidates = rows
    .filter((r) => !input.excludeUserIds?.includes(r.userId))
    .map((r) => {
      const calc = calcs.get(r.userId)!;
      const tz = calc.timezone;
      const dueKey = input.dueDate ? localDateKey(input.dueDate, tz) : null;
      // Jendela: hari ini s/d deadline (atau 5 hari kerja ke depan bila tanpa deadline).
      const windowDays = dueKey ? r.workload.days.filter((d) => d.date <= dueKey) : r.workload.days.filter((d) => d.capacity > 0).slice(0, 5);
      const cap = windowDays.reduce((s, d) => s + d.capacity, 0);
      const load = windowDays.reduce((s, d) => s + d.load, 0);
      const onTime = kpi.filter((k) => k.userId === r.userId);
      const total = onTime.reduce((s, k) => s + k._count._all, 0);
      return {
        userId: r.userId, name: r.name, workload: r.workload, windowCapacity: cap, windowLoad: load,
        skillLevel: input.categoryId ? skills.find((s) => s.userId === r.userId)?.level ?? 0 : null,
        onTimeRate: total ? (onTime.find((k) => k.onTime)?._count._all ?? 0) / total : null,
        isAvailableToday: calc.isWorkday(localDateKey(now, tz)),
      };
    });
  const ranked = rankCandidates(candidates, input.estimatedMinutes).slice(0, opts.limit ?? 10);
  const enriched = ranked.map((r) => {
    const row = rows.find((x) => x.userId === r.userId)!;
    return { ...r, totalCapacity: row.workload.totalCapacity, totalLoad: row.workload.totalLoad, backlogMinutes: row.workload.backlogMinutes, todoCount: row.workload.todoCount, warnings: row.warnings.map((w) => w.message) };
  });
  if (opts.log !== false) {
    await db.assignmentRecommendation.create({
      data: { organizationId: ctx.orgId, requestedById: ctx.userId, taskId: input.taskId ?? null, input: { ...input, dueDate: input.dueDate?.toISOString() ?? null }, result: enriched.map((r) => ({ userId: r.userId, score: r.score, fits: r.fits })) },
    });
  }
  return enriched;
}

/**
 * Rekomendasi rebalancing: untuk member overload, usulkan task TODO yang bisa dipindah ke member
 * dengan kapasitas terbesar. Hanya usulan — admin memilih pertahankan/pindah/tambah assignee.
 */
export async function rebalanceSuggestions(ctx: AuthContext) {
  requirePermission(ctx, "workload.manage");
  const settings = await getSettings(ctx.orgId);
  const rows = await computeWorkloads(ctx.orgId);
  const overloaded = rows.filter((r) => r.workload.utilization > settings.workload.overloadUtilization);
  const suggestions: { taskId: string; code: string; title: string; fromUserId: string; fromName: string; toUserId: string; toName: string; minutes: number; reason: string }[] = [];
  const freeMap = new Map(rows.map((r) => [r.userId, r.workload.remainingCapacity]));
  for (const o of overloaded) {
    // Hanya task TODO (belum dimulai) yang wajar dipindah; task berjalan tetap pada pemiliknya.
    const movable = o.assignments.filter((a) => a.status === "TODO" && a.assigneeCount === 1).sort((a, b) => b.estimatedMinutes - a.estimatedMinutes);
    let excess = o.workload.totalLoad - o.workload.totalCapacity;
    for (const t of movable) {
      if (excess <= 0) break;
      const target = rows
        .filter((r) => r.userId !== o.userId && (freeMap.get(r.userId) ?? 0) >= t.estimatedMinutes)
        .sort((a, b) => (freeMap.get(b.userId) ?? 0) - (freeMap.get(a.userId) ?? 0))[0];
      if (!target) continue;
      suggestions.push({
        taskId: t.taskId, code: t.code, title: t.title, fromUserId: o.userId, fromName: o.name, toUserId: target.userId, toName: target.name, minutes: t.estimatedMinutes,
        reason: `${o.name} utilisasi ${Math.round(o.workload.utilization * 100)}%; ${target.name} memiliki sisa kapasitas ${Math.round((freeMap.get(target.userId) ?? 0) / 60)} jam.`,
      });
      freeMap.set(target.userId, (freeMap.get(target.userId) ?? 0) - t.estimatedMinutes);
      excess -= t.estimatedMinutes;
    }
  }
  return { overloaded: overloaded.map((o) => ({ userId: o.userId, name: o.name, utilization: o.workload.utilization })), suggestions };
}

/** Catat pilihan admin atas rekomendasi (dipakai saat admin memilih kandidat dari daftar rekomendasi). */
export async function recordRecommendationChoice(ctx: AuthContext, taskId: string, chosenUserId: string) {
  const rec = await db.assignmentRecommendation.findFirst({ where: { organizationId: ctx.orgId, requestedById: ctx.userId }, orderBy: { createdAt: "desc" } });
  if (rec) await db.assignmentRecommendation.update({ where: { id: rec.id }, data: { chosenUserId, taskId } });
  await writeAudit(db, ctx, { action: "workload.recommendation_chosen", entityType: "task", entityId: taskId, taskId, newValue: { chosenUserId } });
}
