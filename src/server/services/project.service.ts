/**
 * ==========================================================
 * MODUL       : src/server/services/project.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : CRUD project, anggota, arsip/aktifkan kembali, ringkasan progres.
 * DIPANGGIL   : src/actions/project.ts, halaman /projects, AI tool search_projects
 * MEMANGGIL   : db, access.ts, audit
 * RISIKO      : Kode project duplikat / anggota lintas organisasi.
 * ==========================================================
 */
import { z } from "zod";
import { db, Prisma } from "@/server/db";
import { likeSafe } from "@/server/search";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { conflict, notFound, validation } from "@/server/errors";
import { assertUsersInOrg, projectVisibilityWhere } from "@/server/services/access";
import { priorityEnum } from "@/lib/validation/task";

const dateOnly = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? new Date(v.slice(0, 10) + "T00:00:00Z") : null));

export const projectSchema = z
  .object({
    name: z.string().trim().min(3).max(150),
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,20}$/, "Kode 2–20 karakter: huruf besar, angka, strip"),
    description: z.string().trim().max(10_000).optional().nullable(),
    ownerId: z.string().min(1, "Owner wajib dipilih"),
    supervisorId: z.string().optional().nullable().transform((v) => v || null),
    memberIds: z.array(z.string()).max(200).default([]),
    startDate: dateOnly,
    targetDate: dateOnly,
    status: z.enum(["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED"]).default("PLANNING"),
    priority: priorityEnum.default("NORMAL"),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#6366f1"),
  })
  .refine((v) => !v.startDate || !v.targetDate || v.startDate <= v.targetDate, { message: "Target selesai harus setelah tanggal mulai", path: ["targetDate"] });
export type ProjectInput = z.input<typeof projectSchema>;

async function syncMembers(tx: Prisma.TransactionClient, orgId: string, projectId: string, ownerId: string, supervisorId: string | null, memberIds: string[]) {
  const desired = new Map<string, "OWNER" | "SUPERVISOR" | "MEMBER">();
  for (const m of memberIds) desired.set(m, "MEMBER");
  if (supervisorId) desired.set(supervisorId, "SUPERVISOR");
  desired.set(ownerId, "OWNER");
  const existing = await tx.projectMember.findMany({ where: { projectId } });
  for (const e of existing) if (!desired.has(e.userId)) await tx.projectMember.delete({ where: { id: e.id } });
  for (const [userId, role] of desired) {
    await tx.projectMember.upsert({
      where: { projectId_userId: { projectId, userId } },
      create: { organizationId: orgId, projectId, userId, role },
      update: { role },
    });
  }
}

export async function createProject(ctx: AuthContext, raw: ProjectInput) {
  requirePermission(ctx, "project.manage");
  const input = projectSchema.parse(raw);
  await assertUsersInOrg(ctx, [input.ownerId, ...(input.supervisorId ? [input.supervisorId] : []), ...input.memberIds]);
  if (await db.project.findFirst({ where: { organizationId: ctx.orgId, code: input.code } })) throw conflict(`Kode project ${input.code} sudah dipakai.`);
  return db.$transaction(async (tx) => {
    const p = await tx.project.create({
      data: {
        organizationId: ctx.orgId, code: input.code, name: input.name, description: input.description ?? null, ownerId: input.ownerId,
        supervisorId: input.supervisorId, startDate: input.startDate, targetDate: input.targetDate, status: input.status, priority: input.priority, color: input.color,
      },
    });
    await syncMembers(tx, ctx.orgId, p.id, input.ownerId, input.supervisorId, input.memberIds);
    await writeAudit(tx, ctx, { action: "project.created", entityType: "project", entityId: p.id, projectId: p.id, newValue: input });
    return p;
  });
}

