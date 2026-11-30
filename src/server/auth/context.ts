/**
 * ==========================================================
 * MODUL       : src/server/auth/context.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Bentuk AuthContext (siapa, organisasi mana, permission apa) + helper pemeriksaan izin.
 * DIPANGGIL   : seluruh service (parameter pertama `ctx`), session.ts, AI tool registry
 * MEMANGGIL   : src/server/db.ts
 * DATA MASUK  : userId tervalidasi dari sesi (BUKAN dari body request browser)
 * DATA KELUAR : AuthContext immutable
 * RISIKO      : Bug di sini = escalation of privilege / data lintas organisasi bocor.
 * ==========================================================
 */
import { db, type DbOrTx } from "@/server/db";
import { forbidden, unauthenticated } from "@/server/errors";
import { ALL_PERMISSIONS, type PermissionKey } from "@/lib/permissions";

export type AuthContext = {
  readonly userId: string;
  readonly orgId: string;
  readonly name: string;
  readonly email: string;
  readonly roleKeys: readonly string[];
  readonly permissions: ReadonlySet<PermissionKey>;
  readonly timezone: string;
  readonly ip?: string | null;
  readonly userAgent?: string | null;
};

/**
 * Bangun AuthContext dari userId yang SUDAH tervalidasi (sesi / test).
 * Permission efektif = gabungan permission role + override user (granted=false mencabut).
 * @returns null bila user tidak ada, nonaktif, atau terhapus -> pemanggil harus menolak akses.
 */
export async function buildAuthContext(
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null } = {},
  client: DbOrTx = db,
): Promise<AuthContext | null> {
  const user = await client.user.findFirst({
    where: { id: userId, isActive: true, deletedAt: null, organization: { isActive: true } },
    include: {
      organization: { select: { timezone: true } },
      roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
      permissionOverride: { include: { permission: true } },
    },
  });
  if (!user) return null;

  const roleKeys = user.roles.map((r) => r.role.key);
  const perms = new Set<PermissionKey>();
  // ATURAN: super_admin selalu punya seluruh permission, agar organisasi tidak pernah terkunci
  // karena salah konfigurasi role.
  if (roleKeys.includes("super_admin")) ALL_PERMISSIONS.forEach((p) => perms.add(p));
  for (const r of user.roles) for (const rp of r.role.permissions) perms.add(rp.permission.key as PermissionKey);
  for (const o of user.permissionOverride) {
    if (o.granted) perms.add(o.permission.key as PermissionKey);
    else if (!roleKeys.includes("super_admin")) perms.delete(o.permission.key as PermissionKey);
  }

  return Object.freeze({
    userId: user.id,
    orgId: user.organizationId,
    name: user.name,
    email: user.email,
    roleKeys,
    permissions: perms,
    timezone: user.organization.timezone,
    ip: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
  });
}

export function hasPermission(ctx: AuthContext | null | undefined, p: PermissionKey): boolean {
  return !!ctx && ctx.permissions.has(p);
}

export function hasAny(ctx: AuthContext | null | undefined, ps: PermissionKey[]): boolean {
  return !!ctx && ps.some((p) => ctx.permissions.has(p));
}

/** GUARD: lempar FORBIDDEN bila izin tidak ada. Dipanggil di awal setiap operasi service. */
export function requirePermission(ctx: AuthContext | null | undefined, ...ps: PermissionKey[]): asserts ctx is AuthContext {
  if (!ctx) throw unauthenticated();
  for (const p of ps) if (!ctx.permissions.has(p)) throw forbidden();
}

/** GUARD: minimal satu dari daftar izin. */
export function requireAnyPermission(ctx: AuthContext | null | undefined, ps: PermissionKey[]): asserts ctx is AuthContext {
  if (!ctx) throw unauthenticated();
  if (!ps.some((p) => ctx.permissions.has(p))) throw forbidden();
}
