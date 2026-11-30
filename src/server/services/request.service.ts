/**
 * ==========================================================
 * MODUL       : src/server/services/request.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Alur pengajuan & approval: (1) pengajuan task oleh member, (2) perpanjangan deadline,
 *               (3) penyesuaian beban kerja. Keputusan final hanya bisa diambil SEKALI.
 * DIPANGGIL   : src/actions/request.ts, halaman /approvals dan /my-requests
 * MEMANGGIL   : db, task.service (createTaskInTx, setAssignees), access, audit, notification
 * RISIKO      : Keputusan ganda (2 approver klik bersamaan) -> dicegah UPDATE ... WHERE status='PENDING'.
 * ==========================================================
 */
import { z } from "zod";
import { db, type Tx } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { conflict, forbidden, notFound, validation } from "@/server/errors";
import { notify } from "@/server/services/notification.service";
import { approversForTask, assertCategoryInOrg, assertProjectInOrg, assertUsersInOrg, getVisibleTaskOrThrow, usersWithPermission } from "@/server/services/access";
import { createTaskInTx, setAssignees } from "@/server/services/task.service";
import { taskInputSchema, priorityEnum, MAX_ESTIMATE_MINUTES } from "@/lib/validation/task";
import type { WorkloadRequestType } from "@/generated/prisma/enums";

/** Klaim keputusan secara atomik. @returns true bila berhasil mengklaim (status masih PENDING). */
async function claimDecision(tx: Tx, model: "taskProposal" | "deadlineExtension" | "workloadAdjustmentRequest", id: string, data: Record<string, unknown>) {
  const r = await (tx[model] as unknown as { updateMany: (a: unknown) => Promise<{ count: number }> }).updateMany({ where: { id, status: "PENDING" }, data });
  if (!r.count) throw conflict("Pengajuan ini sudah diputuskan sebelumnya.");
}

// ======================= 1. Pengajuan task (task proposal) =======================

export const proposalSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(10_000).optional().nullable(),
  projectId: z.string().optional().nullable().transform((v) => v || null),
  categoryId: z.string().optional().nullable().transform((v) => v || null),
  priority: priorityEnum.default("NORMAL"),
  estimatedMinutes: z.coerce.number().int().min(0).max(MAX_ESTIMATE_MINUTES).default(0),
  dueDate: z.coerce.date().optional().nullable(),
});

/** ATURAN: pengajuan BUKAN task aktif sampai disetujui. */
export async function createProposal(ctx: AuthContext, raw: z.input<typeof proposalSchema>) {
  requirePermission(ctx, "task.proposeOwn");
  const input = proposalSchema.parse(raw);
  await assertProjectInOrg(ctx, input.projectId);
  await assertCategoryInOrg(ctx, input.categoryId);
  return db.$transaction(async (tx) => {
    const p = await tx.taskProposal.create({ data: { organizationId: ctx.orgId, proposerId: ctx.userId, ...input, dueDate: input.dueDate ?? null } });
    await writeAudit(tx, ctx, { action: "proposal.created", entityType: "task_proposal", entityId: p.id, newValue: input });
    await notify(tx, { orgId: ctx.orgId, actorId: ctx.userId, recipientIds: await approversForTask(ctx.orgId, input.projectId, "task.approve", tx), type: "TASK_PROPOSAL", title: `Pengajuan task dari ${ctx.name}`, body: input.title, link: "/approvals?tab=proposals", entityType: "task_proposal", entityId: p.id });
    return p;
  });
}

export async function cancelProposal(ctx: AuthContext, id: string) {
  const p = await db.taskProposal.findFirst({ where: { id, organizationId: ctx.orgId, proposerId: ctx.userId } });
  if (!p) throw notFound();
  await db.$transaction(async (tx) => {
    await claimDecision(tx, "taskProposal", id, { status: "CANCELLED", reviewedAt: new Date() });
    await writeAudit(tx, ctx, { action: "proposal.cancelled", entityType: "task_proposal", entityId: id });
  });
}

/**
 * Setujui/tolak pengajuan. Disetujui -> menjadi task normal dengan proposer sebagai assignee.
 * Ditolak -> alasan WAJIB disimpan.
 */
