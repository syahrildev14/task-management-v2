/**
 * ==========================================================
 * MODUL       : src/server/services/user.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Manajemen user oleh admin (tanpa self-signup), role & permission dinamis, skill member, profil.
 * DIPANGGIL   : src/actions/user.ts, src/actions/role.ts, halaman /users /roles /profile, AI tool search_employees
 * MEMANGGIL   : db, password.ts, audit
 * RISIKO      : Admin menurunkan/menonaktifkan super admin terakhir = organisasi terkunci (dicegah).
 * ==========================================================
 */
import { z } from "zod";
import { db } from "@/server/db";
import { likeSafe } from "@/server/search";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { hashPassword, passwordPolicy } from "@/server/auth/password";
import { conflict, forbidden, notFound, validation } from "@/server/errors";
import { ALL_PERMISSIONS, type PermissionKey } from "@/lib/permissions";

export const userCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email("Email tidak valid").max(190),
  position: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  password: passwordPolicy,
  roleIds: z.array(z.string()).min(1, "Pilih minimal satu role"),
  capacityPercent: z.coerce.number().int().min(0).max(200).default(100),
  mustChangePassword: z.boolean().default(true),
});
export const userUpdateSchema = userCreateSchema.omit({ password: true, mustChangePassword: true }).extend({ password: passwordPolicy.optional().or(z.literal("")) });

const userSelect = {
  id: true, name: true, email: true, position: true, phone: true, isActive: true, capacityPercent: true, lastLoginAt: true, createdAt: true, mustChangePassword: true,
  roles: { select: { role: { select: { id: true, key: true, name: true } } } },
} as const;

async function assertRolesInOrg(ctx: AuthContext, roleIds: string[]) {
  const roles = await db.role.findMany({ where: { id: { in: roleIds }, organizationId: ctx.orgId } });
  if (roles.length !== new Set(roleIds).size) throw notFound("Role tidak ditemukan.");
  // GUARD: hanya super admin yang boleh memberikan role super_admin (mencegah eskalasi oleh administrator).
  if (roles.some((r) => r.key === "super_admin") && !ctx.roleKeys.includes("super_admin")) throw forbidden("Hanya Super Admin yang dapat memberikan role Super Admin.");
  return roles;
}

async function countActiveSuperAdmins(orgId: string, excludeUserId?: string) {
  return db.user.count({ where: { organizationId: orgId, isActive: true, deletedAt: null, roles: { some: { role: { key: "super_admin" } } }, ...(excludeUserId ? { id: { not: excludeUserId } } : {}) } });
}

export async function listUsers(ctx: AuthContext, opts: { q?: string; includeInactive?: boolean } = {}) {
  requirePermission(ctx, "user.view");
  return db.user.findMany({
    where: {
      organizationId: ctx.orgId, deletedAt: null, ...(opts.includeInactive ? {} : { isActive: true }),
      ...(opts.q ? { OR: [{ name: { contains: likeSafe(opts.q) } }, { email: { contains: likeSafe(opts.q) } }, { position: { contains: likeSafe(opts.q) } }] } : {}),
    },
    select: { ...userSelect, skills: { include: { category: true } } },
    orderBy: { name: "asc" },
  });
}

/** Daftar ringkas user aktif untuk dropdown (assignee picker dll). Tidak butuh user.view. */
export async function listUserOptions(ctx: AuthContext) {
  return db.user.findMany({ where: { organizationId: ctx.orgId, isActive: true, deletedAt: null }, select: { id: true, name: true, position: true }, orderBy: { name: "asc" } });
}

export async function createUser(ctx: AuthContext, raw: z.input<typeof userCreateSchema>) {
  requirePermission(ctx, "user.manage");
  const input = userCreateSchema.parse(raw);
  await assertRolesInOrg(ctx, input.roleIds);
  if (await db.user.findUnique({ where: { email: input.email } })) throw conflict("Email sudah terdaftar.");
  const passwordHash = await hashPassword(input.password);
  return db.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        organizationId: ctx.orgId, name: input.name, email: input.email, position: input.position ?? null, phone: input.phone ?? null,
        passwordHash, capacityPercent: input.capacityPercent, mustChangePassword: input.mustChangePassword,
        roles: { create: input.roleIds.map((roleId) => ({ roleId })) },
      },
      select: userSelect,
    });
    await writeAudit(tx, ctx, { action: "user.created", entityType: "user", entityId: u.id, newValue: { name: u.name, email: u.email, roleIds: input.roleIds } });
    return u;
  });
}

