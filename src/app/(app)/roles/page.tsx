/**
 * MODUL       : src/app/(app)/roles/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Role & Permission Management — matriks permission per role (dinamis, permission-based).
 */
import { requirePageAuth } from "@/server/auth/session";
import { listRoles } from "@/server/services/user.service";
import { PageHeader } from "@/components/common";
import { RoleMatrix } from "./client";

export const metadata = { title: "Role & Permission" };

export default async function RolesPage() {
  const ctx = await requirePageAuth("role.manage");
  const { roles, permissions } = await listRoles(ctx);
  return (
    <>
      <PageHeader title="Role & Permission" description="Akses ditentukan oleh permission, bukan nama role. Super Admin selalu memiliki seluruh permission." />
      <RoleMatrix
        roles={roles.map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description, isSystem: r.isSystem, users: r._count.users, permissions: r.permissions.map((p) => p.permission.key) }))}
        permissions={permissions.map((p) => ({ key: p.key, group: p.group, description: p.description }))}
      />
    </>
  );
}