export async function updateProject(ctx: AuthContext, projectId: string, raw: ProjectInput) {
  requirePermission(ctx, "project.manage");
  const input = projectSchema.parse(raw);
  const p = await db.project.findFirst({ where: { id: projectId, organizationId: ctx.orgId, deletedAt: null } });
  if (!p) throw notFound("Project tidak ditemukan.");
  if (p.status === "ARCHIVED") throw validation("Aktifkan kembali project sebelum mengubahnya.");
  await assertUsersInOrg(ctx, [input.ownerId, ...(input.supervisorId ? [input.supervisorId] : []), ...input.memberIds]);
  if (input.code !== p.code && (await db.project.findFirst({ where: { organizationId: ctx.orgId, code: input.code } }))) throw conflict(`Kode project ${input.code} sudah dipakai.`);
  return db.$transaction(async (tx) => {
    const updated = await tx.project.update({
      where: { id: projectId },
      data: {
        code: input.code, name: input.name, description: input.description ?? null, ownerId: input.ownerId, supervisorId: input.supervisorId,
        startDate: input.startDate, targetDate: input.targetDate, status: input.status, priority: input.priority, color: input.color,
      },
    });
    await syncMembers(tx, ctx.orgId, projectId, input.ownerId, input.supervisorId, input.memberIds);
    await writeAudit(tx, ctx, { action: "project.updated", entityType: "project", entityId: projectId, projectId, oldValue: p, newValue: input });
    return updated;
  });
}

/** Arsip: project tidak menerima task baru. Status sebelumnya disimpan untuk aktivasi kembali. */
export async function archiveProject(ctx: AuthContext, projectId: string, archive: boolean) {
  requirePermission(ctx, "project.manage");
  const p = await db.project.findFirst({ where: { id: projectId, organizationId: ctx.orgId, deletedAt: null } });
  if (!p) throw notFound("Project tidak ditemukan.");
  if (archive === (p.status === "ARCHIVED")) return p;
  return db.$transaction(async (tx) => {
    const u = await tx.project.update({
      where: { id: projectId },
      data: archive
        ? { status: "ARCHIVED", statusBeforeArchive: p.status, archivedAt: new Date() }
        : { status: p.statusBeforeArchive ?? "ACTIVE", statusBeforeArchive: null, archivedAt: null },
    });
    await writeAudit(tx, ctx, { action: archive ? "project.archived" : "project.reactivated", entityType: "project", entityId: projectId, projectId, oldValue: { status: p.status }, newValue: { status: u.status } });
    return u;
  });
}

export async function listProjects(ctx: AuthContext, opts: { status?: string; q?: string; includeArchived?: boolean } = {}) {
  requirePermission(ctx, "project.view");
  const where: Prisma.ProjectWhereInput = {
    AND: [
      projectVisibilityWhere(ctx),
      opts.status ? { status: opts.status as never } : opts.includeArchived ? {} : { status: { not: "ARCHIVED" } },
      opts.q ? { OR: [{ name: { contains: likeSafe(opts.q) } }, { code: { contains: likeSafe(opts.q) } }] } : {},
    ],
  };
  const projects = await db.project.findMany({
    where,
    orderBy: [{ status: "asc" }, { name: "asc" }],
    include: { owner: { select: { id: true, name: true } }, supervisor: { select: { id: true, name: true } }, _count: { select: { members: true } } },
  });
  // Agregasi status per project dalam 1 query (hindari N+1).
  const counts = await db.task.groupBy({
    by: ["projectId", "status"],
    where: { organizationId: ctx.orgId, deletedAt: null, projectId: { in: projects.map((p) => p.id) } },
    _count: { _all: true },
  });
  const overdue = await db.task.groupBy({
    by: ["projectId"],
    where: { organizationId: ctx.orgId, deletedAt: null, projectId: { in: projects.map((p) => p.id) }, dueDate: { lt: new Date() }, status: { in: ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA"] } },
    _count: { _all: true },
  });
  return projects.map((p) => {
    const rows = counts.filter((c) => c.projectId === p.id);
    const total = rows.reduce((s, r) => s + r._count._all, 0);
    const done = rows.find((r) => r.status === "SELESAI")?._count._all ?? 0;
    return { ...p, taskTotal: total, taskDone: done, progress: total ? done / total : 0, overdue: overdue.find((o) => o.projectId === p.id)?._count._all ?? 0 };
  });
}

export async function getProjectDetail(ctx: AuthContext, projectId: string) {
  requirePermission(ctx, "project.view");
  const p = await db.project.findFirst({
    where: { AND: [{ id: projectId }, projectVisibilityWhere(ctx)] },
    include: {
      owner: { select: { id: true, name: true } },
      supervisor: { select: { id: true, name: true } },
      members: { include: { user: { select: { id: true, name: true, email: true, position: true } } }, orderBy: { role: "asc" } },
    },
  });
  if (!p) throw notFound("Project tidak ditemukan.");
  const stats = await db.task.groupBy({ by: ["status"], where: { projectId, deletedAt: null }, _count: { _all: true }, _sum: { estimatedMinutes: true } });
  return { project: p, stats };
}
