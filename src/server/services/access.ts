/**
 * ==========================================================
 * MODUL       : src/server/services/access.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Aturan visibilitas data (scope organisasi + scope kepemilikan) yang dipakai ulang semua service.
 * DIPANGGIL   : task.service, project.service, comment/attachment, AI tools, dashboard
 * MEMANGGIL   : db
 * RISIKO      : Where-clause salah = IDOR (user membaca task/project orang lain atau organisasi lain).
 * ==========================================================
 */
import { db, Prisma, type DbOrTx } from "@/server/db";
import type { AuthContext } from "@/server/auth/context";
import { forbidden, notFound } from "@/server/errors";
import type { PermissionKey } from "@/lib/permissions";

/** Manager = boleh melihat seluruh task organisasi. */
export function canViewAllTasks(ctx: AuthContext) {
  return ctx.permissions.has("task.manage") || ctx.permissions.has("dashboard.viewAll") || ctx.permissions.has("task.approve");
}

export function canViewAllProjects(ctx: AuthContext) {
  return ctx.permissions.has("project.viewAll") || ctx.permissions.has("project.manage");
}

/**
 * Where-clause task yang boleh dilihat ctx.
 * ATURAN: selalu dibatasi organizationId + deletedAt null. Non-manager hanya melihat task
 * yang ia kerjakan (sekarang/dulu) atau task di project tempat ia menjadi anggota.
 */
export function taskVisibilityWhere(ctx: AuthContext): Prisma.TaskWhereInput {
  const base: Prisma.TaskWhereInput = { organizationId: ctx.orgId, deletedAt: null };
  if (canViewAllTasks(ctx)) return base;
  return {
    ...base,
    OR: [
      { assignees: { some: { userId: ctx.userId } } },
      { createdById: ctx.userId },
      { project: { members: { some: { userId: ctx.userId } } } },
    ],
  };
}

export function projectVisibilityWhere(ctx: AuthContext): Prisma.ProjectWhereInput {
  const base: Prisma.ProjectWhereInput = { organizationId: ctx.orgId, deletedAt: null };
  if (canViewAllProjects(ctx)) return base;
  return {
    ...base,
    OR: [{ ownerId: ctx.userId }, { supervisorId: ctx.userId }, { members: { some: { userId: ctx.userId } } }],
  };
}

/** Ambil task bila terlihat oleh ctx; lempar NOT_FOUND (bukan FORBIDDEN) agar keberadaan task tidak bocor. */
export async function getVisibleTaskOrThrow(ctx: AuthContext, taskId: string, client: DbOrTx = db) {
  const t = await client.task.findFirst({ where: { AND: [{ id: taskId }, taskVisibilityWhere(ctx)] } });
  if (!t) throw notFound("Task tidak ditemukan.");
  return t;
}

/** Pastikan sejumlah user milik organisasi ctx & aktif. Mencegah assign ke user organisasi lain. */
export async function assertUsersInOrg(ctx: AuthContext, userIds: string[], client: DbOrTx = db) {
  const uniq = [...new Set(userIds)];
  if (!uniq.length) return [];
  const users = await client.user.findMany({
    where: { id: { in: uniq }, organizationId: ctx.orgId, isActive: true, deletedAt: null },
    select: { id: true, name: true },
  });
  if (users.length !== uniq.length) throw notFound("Sebagian user tidak ditemukan atau nonaktif.");
  return users;
}

export async function assertProjectInOrg(ctx: AuthContext, projectId: string | null | undefined, client: DbOrTx = db) {
  if (!projectId) return null;
  const p = await client.project.findFirst({ where: { id: projectId, organizationId: ctx.orgId, deletedAt: null } });
  if (!p) throw notFound("Project tidak ditemukan.");
  if (p.status === "ARCHIVED") throw forbidden("Project sudah diarsipkan.");
  return p;
}

export async function assertCategoryInOrg(ctx: AuthContext, categoryId: string | null | undefined, client: DbOrTx = db) {
  if (!categoryId) return null;
  const c = await client.taskCategory.findFirst({ where: { id: categoryId, organizationId: ctx.orgId } });
  if (!c) throw notFound("Kategori tidak ditemukan.");
  return c;
}

/**
 * User aktif yang memiliki permission tertentu (via role, super_admin, atau override).
 * Dipakai untuk menentukan penerima notifikasi approval.
 */
export async function usersWithPermission(orgId: string, perm: PermissionKey, client: DbOrTx = db): Promise<string[]> {
  const users = await client.user.findMany({
    where: {
      organizationId: orgId,
      isActive: true,
      deletedAt: null,
      OR: [
        { roles: { some: { role: { key: "super_admin" } } } },
        { roles: { some: { role: { permissions: { some: { permission: { key: perm } } } } } } },
        { permissionOverride: { some: { granted: true, permission: { key: perm } } } },
      ],
    },
    select: { id: true, permissionOverride: { where: { granted: false, permission: { key: perm } }, select: { userId: true } }, roles: { select: { role: { select: { key: true } } } } },
  });
  return users
    .filter((u) => u.roles.some((r) => r.role.key === "super_admin") || u.permissionOverride.length === 0)
    .map((u) => u.id);
}

/**
 * Penerima notifikasi approval untuk task: supervisor/owner project (bila punya task.approve),
 * fallback seluruh approver organisasi.
 */
export async function approversForTask(orgId: string, projectId: string | null, perm: PermissionKey = "task.approve", client: DbOrTx = db) {
  const approvers = await usersWithPermission(orgId, perm, client);
  if (projectId) {
    const p = await client.project.findUnique({ where: { id: projectId }, select: { ownerId: true, supervisorId: true } });
    const preferred = [p?.supervisorId, p?.ownerId].filter((x): x is string => !!x && approvers.includes(x));
    if (preferred.length) return preferred;
  }
  return approvers;
}
