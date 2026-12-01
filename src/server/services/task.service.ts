/**
 * ==========================================================
 * MODUL       : src/server/services/task.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : CRUD task, assignment (single/multi), checklist, tag, query daftar & detail.
 *               Perubahan STATUS tidak dilakukan di sini — lihat task-transition.service.ts.
 * DIPANGGIL   : src/actions/task.ts, AI tools (create/update), automation, proposal approval
 * MEMANGGIL   : db, access.ts, audit, notification.service, schedule.service (actual minutes live)
 * RISIKO      : Assign tanpa cek organisasi = data lintas organisasi; hapus segmen saat reassign = riwayat hilang.
 * ==========================================================
 */
import { db, Prisma, type DbOrTx, type Tx } from "@/server/db";
import { likeSafe } from "@/server/search";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { conflict, forbidden, notFound, validation } from "@/server/errors";
import { notify } from "@/server/services/notification.service";
import {
  assertCategoryInOrg,
  assertProjectInOrg,
  assertUsersInOrg,
  canViewAllTasks,
  getVisibleTaskOrThrow,
  taskVisibilityWhere,
} from "@/server/services/access";
import { taskInputSchema, taskListFilterSchema, taskUpdateSchema, type TaskInput, type TaskListFilter, type TaskUpdateInput } from "@/lib/validation/task";
import { getCalculators } from "@/server/services/schedule.service";
import { availableWorkActions, STATUS_FLAGS } from "@/server/domain/task-lifecycle";
import type { TaskSource } from "@/generated/prisma/enums";

type Actor = { orgId: string; userId: string | null; ip?: string | null; userAgent?: string | null };

export type CreateTaskOptions = {
  source?: TaskSource;
  templateId?: string | null;
  periodKey?: string | null;
};

/** Nomor task berikutnya "T-00042". Increment atomik di baris organization (terkunci selama transaksi). */
async function nextTaskCode(tx: Tx, orgId: string) {
  const org = await tx.organization.update({ where: { id: orgId }, data: { taskSeq: { increment: 1 } }, select: { taskSeq: true } });
  return `T-${String(org.taskSeq).padStart(5, "0")}`;
}

async function upsertTags(tx: Tx, orgId: string, names: string[]) {
  const uniq = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  const ids: string[] = [];
  for (const name of uniq) {
    const tag = await tx.taskTag.upsert({
      where: { organizationId_name: { organizationId: orgId, name } },
      create: { organizationId: orgId, name },
      update: {},
    });
    ids.push(tag.id);
  }
  return ids;
}

/**
 * Inti pembuatan task (tanpa cek permission) — HANYA dipanggil oleh fungsi yang sudah memvalidasi izin
 * (createTask, proposal approval, automation, AI confirmed action). Harus di dalam transaksi.
 */
