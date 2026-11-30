/**
 * ==========================================================
 * MODUL       : src/server/services/activity.service.ts
 * KLASIFIKASI : DATA
 * TUJUAN      : Membaca activity log (read-only) dengan filter + pagination. Tidak ada fungsi ubah/hapus.
 * DIPANGGIL   : halaman /activity
 * RISIKO      : Query tanpa filter organisasi = audit organisasi lain terbaca.
 * ==========================================================
 */
import { db, Prisma } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/auth/context";

export type ActivityFilter = { actorId?: string; action?: string; entityType?: string; projectId?: string; from?: Date; to?: Date; page?: number; pageSize?: number };

export async function listActivity(ctx: AuthContext, f: ActivityFilter = {}) {
  requirePermission(ctx, "activity.view");
  const pageSize = Math.min(Math.max(f.pageSize ?? 50, 1), 200);
  const page = Math.max(f.page ?? 1, 1);
  const where: Prisma.ActivityLogWhereInput = {
    organizationId: ctx.orgId,
    ...(f.actorId ? { actorId: f.actorId } : {}),
    ...(f.action ? { action: { startsWith: f.action } } : {}),
    ...(f.entityType ? { entityType: f.entityType } : {}),
    ...(f.projectId ? { projectId: f.projectId } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
  };
  const [total, items] = await Promise.all([
    db.activityLog.count({ where }),
    db.activityLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  const actorIds = [...new Set(items.map((i) => i.actorId).filter(Boolean))] as string[];
  const names = new Map((await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const actions = await db.activityLog.groupBy({ by: ["action"], where: { organizationId: ctx.orgId }, orderBy: { action: "asc" } });
  return { total, page, pageSize, items: items.map((i) => ({ ...i, actorName: i.actorId ? names.get(i.actorId) ?? "?" : "Sistem" })), actions: actions.map((a) => a.action) };
}