export async function updateUser(ctx: AuthContext, userId: string, raw: z.input<typeof userUpdateSchema>) {
  requirePermission(ctx, "user.manage");
  const input = userUpdateSchema.parse(raw);
  const user = await db.user.findFirst({ where: { id: userId, organizationId: ctx.orgId, deletedAt: null }, include: { roles: { include: { role: true } } } });
  if (!user) throw notFound("User tidak ditemukan.");
  const roles = await assertRolesInOrg(ctx, input.roleIds);
  const wasSuper = user.roles.some((r) => r.role.key === "super_admin");
  if (wasSuper && !ctx.roleKeys.includes("super_admin")) throw forbidden("Hanya Super Admin yang dapat mengubah akun Super Admin.");
  if (wasSuper && !roles.some((r) => r.key === "super_admin") && (await countActiveSuperAdmins(ctx.orgId, userId)) === 0)
    throw validation("Tidak dapat mencabut role Super Admin terakhir.");
  if (input.email !== user.email && (await db.user.findUnique({ where: { email: input.email } }))) throw conflict("Email sudah terdaftar.");
  const passwordHash = input.password ? await hashPassword(input.password) : undefined;
  return db.$transaction(async (tx) => {
    await tx.userRole.deleteMany({ where: { userId } });
    const u = await tx.user.update({
      where: { id: userId },
      data: {
        name: input.name, email: input.email, position: input.position ?? null, phone: input.phone ?? null, capacityPercent: input.capacityPercent,
        ...(passwordHash ? { passwordHash, mustChangePassword: true } : {}),
        roles: { create: input.roleIds.map((roleId) => ({ roleId })) },
      },
      select: userSelect,
    });
    // Reset password oleh admin -> seluruh sesi user dicabut.
    if (passwordHash) await tx.session.deleteMany({ where: { userId } });
    await writeAudit(tx, ctx, {
      action: "user.updated", entityType: "user", entityId: userId,
      oldValue: { name: user.name, email: user.email, roleIds: user.roles.map((r) => r.roleId), capacityPercent: user.capacityPercent },
      newValue: { name: input.name, email: input.email, roleIds: input.roleIds, capacityPercent: input.capacityPercent, passwordReset: !!passwordHash },
    });
    return u;
  });
}

/** Aktif/nonaktif. User nonaktif: sesi dicabut -> tidak bisa login atau memakai API. */
export async function setUserActive(ctx: AuthContext, userId: string, isActive: boolean) {
  requirePermission(ctx, "user.manage");
  if (userId === ctx.userId && !isActive) throw validation("Anda tidak dapat menonaktifkan akun sendiri.");
  const user = await db.user.findFirst({ where: { id: userId, organizationId: ctx.orgId, deletedAt: null }, include: { roles: { include: { role: true } } } });
  if (!user) throw notFound("User tidak ditemukan.");
  const isSuper = user.roles.some((r) => r.role.key === "super_admin");
  if (isSuper && !ctx.roleKeys.includes("super_admin")) throw forbidden("Hanya Super Admin yang dapat menonaktifkan Super Admin.");
  if (!isActive && isSuper && (await countActiveSuperAdmins(ctx.orgId, userId)) === 0) throw validation("Tidak dapat menonaktifkan Super Admin terakhir.");
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { isActive } });
    if (!isActive) await tx.session.deleteMany({ where: { userId } });
    await writeAudit(tx, ctx, { action: isActive ? "user.activated" : "user.deactivated", entityType: "user", entityId: userId, oldValue: { isActive: user.isActive }, newValue: { isActive } });
  });
}

export async function setMemberSkills(ctx: AuthContext, userId: string, skills: { categoryId: string; level: number }[]) {
  requirePermission(ctx, "user.manage");
  const user = await db.user.findFirst({ where: { id: userId, organizationId: ctx.orgId, deletedAt: null } });
  if (!user) throw notFound();
  const cats = await db.taskCategory.findMany({ where: { organizationId: ctx.orgId, id: { in: skills.map((s) => s.categoryId) } } });
  if (cats.length !== new Set(skills.map((s) => s.categoryId)).size) throw notFound("Kategori tidak ditemukan.");
  await db.$transaction(async (tx) => {
    await tx.memberSkill.deleteMany({ where: { userId } });
    if (skills.length)
      await tx.memberSkill.createMany({ data: skills.map((s) => ({ organizationId: ctx.orgId, userId, categoryId: s.categoryId, level: Math.min(5, Math.max(1, Math.round(s.level))) })) });
    await writeAudit(tx, ctx, { action: "user.skills_updated", entityType: "user", entityId: userId, newValue: { skills } });
  });
}

export async function getProfile(ctx: AuthContext) {
  return db.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { ...userSelect, skills: { include: { category: true } } } });
}

export async function updateOwnProfile(ctx: AuthContext, input: { name: string; phone?: string | null; position?: string | null }) {
  const data = z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().max(40).nullable().optional(), position: z.string().trim().max(120).nullable().optional() }).parse(input);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: ctx.userId }, data });
    await writeAudit(tx, ctx, { action: "user.profile_updated", entityType: "user", entityId: ctx.userId, newValue: data });
  });
}