export async function createTaskInTx(tx: Tx, actor: Actor & { createdById: string }, input: ReturnType<typeof taskInputSchema.parse>, opts: CreateTaskOptions = {}) {
  const code = await nextTaskCode(tx, actor.orgId);
  const task = await tx.task.create({
    data: {
      organizationId: actor.orgId,
      code,
      title: input.title,
      description: input.description ?? null,
      projectId: input.projectId,
      categoryId: input.categoryId,
      priority: input.priority,
      estimatedMinutes: input.estimatedMinutes,
      startDate: input.startDate ?? null,
      dueDate: input.dueDate ?? null,
      // originalDueDate = deadline rencana awal, dasar penilaian on-time KPI.
      originalDueDate: input.dueDate ?? null,
      createdById: actor.createdById,
      source: opts.source ?? "MANUAL",
      templateId: opts.templateId ?? null,
      periodKey: opts.periodKey ?? null,
      checklist: input.checklist.length
        ? { create: input.checklist.map((title, i) => ({ organizationId: actor.orgId, title, position: i })) }
        : undefined,
      assignees: input.assigneeIds.length
        ? { create: [...new Set(input.assigneeIds)].map((userId) => ({ organizationId: actor.orgId, userId, assignedById: actor.userId })) }
        : undefined,
    },
  });
  if (input.tags.length) {
    const tagIds = await upsertTags(tx, actor.orgId, input.tags);
    await tx.taskTagRelation.createMany({ data: tagIds.map((tagId) => ({ taskId: task.id, tagId })) });
  }
  await writeAudit(tx, actor, {
    action: "task.created",
    entityType: "task",
    entityId: task.id,
    taskId: task.id,
    projectId: task.projectId,
    newValue: { code, title: task.title, priority: task.priority, estimatedMinutes: task.estimatedMinutes, dueDate: task.dueDate, assigneeIds: input.assigneeIds, source: task.source },
  });
  if (input.assigneeIds.length) {
    await notify(tx, {
      orgId: actor.orgId,
      actorId: actor.userId,
      recipientIds: input.assigneeIds,
      type: "TASK_ASSIGNED",
      title: `Task baru: ${code} ${task.title}`,
      body: task.dueDate ? `Deadline ${task.dueDate.toISOString()}` : undefined,
      link: `/tasks/${task.id}`,
      entityType: "task",
      entityId: task.id,
    });
  }
  return task;
}

/** Validasi referensi (project/kategori/assignee) di organisasi yang sama. */
async function validateRefs(ctx: AuthContext, input: { projectId?: string | null; categoryId?: string | null; assigneeIds?: string[] }, client: DbOrTx) {
  await assertProjectInOrg(ctx, input.projectId, client);
  await assertCategoryInOrg(ctx, input.categoryId, client);
  if (input.assigneeIds?.length) await assertUsersInOrg(ctx, input.assigneeIds, client);
}

export async function createTask(ctx: AuthContext, raw: TaskInput, opts: CreateTaskOptions = {}) {
  requirePermission(ctx, "task.manage");
  const input = taskInputSchema.parse(raw);
  if (input.assigneeIds.length) requirePermission(ctx, "task.assign");
  await validateRefs(ctx, input, db);
  return db.$transaction((tx) => createTaskInTx(tx, { ...ctx, createdById: ctx.userId }, input, opts));
}

/**
 * Ubah atribut task (bukan status). GUARD: task SELESAI tidak dapat diubah (data dibekukan).
 * ATURAN originalDueDate: hanya ikut berubah selama task belum pernah dimulai (koreksi perencanaan).
 * Setelah dimulai, perubahan deadline tidak menghapus deadline awal (gunakan Perpanjangan Deadline).
 */
