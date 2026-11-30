/**
 * MODUL       : src/app/(app)/tasks/_lib.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Ubah URL search params halaman daftar task -> filter listTasks + opsi dropdown.
 */
import "server-only";
import { db } from "@/server/db";
import type { AuthContext } from "@/server/auth/context";
import type { TaskListFilter } from "@/lib/validation/task";
import { projectVisibilityWhere } from "@/server/services/access";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function filterFromSearchParams(sp: SP): TaskListFilter {
  const status = one(sp.status);
  const priority = one(sp.priority);
  const due = one(sp.due);
  const now = new Date();
  // "Hari ini" = sampai akhir hari WIB (UTC+7, tanpa DST).
  const endToday = new Date(new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10) + "T23:59:59+07:00");
  return {
    q: one(sp.q),
    status: status ? [status as never] : undefined,
    priority: priority ? [priority as never] : undefined,
    projectId: one(sp.projectId),
    categoryId: one(sp.categoryId),
    assigneeId: one(sp.assigneeId),
    overdue: one(sp.overdue) === "1" || undefined,
    dueTo: due === "today" ? endToday : due === "week" ? new Date(endToday.getTime() + 6 * 86400000) : undefined,
    noDueDate: due === "none" || undefined,
    page: Number(one(sp.page) ?? 1) || 1,
    pageSize: 50,
  };
}

export async function filterOptions(ctx: AuthContext) {
  const [projects, categories, users] = await Promise.all([
    db.project.findMany({ where: projectVisibilityWhere(ctx), select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.taskCategory.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.user.findMany({ where: { organizationId: ctx.orgId, isActive: true, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return { projects, categories, users };
}
