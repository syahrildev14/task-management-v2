/**
 * MODUL       : src/app/(app)/users/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : User Management — buat user (tanpa self-signup), ubah, aktif/nonaktif, skill, override permission.
 */
import { requirePageAuth } from "@/server/auth/session";
import { listUsers } from "@/server/services/user.service";
import { db } from "@/server/db";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/common";
import { formatDateTime } from "@/lib/format";
import { ALL_PERMISSIONS } from "@/lib/permissions";
import { UserDialog, ToggleActiveButton, SkillsDialog, OverridesDialog } from "./client";

export const metadata = { title: "User" };

export default async function UsersPage({ searchParams }: PageProps<"/users">) {
  const ctx = await requirePageAuth("user.view");
  const sp = await searchParams;
  const [users, roles, categories, overrides] = await Promise.all([
    listUsers(ctx, { includeInactive: true, q: typeof sp.q === "string" ? sp.q : undefined }),
    db.role.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true, key: true }, orderBy: { createdAt: "asc" } }),
    db.taskCategory.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true } }),
    db.userPermission.findMany({ where: { user: { organizationId: ctx.orgId } }, include: { permission: true } }),
  ]);
  const canManage = ctx.permissions.has("user.manage");
  const canRoles = ctx.permissions.has("role.manage");
  return (
    <>
      <PageHeader title="User Management" description={`${users.filter((u) => u.isActive).length} aktif dari ${users.length} user · tidak ada registrasi publik`} actions={canManage && <UserDialog roles={roles} />} />
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Nama</TableHead><TableHead className="hidden md:table-cell">Email</TableHead><TableHead>Role</TableHead><TableHead className="hidden lg:table-cell">Skill</TableHead><TableHead className="hidden lg:table-cell">Login terakhir</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Aksi</TableHead></TableRow></TableHeader>
          <TableBody>
            {users.map((u) => (
              <TableRow key={u.id} className={u.isActive ? "" : "opacity-60"}>
                <TableCell><div className="font-medium">{u.name}</div><div className="text-xs text-muted-foreground">{u.position ?? "-"}{u.capacityPercent !== 100 && ` · kapasitas ${u.capacityPercent}%`}</div></TableCell>
                <TableCell className="hidden text-sm md:table-cell">{u.email}</TableCell>
                <TableCell className="text-xs">{u.roles.map((r) => r.role.name).join(", ")}</TableCell>
                <TableCell className="hidden text-xs lg:table-cell">{u.skills.map((s) => `${s.category.name} ${s.level}`).join(", ") || "-"}</TableCell>
                <TableCell className="hidden text-xs lg:table-cell">{formatDateTime(u.lastLoginAt)}</TableCell>
                <TableCell><span className={`rounded px-1.5 py-0.5 text-xs ${u.isActive ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-slate-100 text-slate-600 dark:bg-slate-800"}`}>{u.isActive ? "Aktif" : "Nonaktif"}</span></TableCell>
                <TableCell>
                  {canManage && (
                    <div className="flex justify-end gap-1">
                      <UserDialog roles={roles} user={{ id: u.id, name: u.name, email: u.email, position: u.position ?? "", phone: u.phone ?? "", roleIds: u.roles.map((r) => r.role.id), capacityPercent: u.capacityPercent }} />
                      <SkillsDialog userId={u.id} name={u.name} categories={categories} skills={u.skills.map((s) => ({ categoryId: s.categoryId, level: s.level }))} />
                      {canRoles && <OverridesDialog userId={u.id} name={u.name} all={ALL_PERMISSIONS} current={overrides.filter((o) => o.userId === u.id).map((o) => ({ key: o.permission.key, granted: o.granted }))} />}
                      {u.id !== ctx.userId && <ToggleActiveButton id={u.id} active={u.isActive} name={u.name} />}
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