export async function updateTask(ctx: AuthContext, taskId: string, raw: TaskUpdateInput) {
  requirePermission(ctx, "task.manage");
  const input = taskUpdateSchema.parse(raw);
  const task = await getVisibleTaskOrThrow(ctx, taskId);
  if (STATUS_FLAGS[task.status].isCompleted) throw forbidden("Task SELESAI tidak dapat diubah.");
  await validateRefs(ctx, { projectId: input.projectId, categoryId: input.categoryId }, db);

  const data: Prisma.TaskUncheckedUpdateInput = {};
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const set = <K extends keyof typeof task>(k: K, v: unknown) => {
    if (v === undefined) return;
    const old = task[k];
    const same = old instanceof Date && v instanceof Date ? old.getTime() === v.getTime() : old === v;
    if (same) return;
    (data as Record<string, unknown>)[k as string] = v;
    before[k as string] = old;
    after[k as string] = v;
  };
  set("title", input.title);
  set("description", input.description);
  set("projectId", input.projectId === undefined ? undefined : input.projectId);
  set("categoryId", input.categoryId === undefined ? undefined : input.categoryId);
  set("priority", input.priority);
  set("estimatedMinutes", input.estimatedMinutes);
  set("startDate", input.startDate);
  set("dueDate", input.dueDate);
  if ("dueDate" in after && (!task.startedAt || !task.originalDueDate)) data.originalDueDate = input.dueDate ?? null;

  return db.$transaction(async (tx) => {
    // Optimistic lock: gagal bila task berubah status bersamaan (mis. di-approve saat diedit).
    const r = await tx.task.updateMany({ where: { id: task.id, version: task.version, status: { not: "SELESAI" } }, data: { ...data, version: { increment: 1 } } as Prisma.TaskUncheckedUpdateManyInput });
    if (!r.count) throw conflict("Task baru saja diubah orang lain. Muat ulang halaman lalu coba lagi.");
    if (input.tags) {
      await tx.taskTagRelation.deleteMany({ where: { taskId } });
      const ids = await upsertTags(tx, ctx.orgId, input.tags);
      if (ids.length) await tx.taskTagRelation.createMany({ data: ids.map((tagId) => ({ taskId, tagId })) });
      after.tags = input.tags;
    }
    if (Object.keys(after).length) {
      await writeAudit(tx, ctx, { action: "task.updated", entityType: "task", entityId: taskId, taskId, projectId: task.projectId, oldValue: before, newValue: after });
      if ("dueDate" in after) {
        await writeAudit(tx, ctx, { action: "task.deadline_changed", entityType: "task", entityId: taskId, taskId, oldValue: { dueDate: task.dueDate }, newValue: { dueDate: input.dueDate } });
      }
      const assignees = await tx.taskAssignee.findMany({ where: { taskId, isActive: true }, select: { userId: true } });
      await notify(tx, {
        orgId: ctx.orgId,
        actorId: ctx.userId,
        recipientIds: assignees.map((a) => a.userId),
        type: "TASK_STATUS_CHANGED",
        title: `${task.code} diperbarui`,
        body: `Perubahan: ${Object.keys(after).join(", ")}`,
        link: `/tasks/${taskId}`,
        entityType: "task",
        entityId: taskId,
      });
    }
    return tx.task.findUniqueOrThrow({ where: { id: taskId } });
  });
}

/** Soft delete. GUARD: task SELESAI tidak boleh dihapus (sumber data KPI). */
export async function deleteTask(ctx: AuthContext, taskId: string) {
  requirePermission(ctx, "task.delete");
  const task = await getVisibleTaskOrThrow(ctx, taskId);
  if (task.status === "SELESAI") throw forbidden("Task SELESAI tidak dapat dihapus karena menjadi dasar KPI.");
  await db.$transaction(async (tx) => {
    const now = new Date();
    await tx.taskTimeSegment.updateMany({ where: { taskId, endedAt: null }, data: { endedAt: now, openKey: null, closeReason: "ADMIN" } });
    await tx.task.update({ where: { id: taskId }, data: { deletedAt: now, version: { increment: 1 } } });
    await writeAudit(tx, ctx, { action: "task.deleted", entityType: "task", entityId: taskId, taskId, projectId: task.projectId, oldValue: { code: task.code, title: task.title, status: task.status } });
  });
}

/**
 * Tetapkan daftar assignee aktif (assign / reassign / tambah / lepas).
 * ATURAN:
 *  - Menambah assignee pertama butuh task.assign; mengubah assignee yang sudah ada butuh task.reassign.
 *  - Assignee yang dilepas: baris task_assignees TIDAK dihapus (isActive=false) dan segmen waktunya
 *    TIDAK dihapus; segmen terbuka miliknya ditutup (closeReason=REASSIGN).
 *  - Task REVIEW/SELESAI tidak dapat diubah assignee-nya (hasil kerja sedang/sudah dinilai).
 */
