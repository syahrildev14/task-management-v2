/**
 * ==========================================================
 * MODUL       : src/server/services/dashboard.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Angka & seri data dashboard admin / member — SELURUHNYA dari query database (tanpa dummy).
 * DIPANGGIL   : halaman /dashboard, /my-day
 * MEMANGGIL   : db, workload.service, kpi.service, schedule.service
 * RISIKO      : Query berat pada tabel besar -> memakai groupBy/count dan index (organizationId,status) & (dueDate).
 * ==========================================================
 */
import { db } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { computeWorkloads } from "@/server/services/workload.service";
import { getOrgCalculator } from "@/server/services/schedule.service";
import { addDaysKey, localDateKey, localTimeToUtc } from "@/server/domain/business-hours";
import { taskVisibilityWhere } from "@/server/services/access";
import { bucketKey, bucketLabel, parseDashboardFilter, previousRange, type DashboardFilter } from "@/lib/dashboard-filter";

const OPEN = ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA"] as const;

/**
 * Dashboard admin. Filter (lib/dashboard-filter.ts):
 *  - PERIODE (from–to, tanggal lokal org) → grafik penyelesaian/produktivitas, on-time rate, performa member,
 *    kartu "dibuat/selesai pada periode" (+ pembanding periode sebelumnya), aktivitas terbaru.
 *  - PROJECT / MEMBER / PRIORITAS → seluruh angka task (termasuk kondisi saat ini & overdue).
 *  - Kapasitas/heatmap workload = 10 hari KE DEPAN (bukan periode lampau); hanya ikut filter member.
 */
