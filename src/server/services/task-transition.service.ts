/**
 * ==========================================================
 * MODUL       : src/server/services/task-transition.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : TaskTransitionService — SATU-SATUNYA jalur perubahan status task + time segment.
 *               MULAI/HOLD/LANJUT/SUBMIT (assignee), APPROVE/REJECT (approver), jeda/reset administratif.
 * DIPANGGIL   : src/actions/task.ts, test lifecycle
 * MEMANGGIL   : domain/task-lifecycle (aturan), schedule.service (jam kerja), domain/kpi, notification, audit
 * DATA MASUK  : ctx terautentikasi + taskId + aksi (+ alasan/rating)
 * RISIKO      : Race condition (double click, 2 approver bersamaan) -> dicegah dengan:
 *               1) SELECT ... FOR UPDATE pada baris task (serialisasi transisi per task),
 *               2) UPDATE bersyarat status+version (optimistic lock),
 *               3) UNIQUE openKey di task_time_segments (maks 1 segmen terbuka per assignee).
 * ==========================================================
 */
import { db, type Tx } from "@/server/db";
import type { AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { conflict, invalidTransition, notFound, validation } from "@/server/errors";
import { decideTransition, type LifecycleAction } from "@/server/domain/task-lifecycle";
import { computeTaskKpi, parseKpiConfig, DEFAULT_KPI_CONFIG } from "@/server/domain/kpi";
import { getCalculators } from "@/server/services/schedule.service";
import { notify } from "@/server/services/notification.service";
import { approversForTask, taskVisibilityWhere } from "@/server/services/access";
import type { TaskStatus } from "@/generated/prisma/enums";

export type TransitionInput = {
  action: LifecycleAction;
  reason?: string | null;
  qualityRating?: number | null;
  /** Versi task yang dilihat user. Bila berbeda -> CONFLICT (user melihat data basi). */
  expectedVersion?: number;
};

const openKeyOf = (taskId: string, userId: string) => `${taskId}:${userId}`;

/** Kunci baris task selama transaksi. Transisi kedua pada task yang sama menunggu sampai yang pertama commit. */
async function lockTask(tx: Tx, taskId: string) {
  await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId} FOR UPDATE`;
}

/** KPI config aktif organisasi; dibuat otomatis (versi 1 default) bila belum ada. */
async function activeKpiConfig(tx: Tx, orgId: string) {
  const cfg = await tx.kpiConfiguration.findFirst({ where: { organizationId: orgId, isActive: true }, orderBy: { version: "desc" } });
  if (cfg) return cfg;
  return tx.kpiConfiguration.create({ data: { organizationId: orgId, version: 1, isActive: true, config: DEFAULT_KPI_CONFIG, note: "Default awal (dapat dikalibrasi)" } });
}

export async function transitionTask(ctx: AuthContext, taskId: string, input: TransitionInput) {
  const { action } = input;
  if ((action === "REJECT" || action === "ADMIN_PAUSE" || action === "ADMIN_RESET") && !input.reason?.trim())
    throw validation(action === "REJECT" ? "Alasan penolakan wajib diisi." : "Alasan tindakan administratif wajib diisi.");
  if (input.qualityRating != null && (input.qualityRating < 1 || input.qualityRating > 5 || !Number.isInteger(input.qualityRating)))
    throw validation("Rating kualitas harus 1–5.");
  if (!ctx.permissions.has("task.view")) throw notFound("Task tidak ditemukan.");

  const result = await db.$transaction(
    async (tx) => {
      // Visibilitas dicek dulu agar task di luar scope tidak bisa bahkan dikunci.
      const visible = await tx.task.findFirst({ where: { AND: [{ id: taskId }, taskVisibilityWhere(ctx)] }, select: { id: true } });
      if (!visible) throw notFound("Task tidak ditemukan.");
      await lockTask(tx, taskId);

      const task = await tx.task.findUniqueOrThrow({
        where: { id: taskId },
        include: {
          assignees: { where: { isActive: true } },
          checklist: { select: { isDone: true } },
          timeSegments: { where: { endedAt: null } },
        },
      });
      if (input.expectedVersion !== undefined && input.expectedVersion !== task.version)
        throw conflict("Task baru saja berubah. Muat ulang halaman lalu coba lagi.");

      const decision = decideTransition(action, {
        status: task.status,
        isActorAssignee: task.assignees.some((a) => a.userId === ctx.userId),
        actorHasOpenSegment: task.timeSegments.some((s) => s.userId === ctx.userId),
        otherOpenSegments: task.timeSegments.filter((s) => s.userId !== ctx.userId).length,
        checklistTotal: task.checklist.length,
        checklistDone: task.checklist.filter((c) => c.isDone).length,
        canApprove: ctx.permissions.has("task.approve"),
        canAdminister: ctx.permissions.has("task.manage"),
        isDeleted: !!task.deletedAt,
      });
      if (!decision.ok) throw invalidTransition(decision.reason);

      const now = new Date();
      const from = task.status;
      const to: TaskStatus = decision.to;

      // ---------------- Time segments ----------------
      if (decision.segmentOp === "OPEN_ACTOR") {
        try {
          await tx.taskTimeSegment.create({
            data: { organizationId: ctx.orgId, taskId, userId: ctx.userId, startedAt: now, openKey: openKeyOf(taskId, ctx.userId) },
          });
        } catch (e) {
          // P2002 = unique openKey bentrok -> segmen terbuka sudah ada (klik ganda).
          if ((e as { code?: string }).code === "P2002") throw conflict("Anda sudah sedang mengerjakan task ini.");
          throw e;
        }
      } else if (decision.segmentOp === "CLOSE_ACTOR") {
        await tx.taskTimeSegment.updateMany({ where: { openKey: openKeyOf(taskId, ctx.userId) }, data: { endedAt: now, openKey: null, closeReason: "HOLD" } });
      } else if (decision.segmentOp === "CLOSE_ALL") {
        await tx.taskTimeSegment.updateMany({
          where: { taskId, endedAt: null },
          data: { endedAt: now, openKey: null, closeReason: action === "SUBMIT" ? "SUBMIT" : "ADMIN" },
        });
      }

      // ---------------- Data per aksi ----------------
      const data: Record<string, unknown> = { status: to, version: { increment: 1 } };
      let kpiSummary: unknown = undefined;
      if (action === "START" && !task.startedAt) data.startedAt = now;
      if (action === "SUBMIT") data.submittedAt = now;
      if (action === "REJECT") {
        data.rejectionCount = { increment: 1 };
        // submittedAt direset: penilaian on-time memakai submit TERAKHIR yang akhirnya disetujui.
        data.submittedAt = null;
      }
      if (action === "APPROVE") {
        // FREEZE: hitung realisasi menit (jam kerja) per user dari SELURUH segmen (termasuk assignee lama).
        const segments = await tx.taskTimeSegment.findMany({ where: { taskId } });
        const userIds = [...new Set([...segments.map((s) => s.userId), ...task.assignees.map((a) => a.userId)])];
        const calcs = await getCalculators(ctx.orgId, userIds, tx);
        const perUser = new Map<string, number>();
        for (const uid of userIds) perUser.set(uid, calcs.get(uid)!.sumSegmentsMinutes(segments.filter((s) => s.userId === uid), now));
        const totalActual = [...perUser.values()].reduce((s, m) => s + m, 0);
        data.actualMinutes = totalActual;
        data.approvedById = ctx.userId;
        data.approvedAt = now;
        data.qualityRating = input.qualityRating ?? null;
        for (const a of task.assignees) await tx.taskAssignee.update({ where: { id: a.id }, data: { actualMinutes: perUser.get(a.userId) ?? 0 } });

        // KPI per assignee aktif — dihitung SEKALI, menyimpan configId agar tidak berubah retroaktif.
        const cfgRow = await activeKpiConfig(tx, ctx.orgId);
        const cfg = parseKpiConfig(cfgRow.config);
        const share = Math.round(task.estimatedMinutes / Math.max(1, task.assignees.length));
        const results = [];
        for (const a of task.assignees) {
          const actual = perUser.get(a.userId) ?? 0;
          const k = computeTaskKpi(
            { priority: task.priority, submittedAt: task.submittedAt, approvedAt: now, dueDate: task.dueDate, originalDueDate: task.originalDueDate, estimatedMinutes: share, actualMinutes: actual, qualityRating: input.qualityRating ?? null, rejectionCount: task.rejectionCount },
            cfg,
          );
          results.push({ userId: a.userId, ...k });
          await tx.taskKpiResult.create({
            data: {
              organizationId: ctx.orgId, taskId, userId: a.userId, configId: cfgRow.id, onTime: k.onTime, efficient: k.efficient,
              estimatedMinutes: share, actualMinutes: actual, qualityRating: input.qualityRating ?? null, rejectionCount: task.rejectionCount,
              points: k.points, score: k.score, approvedAt: now,
            },
          });
        }
        kpiSummary = { actualMinutes: totalActual, perUser: Object.fromEntries(perUser), results };
      }

      // UPDATE bersyarat: hanya berhasil bila status & version masih sama dengan yang divalidasi.
      const upd = await tx.task.updateMany({ where: { id: taskId, status: from, version: task.version }, data: data as never });
      if (!upd.count) throw conflict("Task baru saja berubah. Muat ulang halaman lalu coba lagi.");

      if (action === "APPROVE" || action === "REJECT") {
        await tx.taskApproval.create({
          data: { organizationId: ctx.orgId, taskId, reviewerId: ctx.userId, action: action === "APPROVE" ? "APPROVED" : "REJECTED", reason: input.reason ?? null, qualityRating: input.qualityRating ?? null },
        });
      }

      await writeAudit(tx, ctx, {
        action: `task.${action.toLowerCase()}`,
        entityType: "task",
        entityId: taskId,
        taskId,
        projectId: task.projectId,
        oldValue: { status: from },
        newValue: { status: to, reason: input.reason ?? undefined, qualityRating: input.qualityRating ?? undefined, kpi: kpiSummary },
      });

      // ---------------- Notifikasi ----------------
      const assigneeIds = task.assignees.map((a) => a.userId);
      const link = `/tasks/${taskId}`;
      const base = { orgId: ctx.orgId, actorId: ctx.userId, link, entityType: "task", entityId: taskId };
      if (action === "SUBMIT") {
        const approvers = await approversForTask(ctx.orgId, task.projectId, "task.approve", tx);
        await notify(tx, { ...base, recipientIds: approvers, type: "TASK_SUBMITTED", title: `${task.code} menunggu review`, body: `${ctx.name} mengirim "${task.title}" untuk review.` });
      } else if (action === "APPROVE") {
        await notify(tx, { ...base, recipientIds: assigneeIds, type: "TASK_APPROVED", title: `${task.code} disetujui`, body: `"${task.title}" telah disetujui oleh ${ctx.name}.` });
      } else if (action === "REJECT") {
        await notify(tx, { ...base, recipientIds: assigneeIds, type: "TASK_REJECTED", title: `${task.code} ditolak`, body: `Alasan: ${input.reason}` });
      } else if (action === "ADMIN_PAUSE" || action === "ADMIN_RESET") {
        await notify(tx, { ...base, recipientIds: assigneeIds, type: "TASK_STATUS_CHANGED", title: `${task.code}: ${action === "ADMIN_PAUSE" ? "dijeda" : "dikembalikan ke TODO"} oleh admin`, body: `Alasan: ${input.reason}` });
      } else if (from !== to) {
        // Multi-assignee: rekan kerja diberi tahu perubahan status oleh assignee lain.
        await notify(tx, { ...base, recipientIds: assigneeIds, type: "TASK_STATUS_CHANGED", title: `${task.code} → ${to.replace(/_/g, " ")}`, body: `Diubah oleh ${ctx.name}` });
      }

      return { from, to, templateId: task.templateId };
    },
    // Timeout 15 detik: approve dengan banyak segmen + KPI butuh lebih dari default 5 detik.
    { timeout: 15000 },
  );

  return result;
}