export async function decideProposal(ctx: AuthContext, id: string, decision: { approve: boolean; reason?: string; overrides?: { estimatedMinutes?: number; dueDate?: Date | null; priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT" } }) {
  requirePermission(ctx, "task.approve");
  const p = await db.taskProposal.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!p) throw notFound("Pengajuan tidak ditemukan.");
  if (p.proposerId === ctx.userId && !ctx.roleKeys.includes("super_admin")) throw forbidden("Anda tidak dapat menyetujui pengajuan sendiri.");
  if (!decision.approve && !decision.reason?.trim()) throw validation("Alasan penolakan wajib diisi.");

  return db.$transaction(async (tx) => {
    const now = new Date();
    if (!decision.approve) {
      await claimDecision(tx, "taskProposal", id, { status: "REJECTED", reviewerId: ctx.userId, reviewedAt: now, rejectionReason: decision.reason!.trim() });
      await writeAudit(tx, ctx, { action: "proposal.rejected", entityType: "task_proposal", entityId: id, newValue: { reason: decision.reason } });
      await notify(tx, { orgId: ctx.orgId, actorId: ctx.userId, recipientIds: [p.proposerId], type: "TASK_PROPOSAL", title: `Pengajuan "${p.title}" ditolak`, body: `Alasan: ${decision.reason}`, link: "/my-requests", entityType: "task_proposal", entityId: id });
      return null;
    }
    await claimDecision(tx, "taskProposal", id, { status: "APPROVED", reviewerId: ctx.userId, reviewedAt: now });
    const input = taskInputSchema.parse({
      title: p.title, description: p.description, projectId: p.projectId, categoryId: p.categoryId,
      priority: decision.overrides?.priority ?? p.priority, estimatedMinutes: decision.overrides?.estimatedMinutes ?? p.estimatedMinutes,
      dueDate: decision.overrides?.dueDate !== undefined ? decision.overrides.dueDate : p.dueDate, assigneeIds: [p.proposerId],
    });
    const task = await createTaskInTx(tx, { orgId: ctx.orgId, userId: ctx.userId, createdById: p.proposerId, ip: ctx.ip, userAgent: ctx.userAgent }, input, { source: "PROPOSAL" });
    await tx.taskProposal.update({ where: { id }, data: { taskId: task.id } });
    await writeAudit(tx, ctx, { action: "proposal.approved", entityType: "task_proposal", entityId: id, taskId: task.id, newValue: { taskId: task.id, overrides: decision.overrides } });
    await notify(tx, { orgId: ctx.orgId, actorId: ctx.userId, recipientIds: [p.proposerId], type: "TASK_PROPOSAL", title: `Pengajuan "${p.title}" disetujui`, body: `Menjadi task ${task.code}`, link: `/tasks/${task.id}`, entityType: "task", entityId: task.id });
    return task;
  });
}

// ======================= 2. Perpanjangan deadline =======================

export const extensionSchema = z.object({
  taskId: z.string().min(1),
  requestedDueDate: z.coerce.date(),
  reason: z.string().trim().min(5, "Alasan minimal 5 karakter").max(5000),
  additionalMinutes: z.coerce.number().int().min(0).max(MAX_ESTIMATE_MINUTES).default(0),
  evidenceAttachmentId: z.string().optional().nullable(),
});

export async function requestExtension(ctx: AuthContext, raw: z.input<typeof extensionSchema>) {
  requirePermission(ctx, "extension.request");
  const input = extensionSchema.parse(raw);
  const task = await getVisibleTaskOrThrow(ctx, input.taskId);
  const isAssignee = !!(await db.taskAssignee.findFirst({ where: { taskId: task.id, userId: ctx.userId, isActive: true } }));
  if (!isAssignee && !ctx.permissions.has("task.manage")) throw forbidden("Hanya assignee atau admin yang dapat mengajukan perpanjangan.");
  if (task.status === "SELESAI") throw validation("Task sudah SELESAI.");
  if (!task.dueDate) throw validation("Task belum memiliki deadline.");
  if (input.requestedDueDate <= task.dueDate) throw validation("Deadline baru harus setelah deadline saat ini.");
  if (await db.deadlineExtension.findFirst({ where: { taskId: task.id, status: "PENDING" } })) throw conflict("Masih ada permintaan perpanjangan yang menunggu keputusan untuk task ini.");
  if (input.evidenceAttachmentId && !(await db.taskAttachment.findFirst({ where: { id: input.evidenceAttachmentId, taskId: task.id, deletedAt: null } })))
    throw notFound("Lampiran bukti tidak ditemukan pada task ini.");

  return db.$transaction(async (tx) => {
    const e = await tx.deadlineExtension.create({
      data: { organizationId: ctx.orgId, taskId: task.id, requesterId: ctx.userId, currentDueDate: task.dueDate, requestedDueDate: input.requestedDueDate, additionalMinutes: input.additionalMinutes, reason: input.reason, evidenceAttachmentId: input.evidenceAttachmentId ?? null },
    });
    await writeAudit(tx, ctx, { action: "extension.requested", entityType: "deadline_extension", entityId: e.id, taskId: task.id, projectId: task.projectId, newValue: { requestedDueDate: input.requestedDueDate, additionalMinutes: input.additionalMinutes, reason: input.reason } });
    await notify(tx, { orgId: ctx.orgId, actorId: ctx.userId, recipientIds: await approversForTask(ctx.orgId, task.projectId, "extension.approve", tx), type: "EXTENSION_REQUESTED", title: `Perpanjangan deadline ${task.code}`, body: `${ctx.name}: ${input.reason.slice(0, 150)}`, link: "/approvals?tab=extensions", entityType: "deadline_extension", entityId: e.id });
    return e;
  });
}

/**
 * Putuskan perpanjangan. Disetujui -> dueDate diperbarui (originalDueDate TETAP), estimasi bisa ditambah.
 * Ditolak -> task tidak berubah.
 */
export async function decideExtension(ctx: AuthContext, id: string, d: { approve: boolean; note?: string; approvedDueDate?: Date; approvedAdditionalMinutes?: number }) {
  requirePermission(ctx, "extension.approve");
  const e = await db.deadlineExtension.findFirst({ where: { id, organizationId: ctx.orgId }, include: { task: true } });
  if (!e) throw notFound("Permintaan tidak ditemukan.");
  if (!d.approve && !d.note?.trim()) throw validation("Alasan penolakan wajib diisi.");
  const newDue = d.approvedDueDate ?? e.requestedDueDate;
  const addMin = Math.max(0, Math.round(d.approvedAdditionalMinutes ?? e.additionalMinutes));
  if (d.approve && e.task.status === "SELESAI") throw validation("Task sudah SELESAI.");
  if (d.approve && e.task.dueDate && newDue <= e.task.dueDate) throw validation("Deadline yang disetujui harus setelah deadline saat ini.");

  return db.$transaction(async (tx) => {
    const now = new Date();
    await claimDecision(tx, "deadlineExtension", id, {
      status: d.approve ? "APPROVED" : "REJECTED", decidedById: ctx.userId, decidedAt: now, decisionNote: d.note?.trim() || null,
      approvedDueDate: d.approve ? newDue : null, approvedAdditionalMinutes: d.approve ? addMin : null,
    });
    if (d.approve) {
      await tx.task.update({
        where: { id: e.taskId },
        data: {
          dueDate: newDue,
          // originalDueDate diisi bila sebelumnya kosong; bila sudah ada TIDAK diubah (dasar on-time KPI).
          originalDueDate: e.task.originalDueDate ?? e.task.dueDate,
          estimatedMinutes: { increment: addMin },
          version: { increment: 1 },
        },
      });
    }
    await writeAudit(tx, ctx, {
      action: d.approve ? "extension.approved" : "extension.rejected", entityType: "deadline_extension", entityId: id, taskId: e.taskId, projectId: e.task.projectId,
      oldValue: { dueDate: e.task.dueDate, estimatedMinutes: e.task.estimatedMinutes },
      newValue: d.approve ? { dueDate: newDue, estimatedMinutes: e.task.estimatedMinutes + addMin, note: d.note } : { note: d.note },
    });
    const assignees = await tx.taskAssignee.findMany({ where: { taskId: e.taskId, isActive: true }, select: { userId: true } });
    await notify(tx, {
      orgId: ctx.orgId, actorId: ctx.userId, recipientIds: [e.requesterId, ...assignees.map((a) => a.userId)], type: "EXTENSION_DECIDED",
      title: `Perpanjangan ${e.task.code} ${d.approve ? "disetujui" : "ditolak"}`, body: d.approve ? `Deadline baru: ${newDue.toISOString()}` : `Alasan: ${d.note}`, link: `/tasks/${e.taskId}`, entityType: "task", entityId: e.taskId,
    });
  });
}

// ======================= 3. Penyesuaian beban kerja =======================

export const workloadRequestSchema = z.object({
  type: z.enum(["REQUEST_HELP", "TRANSFER_TASK", "ADJUST_DEADLINE", "CAPACITY_FULL"]),
  taskId: z.string().optional().nullable().transform((v) => v || null),
  suggestedUserId: z.string().optional().nullable().transform((v) => v || null),
  suggestedDueDate: z.coerce.date().optional().nullable(),
  reason: z.string().trim().min(5, "Alasan minimal 5 karakter").max(5000),
});

export const WORKLOAD_REQUEST_LABELS: Record<WorkloadRequestType, string> = {
  REQUEST_HELP: "Minta bantuan anggota lain",
  TRANSFER_TASK: "Pindahkan task ke anggota lain",
  ADJUST_DEADLINE: "Sesuaikan deadline",
  CAPACITY_FULL: "Kapasitas sudah penuh",
};

/** ATURAN: request TIDAK mengubah task apa pun sampai admin menyetujui dan menerapkan perubahan. */
export async function createWorkloadRequest(ctx: AuthContext, raw: z.input<typeof workloadRequestSchema>) {
  const input = workloadRequestSchema.parse(raw);
  if (input.type !== "CAPACITY_FULL" && !input.taskId) throw validation("Pilih task yang terkait.");
  if (input.taskId) {
    const t = await getVisibleTaskOrThrow(ctx, input.taskId);
    const mine = await db.taskAssignee.findFirst({ where: { taskId: t.id, userId: ctx.userId, isActive: true } });
    if (!mine) throw forbidden("Anda hanya dapat mengajukan penyesuaian untuk task milik sendiri.");
    if (t.status === "SELESAI" || t.status === "REVIEW") throw validation("Task REVIEW/SELESAI tidak dapat disesuaikan.");
  }
  if (input.suggestedUserId) await assertUsersInOrg(ctx, [input.suggestedUserId]);
  if (input.type === "ADJUST_DEADLINE" && !input.suggestedDueDate) throw validation("Isi usulan deadline baru.");
  return db.$transaction(async (tx) => {
    const r = await tx.workloadAdjustmentRequest.create({ data: { organizationId: ctx.orgId, requesterId: ctx.userId, ...input, suggestedDueDate: input.suggestedDueDate ?? null } });
    await writeAudit(tx, ctx, { action: "workload_request.created", entityType: "workload_request", entityId: r.id, taskId: input.taskId, newValue: input });
    await notify(tx, { orgId: ctx.orgId, actorId: ctx.userId, recipientIds: await usersWithPermission(ctx.orgId, "workload.manage", tx), type: "WORKLOAD_ADJUSTMENT", title: `Penyesuaian beban: ${WORKLOAD_REQUEST_LABELS[input.type]}`, body: `${ctx.name}: ${input.reason.slice(0, 150)}`, link: "/approvals?tab=workload", entityType: "workload_request", entityId: r.id });
    return r;
  });
}

/**
 * Putuskan request penyesuaian beban. Bila disetujui, admin MEMILIH perubahan yang diterapkan
 * (tambah assignee / pindah assignee / ubah deadline); perubahan dijalankan via business logic task.service.
 */
export async function decideWorkloadRequest(
  ctx: AuthContext,
  id: string,
  d: { approve: boolean; note?: string; apply?: { addAssigneeId?: string; transferToUserId?: string; newDueDate?: Date } },
) {
  requirePermission(ctx, "workload.manage");
  const r = await db.workloadAdjustmentRequest.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!r) throw notFound();
  if (!d.approve && !d.note?.trim()) throw validation("Alasan penolakan wajib diisi.");

  // Klaim dulu (transaksi kecil) agar keputusan tidak ganda; perubahan task dijalankan setelahnya
  // lewat service resmi (yang punya transaksi & audit sendiri).
  await db.$transaction(async (tx) => {
    await claimDecision(tx, "workloadAdjustmentRequest", id, { status: d.approve ? "APPROVED" : "REJECTED", decidedById: ctx.userId, decidedAt: new Date(), decisionNote: d.note?.trim() || null, appliedChanges: d.apply ?? undefined });
    await writeAudit(tx, ctx, { action: d.approve ? "workload_request.approved" : "workload_request.rejected", entityType: "workload_request", entityId: id, taskId: r.taskId, newValue: { note: d.note, apply: d.apply } });
  });

  if (d.approve && r.taskId && d.apply) {
    const current = await db.taskAssignee.findMany({ where: { taskId: r.taskId, isActive: true }, select: { userId: true } });
    let ids = current.map((c) => c.userId);
    if (d.apply.addAssigneeId) ids = [...new Set([...ids, d.apply.addAssigneeId])];
    if (d.apply.transferToUserId) ids = [...ids.filter((x) => x !== r.requesterId), d.apply.transferToUserId];
    if (d.apply.addAssigneeId || d.apply.transferToUserId) await setAssignees(ctx, r.taskId, ids, `Penyesuaian beban kerja: ${d.note ?? ""}`.trim());
    if (d.apply.newDueDate) {
      const { updateTask } = await import("@/server/services/task.service");
      await updateTask(ctx, r.taskId, { dueDate: d.apply.newDueDate });
    }
  }
  await db.$transaction(async (tx) => {
    await notify(tx, { orgId: ctx.orgId, actorId: ctx.userId, recipientIds: [r.requesterId], type: "WORKLOAD_ADJUSTMENT", title: `Permintaan penyesuaian beban ${d.approve ? "disetujui" : "ditolak"}`, body: d.note, link: "/my-requests", entityType: "workload_request", entityId: id });
  });
}