export async function setAssignees(ctx: AuthContext, taskId: string, userIds: string[], note?: string) {
  const task = await getVisibleTaskOrThrow(ctx, taskId);
  if (task.status === "REVIEW" || task.status === "SELESAI") throw forbidden("Assignee tidak dapat diubah saat task REVIEW atau SELESAI.");
  const target = [...new Set(userIds)];
  if (target.length > 10) throw validation("Maksimal 10 assignee per task.");
  await assertUsersInOrg(ctx, target);

  return db.$transaction(async (tx) => {
    const current = await tx.taskAssignee.findMany({ where: { taskId } });
    const activeIds = current.filter((a) => a.isActive).map((a) => a.userId);
    const toAdd = target.filter((id) => !activeIds.includes(id));
    const toRemove = activeIds.filter((id) => !target.includes(id));
    if (!toAdd.length && !toRemove.length) return { added: [], removed: [] };
    if (activeIds.length === 0) requirePermission(ctx, "task.assign");
    else requirePermission(ctx, "task.reassign");
    if (STATUS_FLAGS[task.status].isWorkState && target.length === 0)
      throw validation("Task yang sedang dikerjakan harus memiliki minimal satu assignee.");

    const now = new Date();
    for (const userId of toAdd) {
      const existing = current.find((a) => a.userId === userId);
      if (existing) await tx.taskAssignee.update({ where: { id: existing.id }, data: { isActive: true, unassignedAt: null, assignedAt: now, assignedById: ctx.userId } });
      else await tx.taskAssignee.create({ data: { organizationId: ctx.orgId, taskId, userId, assignedById: ctx.userId } });
    }
    for (const userId of toRemove) {
      await tx.taskAssignee.updateMany({ where: { taskId, userId }, data: { isActive: false, unassignedAt: now } });
      await tx.taskTimeSegment.updateMany({ where: { taskId, userId, endedAt: null }, data: { endedAt: now, openKey: null, closeReason: "REASSIGN" } });
    }
    // Bila semua yang sedang bekerja dilepas, task AKTIF menjadi JEDA (tidak ada segmen terbuka tersisa).
    if (task.status === "DIKERJAKAN_AKTIF") {
      const open = await tx.taskTimeSegment.count({ where: { taskId, endedAt: null } });
      if (open === 0) await tx.task.update({ where: { id: taskId }, data: { status: "DIKERJAKAN_JEDA" } });
    }
    await tx.task.update({ where: { id: taskId }, data: { version: { increment: 1 } } });
    await writeAudit(tx, ctx, {
      action: activeIds.length ? "task.reassigned" : "task.assigned",
      entityType: "task",
      entityId: taskId,
      taskId,
      projectId: task.projectId,
      oldValue: { assigneeIds: activeIds },
      newValue: { assigneeIds: target, note },
    });
    await notify(tx, { orgId: ctx.orgId, actorId: ctx.userId, recipientIds: toAdd, type: "TASK_ASSIGNED", title: `Anda ditugaskan: ${task.code} ${task.title}`, body: note, link: `/tasks/${taskId}`, entityType: "task", entityId: taskId });
    await notify(tx, { orgId: ctx.orgId, actorId: ctx.userId, recipientIds: toRemove, type: "TASK_UNASSIGNED", title: `Anda dilepas dari ${task.code} ${task.title}`, body: note, link: `/tasks/${taskId}`, entityType: "task", entityId: taskId });
    return { added: toAdd, removed: toRemove };
  });
}

// ------------------------------ Checklist ------------------------------

async function loadChecklistTask(ctx: AuthContext, taskId: string) {
  const task = await getVisibleTaskOrThrow(ctx, taskId);
  // GUARD: checklist dibekukan saat REVIEW/SELESAI (yang sedang/sudah dinilai tidak boleh berubah).
  if (task.status === "REVIEW" || task.status === "SELESAI") throw forbidden("Checklist tidak dapat diubah saat task REVIEW atau SELESAI.");
  return task;
}

async function isActiveAssignee(taskId: string, userId: string, client: DbOrTx = db) {
  return !!(await client.taskAssignee.findFirst({ where: { taskId, userId, isActive: true } }));
}