export async function adminDashboard(ctx: AuthContext, filter?: DashboardFilter) {
  requirePermission(ctx, "dashboard.viewAll");
  const orgId = ctx.orgId;
  const now = new Date();
  const calc = await getOrgCalculator(orgId);
  const tz = calc.timezone;
  const f = filter ?? parseDashboardFilter({}, localDateKey(now, tz));
  const since = localTimeToUtc(f.fromKey, "00:00", tz);
  const until = localTimeToUtc(addDaysKey(f.toKey, 1), "00:00", tz);
  const [pFrom, pTo] = previousRange(f);
  const prevSince = localTimeToUtc(pFrom, "00:00", tz);
  const prevUntil = localTimeToUtc(addDaysKey(pTo, 1), "00:00", tz);

  const base = { organizationId: orgId, deletedAt: null };
  // Lingkup task: snapshot memakai assignee AKTIF; data historis (selesai/dibuat) memakai assignee kapan pun.
  const dims = { ...(f.projectId && { projectId: f.projectId }), ...(f.priority && { priority: f.priority }) };
  const scopeNow = { ...base, ...dims, ...(f.userId && { assignees: { some: { userId: f.userId, isActive: true } } }) };
  const scopeHist = { ...base, ...dims, ...(f.userId && { assignees: { some: { userId: f.userId } } }) };
  const kpiWhere = (gte: Date, lt: Date) => ({
    organizationId: orgId,
    approvedAt: { gte, lt },
    ...(f.userId && { userId: f.userId }),
    ...((f.projectId || f.priority) && { task: dims }),
  });

  const [activeUsers, projects, byStatus, overdue, completed, kpiRows, recent, projectRows, allWorkloads, createdInPeriod, prevCompleted, prevKpi] = await Promise.all([
    db.user.count({ where: { organizationId: orgId, isActive: true, deletedAt: null } }),
    db.project.count({ where: { organizationId: orgId, deletedAt: null, status: { not: "ARCHIVED" } } }),
    db.task.groupBy({ by: ["status"], where: scopeNow, _count: { _all: true } }),
    db.task.findMany({ where: { ...scopeNow, status: { in: [...OPEN] }, dueDate: { lt: now } }, select: { id: true, dueDate: true, priority: true } }),
    db.task.findMany({ where: { ...scopeHist, status: "SELESAI", approvedAt: { gte: since, lt: until } }, select: { approvedAt: true, createdAt: true, estimatedMinutes: true, actualMinutes: true } }),
    db.taskKpiResult.findMany({ where: kpiWhere(since, until), select: { onTime: true, userId: true, points: true, score: true, approvedAt: true } }),
    db.activityLog.findMany({
      where: { organizationId: orgId, createdAt: { gte: since, lt: until }, ...(f.projectId && { projectId: f.projectId }), ...(f.userId && { actorId: f.userId }) },
      orderBy: { createdAt: "desc" },
      take: 12,
    }),
    db.project.findMany({
      where: { organizationId: orgId, deletedAt: null, ...(f.projectId ? { id: f.projectId } : { status: { in: ["ACTIVE", "PLANNING", "ON_HOLD"] } }) },
      select: { id: true, name: true, color: true },
      take: 12,
    }),
    computeWorkloads(orgId, { horizonDays: 10, now }),
    db.task.count({ where: { ...scopeHist, createdAt: { gte: since, lt: until } } }),
    db.task.count({ where: { ...scopeHist, status: "SELESAI", approvedAt: { gte: prevSince, lt: prevUntil } } }),
    db.taskKpiResult.findMany({ where: kpiWhere(prevSince, prevUntil), select: { onTime: true } }),
  ]);
  const workloads = f.userId ? allWorkloads.filter((w) => w.userId === f.userId) : allWorkloads;

  const statusCount = Object.fromEntries(byStatus.map((b) => [b.status, b._count._all])) as Record<string, number>;
  const totalTasks = byStatus.reduce((s, b) => s + b._count._all, 0);

  // Seri penyelesaian & produktivitas per ember (harian / mingguan / bulanan) — tanggal lokal organisasi.
  const g = f.granularity;
  type Point = { date: string; label: string; completed: number; actualMinutes: number; estimatedMinutes: number; onTime: number; late: number };
  const daily = new Map<string, Point>();
  for (let k = f.fromKey; k <= f.toKey; k = addDaysKey(k, 1)) {
    const bk = bucketKey(k, g);
    if (!daily.has(bk)) daily.set(bk, { date: bk, label: bucketLabel(bk, g), completed: 0, actualMinutes: 0, estimatedMinutes: 0, onTime: 0, late: 0 });
  }
  for (const c of completed) {
    const d = daily.get(bucketKey(localDateKey(c.approvedAt!, tz), g));
    if (d) { d.completed++; d.actualMinutes += c.actualMinutes ?? 0; d.estimatedMinutes += c.estimatedMinutes; }
  }
  for (const k of kpiRows) {
    const d = daily.get(bucketKey(localDateKey(k.approvedAt, tz), g));
    if (d) { if (k.onTime) d.onTime++; else d.late++; }
  }

  // Overdue analysis: umur keterlambatan.
  const buckets = { "< 1 hari": 0, "1–3 hari": 0, "3–7 hari": 0, "> 7 hari": 0 };
  for (const o of overdue) {
    const ageD = (now.getTime() - o.dueDate!.getTime()) / 86400000;
    if (ageD < 1) buckets["< 1 hari"]++; else if (ageD < 3) buckets["1–3 hari"]++; else if (ageD < 7) buckets["3–7 hari"]++; else buckets["> 7 hari"]++;
  }

  // Progres project (1 query groupBy) — ikut filter member/prioritas.
  const pg = await db.task.groupBy({ by: ["projectId", "status"], where: { ...scopeNow, projectId: { in: projectRows.map((p) => p.id) } }, _count: { _all: true } });
  const projectProgress = projectRows.map((p) => {
    const rows = pg.filter((r) => r.projectId === p.id);
    const total = rows.reduce((s, r) => s + r._count._all, 0);
    const done = rows.find((r) => r.status === "SELESAI")?._count._all ?? 0;
    return { ...p, total, done, progress: total ? Math.round((done / total) * 100) : 0 };
  });

  const userNames = new Map(allWorkloads.map((w) => [w.userId, w.name]));
  const perf = new Map<string, { name: string; completed: number; onTime: number; points: number }>();
  for (const k of kpiRows) {
    const p = perf.get(k.userId) ?? { name: userNames.get(k.userId) ?? "?", completed: 0, onTime: 0, points: 0 };
    p.completed++; p.onTime += +k.onTime; p.points += k.points;
    perf.set(k.userId, p);
  }

  const teamCap = workloads.reduce((s, w) => s + w.workload.totalCapacity, 0);
  const teamLoad = workloads.reduce((s, w) => s + w.workload.totalLoad, 0);
  // Kapasitas & beban HARI INI (hari pertama horizon workload = hari ini, tanggal lokal org).
  const todayCap = workloads.reduce((s, w) => s + (w.workload.days[0]?.capacity ?? 0), 0);
  const todayLoad = workloads.reduce((s, w) => s + (w.workload.days[0]?.load ?? 0), 0);
  const actorIds = [...new Set(recent.map((r) => r.actorId).filter(Boolean))] as string[];
  const actorNames = new Map((await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const rate = (rows: { onTime: boolean }[]) => (rows.length ? rows.filter((k) => k.onTime).length / rows.length : null);

  return {
    filter: f,
    cards: {
      activeUsers, projects, totalTasks,
      done: statusCount.SELESAI ?? 0,
      running: (statusCount.DIKERJAKAN_AKTIF ?? 0) + (statusCount.DIKERJAKAN_JEDA ?? 0),
      review: statusCount.REVIEW ?? 0,
      todo: statusCount.TODO ?? 0,
      overdue: overdue.length,
      teamCapacity: teamCap, teamLoad, utilization: teamCap ? teamLoad / teamCap : 0,
      todayCapacity: todayCap, todayLoad, todayUtilization: todayCap ? todayLoad / todayCap : 0,
      completionRate: totalTasks ? (statusCount.SELESAI ?? 0) / totalTasks : 0,
      onTimeRate: rate(kpiRows) ?? 0,
      hasOnTimeData: kpiRows.length > 0,
      // Periode terpilih vs periode sebelumnya (panjang sama).
      createdInPeriod,
      completedInPeriod: completed.length,
      prevCompleted,
      prevOnTimeRate: rate(prevKpi),
    },
    statusDistribution: ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA", "REVIEW", "SELESAI"].map((s) => ({ status: s, count: statusCount[s] ?? 0 })),
    daily: [...daily.values()],
    heatmap: workloads.map((w) => ({ userId: w.userId, name: w.name, days: w.workload.days.map((d) => ({ date: d.date, capacity: d.capacity, load: d.load })) })),
    workloadDistribution: workloads.map((w) => ({ name: w.name, load: w.workload.totalLoad, capacity: w.workload.totalCapacity, utilization: Number.isFinite(w.workload.utilization) ? w.workload.utilization : 9.99, warnings: w.warnings.length })),
    memberPerformance: [...perf.values()].sort((a, b) => b.points - a.points).slice(0, 10),
    projectProgress,
    overdueBuckets: Object.entries(buckets).map(([label, count]) => ({ label, count })),
    recent: recent.map((r) => ({ ...r, actorName: r.actorId ? actorNames.get(r.actorId) ?? "?" : "Sistem" })),
  };
}

/** Data My Day / dashboard member: task prioritas, overdue, deadline, aktif, kapasitas hari ini, rekomendasi berikutnya. */
export async function myDay(ctx: AuthContext) {
  const now = new Date();
  const calc = await getOrgCalculator(ctx.orgId);
  const tz = calc.timezone;
  const todayKey = localDateKey(now, tz);
  const endToday = localTimeToUtc(addDaysKey(todayKey, 1), "00:00", tz);
  const startToday = localTimeToUtc(todayKey, "00:00", tz);
  const tasks = await db.task.findMany({
    where: { AND: [taskVisibilityWhere(ctx), { assignees: { some: { userId: ctx.userId, isActive: true } }, status: { in: ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA", "REVIEW"] } }] },
    include: { project: { select: { name: true, color: true } }, checklist: { select: { isDone: true } }, timeSegments: { where: { userId: ctx.userId, endedAt: null }, select: { id: true } } },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }],
  });
  const enriched = tasks.map((t) => ({ ...t, isOverdue: !!t.dueDate && t.dueDate < now && t.status !== "REVIEW", working: t.timeSegments.length > 0, checklistDone: t.checklist.filter((c) => c.isDone).length, checklistTotal: t.checklist.length }));
  const prioWeight = { URGENT: 4, HIGH: 3, NORMAL: 2, LOW: 1 } as const;
  // Rekomendasi berikutnya: task yang dapat dikerjakan, diurutkan overdue > deadline terdekat > prioritas.
  const next = enriched
    .filter((t) => (t.status === "TODO" || t.status === "DIKERJAKAN_JEDA") && !t.working)
    .sort((a, b) => +b.isOverdue - +a.isOverdue || (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity) || prioWeight[b.priority] - prioWeight[a.priority])
    .slice(0, 3);
  const [completedToday, pendingRequests] = await Promise.all([
    db.taskKpiResult.count({ where: { userId: ctx.userId, approvedAt: { gte: startToday } } }),
    db.deadlineExtension.count({ where: { requesterId: ctx.userId, status: "PENDING" } }),
  ]);
  return {
    todayKey,
    active: enriched.filter((t) => t.working || t.status === "DIKERJAKAN_AKTIF"),
    overdue: enriched.filter((t) => t.isOverdue),
    dueToday: enriched.filter((t) => t.dueDate && t.dueDate >= startToday && t.dueDate < endToday),
    upcoming: enriched.filter((t) => t.dueDate && t.dueDate >= endToday).slice(0, 8),
    priority: enriched.filter((t) => (t.priority === "URGENT" || t.priority === "HIGH") && t.status !== "REVIEW"),
    inReview: enriched.filter((t) => t.status === "REVIEW"),
    next,
    all: enriched,
    completedToday,
    pendingRequests,
  };
}