// ======================= Daftar =======================

export async function myRequests(ctx: AuthContext) {
  const [proposals, extensions, workload] = await Promise.all([
    db.taskProposal.findMany({ where: { organizationId: ctx.orgId, proposerId: ctx.userId }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.deadlineExtension.findMany({ where: { organizationId: ctx.orgId, requesterId: ctx.userId }, include: { task: { select: { id: true, code: true, title: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.workloadAdjustmentRequest.findMany({ where: { organizationId: ctx.orgId, requesterId: ctx.userId }, include: { task: { select: { id: true, code: true, title: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  return { proposals, extensions, workload };
}

export async function pendingApprovals(ctx: AuthContext) {
  const can = (p: Parameters<typeof ctx.permissions.has>[0]) => ctx.permissions.has(p);
  const [reviews, proposals, extensions, workload] = await Promise.all([
    can("task.approve")
      ? db.task.findMany({ where: { organizationId: ctx.orgId, deletedAt: null, status: "REVIEW" }, include: { assignees: { where: { isActive: true }, include: { user: { select: { id: true, name: true } } } }, project: { select: { name: true, color: true } }, checklist: { select: { isDone: true } } }, orderBy: { submittedAt: "asc" } })
      : [],
    can("task.approve") ? db.taskProposal.findMany({ where: { organizationId: ctx.orgId, status: "PENDING" }, orderBy: { createdAt: "asc" } }) : [],
    can("extension.approve") ? db.deadlineExtension.findMany({ where: { organizationId: ctx.orgId, status: "PENDING" }, include: { task: { select: { id: true, code: true, title: true, dueDate: true, estimatedMinutes: true } } }, orderBy: { createdAt: "asc" } }) : [],
    can("workload.manage") ? db.workloadAdjustmentRequest.findMany({ where: { organizationId: ctx.orgId, status: "PENDING" }, include: { task: { select: { id: true, code: true, title: true, dueDate: true } } }, orderBy: { createdAt: "asc" } }) : [],
  ]);
  const ids = new Set<string>();
  proposals.forEach((p) => ids.add(p.proposerId));
  extensions.forEach((e) => ids.add(e.requesterId));
  workload.forEach((w) => { ids.add(w.requesterId); if (w.suggestedUserId) ids.add(w.suggestedUserId); });
  const names = Object.fromEntries((await db.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return { reviews, proposals, extensions, workload, names };
}