/** Tambah item checklist: manager atau assignee aktif (assignee boleh memecah pekerjaannya sendiri). */
export async function addChecklistItems(ctx: AuthContext, taskId: string, titles: string[]) {
  const task = await loadChecklistTask(ctx, taskId);
  if (!ctx.permissions.has("task.manage") && !(await isActiveAssignee(taskId, ctx.userId))) throw forbidden();
  const clean = titles.map((t) => t.trim()).filter(Boolean).map((t) => t.slice(0, 255));
  if (!clean.length) throw validation("Judul checklist wajib diisi.");
  return db.$transaction(async (tx) => {
    const max = await tx.taskChecklistItem.aggregate({ where: { taskId }, _max: { position: true } });
    let pos = (max._max.position ?? -1) + 1;
    await tx.taskChecklistItem.createMany({ data: clean.map((title) => ({ organizationId: ctx.orgId, taskId, title, position: pos++ })) });
    await writeAudit(tx, ctx, { action: "checklist.added", entityType: "task", entityId: taskId, taskId, projectId: task.projectId, newValue: { items: clean } });
  });
}

export async function toggleChecklistItem(ctx: AuthContext, itemId: string, isDone: boolean) {
  const item = await db.taskChecklistItem.findFirst({ where: { id: itemId, organizationId: ctx.orgId } });
  if (!item) throw notFound();
  const task = await loadChecklistTask(ctx, item.taskId);
  // ATURAN: menandai checklist = aktivitas kerja -> hanya assignee aktif (atau manager untuk koreksi).
  if (!(await isActiveAssignee(item.taskId, ctx.userId)) && !ctx.permissions.has("task.manage")) throw forbidden("Hanya assignee yang dapat menandai checklist.");
  await db.$transaction(async (tx) => {
    await tx.taskChecklistItem.update({ where: { id: itemId }, data: { isDone, doneAt: isDone ? new Date() : null, doneById: isDone ? ctx.userId : null } });
    await writeAudit(tx, ctx, { action: isDone ? "checklist.checked" : "checklist.unchecked", entityType: "task", entityId: item.taskId, taskId: item.taskId, projectId: task.projectId, newValue: { itemId, title: item.title } });
  });
}

export async function updateChecklistItem(ctx: AuthContext, itemId: string, title: string) {
  requirePermission(ctx, "task.manage");
  const item = await db.taskChecklistItem.findFirst({ where: { id: itemId, organizationId: ctx.orgId } });
  if (!item) throw notFound();
  await loadChecklistTask(ctx, item.taskId);
  const clean = title.trim().slice(0, 255);
  if (!clean) throw validation("Judul checklist wajib diisi.");
  await db.$transaction(async (tx) => {
    await tx.taskChecklistItem.update({ where: { id: itemId }, data: { title: clean } });
    await writeAudit(tx, ctx, { action: "checklist.updated", entityType: "task", entityId: item.taskId, taskId: item.taskId, oldValue: { title: item.title }, newValue: { title: clean } });
  });
}

export async function deleteChecklistItem(ctx: AuthContext, itemId: string) {
  requirePermission(ctx, "task.manage");
  const item = await db.taskChecklistItem.findFirst({ where: { id: itemId, organizationId: ctx.orgId } });
  if (!item) throw notFound();
  await loadChecklistTask(ctx, item.taskId);
  await db.$transaction(async (tx) => {
    await tx.taskChecklistItem.delete({ where: { id: itemId } });
    await writeAudit(tx, ctx, { action: "checklist.deleted", entityType: "task", entityId: item.taskId, taskId: item.taskId, oldValue: { title: item.title, isDone: item.isDone } });
  });
}

// ------------------------------ Query ------------------------------

const PRIORITY_ORDER: Prisma.TaskOrderByWithRelationInput[] = [{ priority: "desc" }];