// ------------------------------ Role & Permission ------------------------------

export const roleSchema = z.object({
  name: z.string().trim().min(2).max(100),
  key: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{2,60}$/, "Key: huruf kecil, angka, underscore"),
  description: z.string().trim().max(255).optional().nullable(),
  permissions: z.array(z.string()).default([]),
});

export async function listRoles(ctx: AuthContext) {
  requirePermission(ctx, "role.manage");
  const [roles, permissions] = await Promise.all([
    db.role.findMany({ where: { organizationId: ctx.orgId }, include: { permissions: { include: { permission: true } }, _count: { select: { users: true } } }, orderBy: { createdAt: "asc" } }),
    db.permission.findMany({ orderBy: [{ group: "asc" }, { key: "asc" }] }),
  ]);
  return { roles, permissions };
}

export async function saveRole(ctx: AuthContext, roleId: string | null, raw: z.input<typeof roleSchema>) {
  requirePermission(ctx, "role.manage");
  const input = roleSchema.parse(raw);
  const invalid = input.permissions.filter((p) => !ALL_PERMISSIONS.includes(p as PermissionKey));
  if (invalid.length) throw validation(`Permission tidak dikenal: ${invalid.join(", ")}`);
  const perms = await db.permission.findMany({ where: { key: { in: input.permissions } } });
  return db.$transaction(async (tx) => {
    if (roleId) {
      const role = await tx.role.findFirst({ where: { id: roleId, organizationId: ctx.orgId }, include: { permissions: { include: { permission: true } } } });
      if (!role) throw notFound("Role tidak ditemukan.");
      // super_admin selalu punya semua permission; key role sistem tidak boleh diubah.
      if (role.key === "super_admin") throw validation("Role Super Admin selalu memiliki seluruh permission dan tidak dapat diubah.");
      if (role.isSystem && input.key !== role.key) throw validation("Key role sistem tidak dapat diubah.");
      await tx.rolePermission.deleteMany({ where: { roleId } });
      await tx.role.update({ where: { id: roleId }, data: { name: input.name, key: input.key, description: input.description ?? null, permissions: { create: perms.map((p) => ({ permissionId: p.id })) } } });
      await writeAudit(tx, ctx, { action: "role.updated", entityType: "role", entityId: roleId, oldValue: { name: role.name, permissions: role.permissions.map((p) => p.permission.key) }, newValue: input });
      return roleId;
    }
    if (await tx.role.findFirst({ where: { organizationId: ctx.orgId, key: input.key } })) throw conflict("Key role sudah dipakai.");
    const r = await tx.role.create({ data: { organizationId: ctx.orgId, key: input.key, name: input.name, description: input.description ?? null, permissions: { create: perms.map((p) => ({ permissionId: p.id })) } } });
    await writeAudit(tx, ctx, { action: "role.created", entityType: "role", entityId: r.id, newValue: input });
    return r.id;
  });
}

export async function deleteRole(ctx: AuthContext, roleId: string) {
  requirePermission(ctx, "role.manage");
  const role = await db.role.findFirst({ where: { id: roleId, organizationId: ctx.orgId }, include: { _count: { select: { users: true } } } });
  if (!role) throw notFound();
  if (role.isSystem) throw validation("Role sistem tidak dapat dihapus.");
  if (role._count.users > 0) throw validation("Role masih dipakai user. Pindahkan user ke role lain terlebih dahulu.");
  await db.$transaction(async (tx) => {
    await tx.role.delete({ where: { id: roleId } });
    await writeAudit(tx, ctx, { action: "role.deleted", entityType: "role", entityId: roleId, oldValue: { key: role.key, name: role.name } });
  });
}

/** Override permission per user (granted true/false). Tidak berlaku untuk super admin. */
export async function setUserPermissionOverrides(ctx: AuthContext, userId: string, overrides: { key: string; granted: boolean }[]) {
  requirePermission(ctx, "role.manage");
  const user = await db.user.findFirst({ where: { id: userId, organizationId: ctx.orgId, deletedAt: null } });
  if (!user) throw notFound();
  const perms = await db.permission.findMany({ where: { key: { in: overrides.map((o) => o.key) } } });
  await db.$transaction(async (tx) => {
    await tx.userPermission.deleteMany({ where: { userId } });
    for (const o of overrides) {
      const p = perms.find((x) => x.key === o.key);
      if (p) await tx.userPermission.create({ data: { userId, permissionId: p.id, granted: o.granted } });
    }
    await writeAudit(tx, ctx, { action: "user.permission_overrides", entityType: "user", entityId: userId, newValue: { overrides } });
  });
}
