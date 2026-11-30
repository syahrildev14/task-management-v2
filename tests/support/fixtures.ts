/**
 * MODUL       : tests/support/fixtures.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Bersihkan database TEST + buat organisasi/role/user standar untuk integration test.
 * RISIKO      : resetTestDb() mengosongkan tabel -> dijaga: hanya berjalan bila nama DB mengandung "test".
 */
import { db } from "@/server/db";
import { buildAuthContext, type AuthContext } from "@/server/auth/context";
import { hashPassword } from "@/server/auth/password";
import { PERMISSIONS, SYSTEM_ROLES, type PermissionKey } from "@/lib/permissions";
import { DEFAULT_WEEK } from "@/server/domain/business-hours";

export async function resetTestDb() {
  const url = process.env.DATABASE_URL ?? "";
  const dbName = new URL(url).pathname.slice(1);
  // GUARD: jangan pernah mengosongkan database selain database test.
  if (!dbName.includes("test") || url !== process.env.TEST_DATABASE_URL) throw new Error(`Menolak reset database non-test: ${dbName}`);
  const tables = await db.$queryRaw<{ t: string }[]>`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${dbName} AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME <> '_prisma_migrations'`;
  // WORKAROUND: SET FOREIGN_KEY_CHECKS berlaku per koneksi; pool bisa memakai koneksi berbeda per query.
  // Transaksi interaktif mengunci satu koneksi untuk semua statement di bawah.
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 0");
    // TRUNCATE tidak memicu trigger DELETE, sehingga activity_logs (immutable) tetap bisa dikosongkan di DB test.
    for (const { t } of tables) await tx.$executeRawUnsafe(`TRUNCATE TABLE \`${t}\``);
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 1");
  }, { timeout: 60000 });
}

let permIds: Map<string, string> | null = null;
async function ensurePermissions() {
  if (permIds && (await db.permission.count()) > 0) return permIds;
  for (const [key, v] of Object.entries(PERMISSIONS)) {
    await db.permission.upsert({ where: { key }, create: { key, group: v.group, description: v.description }, update: {} });
  }
  permIds = new Map((await db.permission.findMany()).map((p) => [p.key, p.id]));
  return permIds;
}

export async function createOrg(slug = "acme") {
  const perms = await ensurePermissions();
  const org = await db.organization.create({ data: { name: slug.toUpperCase(), slug } });
  const roles: Record<string, string> = {};
  for (const [key, r] of Object.entries(SYSTEM_ROLES)) {
    const role = await db.role.create({
      data: {
        organizationId: org.id, key, name: r.name, isSystem: true,
        permissions: { create: r.permissions.map((p) => ({ permissionId: perms.get(p)! })) },
      },
    });
    roles[key] = role.id;
  }
  await db.workSchedule.create({
    data: { organizationId: org.id, name: "Default", isDefault: true, versions: { create: { version: 1, effectiveFrom: new Date("2020-01-01T00:00:00Z"), days: DEFAULT_WEEK } } },
  });
  return { org, roles };
}

let pwHash: string | null = null;
export async function createUser(orgId: string, roleId: string, name: string, extra: { isActive?: boolean; email?: string } = {}) {
  pwHash ??= await hashPassword("Password123");
  return db.user.create({
    data: {
      organizationId: orgId, name, email: extra.email ?? `${name.toLowerCase().replace(/\s+/g, ".")}.${orgId.slice(-6)}@test.local`,
      passwordHash: pwHash, isActive: extra.isActive ?? true, roles: { create: { roleId } },
    },
  });
}

export async function ctxOf(userId: string): Promise<AuthContext> {
  const c = await buildAuthContext(userId);
  if (!c) throw new Error("ctx null");
  return c;
}

/** Org standar: admin, supervisor, 2 member. */
export async function standardOrg(slug = "acme") {
  const { org, roles } = await createOrg(slug);
  const admin = await createUser(org.id, roles.administrator, `Admin ${slug}`);
  const sup = await createUser(org.id, roles.supervisor, `Supervisor ${slug}`);
  const m1 = await createUser(org.id, roles.member, `Member One ${slug}`);
  const m2 = await createUser(org.id, roles.member, `Member Two ${slug}`);
  return {
    org, roles, admin, sup, m1, m2,
    ctx: { admin: await ctxOf(admin.id), sup: await ctxOf(sup.id), m1: await ctxOf(m1.id), m2: await ctxOf(m2.id) },
  };
}

export function hasPerm(ctx: AuthContext, p: PermissionKey) {
  return ctx.permissions.has(p);
}