export async function listTasks(ctx: AuthContext, raw: TaskListFilter = {}) {
  requirePermission(ctx, "task.view");
  const f = taskListFilterSchema.parse(raw);
  const and: Prisma.TaskWhereInput[] = [taskVisibilityWhere(ctx)];
  if (f.mine) and.push({ assignees: { some: { userId: ctx.userId, isActive: true } } });
  // Filter assignee lain hanya untuk manager; non-manager tetap dibatasi taskVisibilityWhere.
  if (f.assigneeId && (canViewAllTasks(ctx) || f.assigneeId === ctx.userId)) and.push({ assignees: { some: { userId: f.assigneeId, isActive: true } } });
  if (f.q) and.push({ OR: [{ title: { contains: likeSafe(f.q) } }, { code: { contains: likeSafe(f.q) } }, { description: { contains: likeSafe(f.q) } }] });
  if (f.status?.length) and.push({ status: { in: f.status } });
  if (f.priority?.length) and.push({ priority: { in: f.priority } });
  if (f.projectId) and.push({ projectId: f.projectId });
  if (f.categoryId) and.push({ categoryId: f.categoryId });
  if (f.overdue) and.push({ dueDate: { lt: new Date() }, status: { in: ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA"] } });
  if (f.dueFrom || f.dueTo) and.push({ dueDate: { ...(f.dueFrom ? { gte: f.dueFrom } : {}), ...(f.dueTo ? { lte: f.dueTo } : {}) } });
  if (f.noDueDate) and.push({ dueDate: null });
  const where: Prisma.TaskWhereInput = { AND: and };
  const orderBy: Prisma.TaskOrderByWithRelationInput[] =
    f.sort === "priority" ? [...PRIORITY_ORDER, { dueDate: "asc" }] : f.sort === "dueDate" ? [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }] : [{ [f.sort]: "desc" }];

  const [total, items] = await Promise.all([
    db.task.count({ where }),
    db.task.findMany({
      where,
      orderBy,
      skip: (f.page - 1) * f.pageSize,
      take: f.pageSize,
      include: {
        project: { select: { id: true, name: true, code: true, color: true } },
        category: { select: { id: true, name: true, color: true } },
        assignees: { where: { isActive: true }, include: { user: { select: { id: true, name: true } } } },
        tags: { include: { tag: true } },
        _count: { select: { checklist: true, comments: { where: { deletedAt: null } }, attachments: { where: { deletedAt: null } } } },
        checklist: { select: { isDone: true } },
      },
    }),
  ]);
  return {
    total,
    page: f.page,
    pageSize: f.pageSize,
    items: items.map((t) => ({
      ...t,
      checklistDone: t.checklist.filter((c) => c.isDone).length,
      checklistTotal: t.checklist.length,
      isOverdue: !!t.dueDate && t.dueDate < new Date() && !["REVIEW", "SELESAI"].includes(t.status),
    })),
  };
}

/**
 * Detail lengkap task + realisasi waktu live per assignee (jam kerja) + aksi yang tersedia untuk ctx.
 */
export async function getTaskDetail(ctx: AuthContext, taskId: string) {
  requirePermission(ctx, "task.view");
  await getVisibleTaskOrThrow(ctx, taskId);
  const task = await db.task.findUniqueOrThrow({
    where: { id: taskId },
    include: {
      project: { select: { id: true, name: true, code: true, color: true } },
      category: true,
      createdBy: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
      assignees: { include: { user: { select: { id: true, name: true, email: true } } }, orderBy: { assignedAt: "asc" } },
      checklist: { orderBy: { position: "asc" } },
      tags: { include: { tag: true } },
      attachments: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
      links: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
      approvals: { orderBy: { createdAt: "desc" } },
      extensions: { orderBy: { createdAt: "desc" } },
      timeSegments: { orderBy: { startedAt: "asc" } },
      kpiResults: true,
    },
  });
  const userIds = [...new Set([...task.assignees.map((a) => a.userId), ...task.timeSegments.map((s) => s.userId)])];
  const calcs = await getCalculators(ctx.orgId, userIds);
  const now = new Date();
  const perUser = userIds.map((uid) => {
    const segs = task.timeSegments.filter((s) => s.userId === uid);
    const frozen = task.assignees.find((a) => a.userId === uid)?.actualMinutes;
    return {
      userId: uid,
      minutes: frozen ?? calcs.get(uid)!.sumSegmentsMinutes(segs, now),
      rawMinutes: Math.floor(segs.reduce((s, x) => s + ((x.endedAt ?? now).getTime() - x.startedAt.getTime()), 0) / 60000),
      openSegment: segs.find((s) => !s.endedAt) ?? null,
      segmentCount: segs.length,
    };
  });
  const activeAssignees = task.assignees.filter((a) => a.isActive);
  const isAssignee = activeAssignees.some((a) => a.userId === ctx.userId);
  const myOpen = task.timeSegments.some((s) => s.userId === ctx.userId && !s.endedAt);
  const otherOpen = task.timeSegments.filter((s) => s.userId !== ctx.userId && !s.endedAt).length;
  const checklistDone = task.checklist.filter((c) => c.isDone).length;
  const facts = {
    status: task.status,
    isActorAssignee: isAssignee,
    actorHasOpenSegment: myOpen,
    otherOpenSegments: otherOpen,
    checklistTotal: task.checklist.length,
    checklistDone,
    canApprove: ctx.permissions.has("task.approve"),
    canAdminister: ctx.permissions.has("task.manage"),
  };
  const userNames = new Map(
    (await db.user.findMany({ where: { id: { in: [...userIds, ...task.approvals.map((a) => a.reviewerId), ...task.extensions.map((e) => e.requesterId)] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]),
  );
  return {
    task,
    perUser: perUser.map((p) => ({ ...p, name: userNames.get(p.userId) ?? "?" })),
    totalMinutes: task.actualMinutes ?? perUser.reduce((s, p) => s + p.minutes, 0),
    userNames: Object.fromEntries(userNames),
    workActions: availableWorkActions(facts),
    facts,
    isOverdue: !!task.dueDate && task.dueDate < now && !["REVIEW", "SELESAI"].includes(task.status),
    permissions: {
      canEdit: ctx.permissions.has("task.manage") && task.status !== "SELESAI",
      canDelete: ctx.permissions.has("task.delete") && task.status !== "SELESAI",
      canAssign: (ctx.permissions.has("task.assign") || ctx.permissions.has("task.reassign")) && !["REVIEW", "SELESAI"].includes(task.status),
      canApprove: facts.canApprove && task.status === "REVIEW",
      canAdmin: ctx.permissions.has("task.manage") && STATUS_FLAGS[task.status].isWorkState,
      canRequestExtension: (ctx.permissions.has("extension.request") && (isAssignee || ctx.permissions.has("task.manage"))) && task.status !== "SELESAI" && !!task.dueDate,
      canManageChecklist: ctx.permissions.has("task.manage") && !["REVIEW", "SELESAI"].includes(task.status),
      canCheck: (isAssignee || ctx.permissions.has("task.manage")) && !["REVIEW", "SELESAI"].includes(task.status),
      canAddChecklist: (isAssignee || ctx.permissions.has("task.manage")) && !["REVIEW", "SELESAI"].includes(task.status),
    },
  };
}

export async function listCategories(ctx: AuthContext) {
  return db.taskCategory.findMany({ where: { organizationId: ctx.orgId }, orderBy: { name: "asc" } });
}

export async function upsertCategory(ctx: AuthContext, input: { id?: string; name: string; color?: string }) {
  requirePermission(ctx, "task.manage");
  const name = input.name.trim();
  if (name.length < 2) throw validation("Nama kategori minimal 2 karakter.");
  return db.$transaction(async (tx) => {
    const c = input.id
      ? await tx.taskCategory.update({ where: { id: (await tx.taskCategory.findFirstOrThrow({ where: { id: input.id, organizationId: ctx.orgId } })).id }, data: { name, color: input.color } })
      : await tx.taskCategory.create({ data: { organizationId: ctx.orgId, name, color: input.color ?? "#64748b" } });
    await writeAudit(tx, ctx, { action: input.id ? "category.updated" : "category.created", entityType: "category", entityId: c.id, newValue: { name, color: input.color } });
    return c;
  });
}
