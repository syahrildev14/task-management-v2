/**
 * ==========================================================
 * MODUL       : src/server/services/auth.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Logika autentikasi murni (tanpa cookie): login, validasi sesi, logout, ganti password.
 * DIPANGGIL   : src/server/auth/session.ts (cookie layer), src/actions/auth.ts, test auth
 * MEMANGGIL   : db, password.ts, crypto.ts, rate-limit.ts, audit.ts
 * DATA MASUK  : email/password dari form login; token sesi mentah dari cookie
 * DATA KELUAR : token mentah (hanya untuk ditulis ke cookie) / AuthContext
 * RISIKO      : Bug = akun bisa diambil alih, user nonaktif tetap bisa masuk.
 * ==========================================================
 */
import { db } from "@/server/db";
import { AppError, validation } from "@/server/errors";
import { DUMMY_HASH, hashPassword, passwordPolicy, verifyPassword } from "@/server/auth/password";
import { randomToken, sha256 } from "@/server/crypto";
import { hitRateLimit, resetRateLimit } from "@/server/rate-limit";
import { buildAuthContext, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";

// 7 hari: kompromi antara kenyamanan (tidak login ulang tiap hari) dan risiko sesi dicuri.
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Sliding refresh: perpanjang sesi bila sisa umur < 1 hari, maksimal 1x per request.
const SESSION_REFRESH_THRESHOLD_MS = 24 * 60 * 60 * 1000;
// 5 gagal berturut-turut -> kunci akun 15 menit. Angka umum (OWASP) untuk menahan brute force.
const MAX_FAILED_LOGIN = 5;
const LOCK_MINUTES = 15;

export type LoginMeta = { ip?: string | null; userAgent?: string | null };

/**
 * @returns token mentah untuk cookie. Token di DB disimpan sebagai SHA-256 (session.id).
 * GUARD: pesan error sengaja seragam agar penyerang tidak bisa menebak email mana yang terdaftar.
 */
export async function login(emailRaw: string, password: string, meta: LoginMeta = {}) {
  const email = emailRaw.trim().toLowerCase();
  // 20 percobaan / 10 menit per IP: menahan credential stuffing tanpa mengganggu kantor ber-NAT.
  if (meta.ip) await hitRateLimit(`login:ip:${meta.ip}`, 20, 600, "Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.");

  const user = await db.user.findUnique({ where: { email } });
  const invalid = new AppError("UNAUTHENTICATED", "Email atau password salah.");

  if (!user || user.deletedAt) {
    await verifyPassword(password, DUMMY_HASH);
    throw invalid;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError("RATE_LIMITED", "Akun terkunci sementara karena terlalu banyak percobaan gagal. Coba lagi nanti.");
  }

  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    const failed = user.failedLoginCount + 1;
    await db.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: failed >= MAX_FAILED_LOGIN ? 0 : failed,
        lockedUntil: failed >= MAX_FAILED_LOGIN ? new Date(Date.now() + LOCK_MINUTES * 60000) : null,
      },
    });
    throw invalid;
  }
  // Cek status SETELAH password benar: user nonaktif mendapat pesan jelas tanpa membocorkan info ke penebak.
  if (!user.isActive) throw new AppError("FORBIDDEN", "Akun Anda dinonaktifkan. Hubungi administrator.");

  const token = randomToken(32);
  await db.$transaction(async (tx) => {
    await tx.session.create({
      data: {
        id: sha256(token),
        userId: user.id,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        ipAddress: meta.ip ?? null,
        userAgent: meta.userAgent?.slice(0, 255) ?? null,
      },
    });
    await tx.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    await writeAudit(tx, { orgId: user.organizationId, userId: user.id, ip: meta.ip ?? null, userAgent: meta.userAgent ?? null }, {
      action: "auth.login",
      entityType: "user",
      entityId: user.id,
    });
  });
  if (meta.ip) await resetRateLimit(`login:ip:${meta.ip}`).catch(() => undefined);
  return { token, mustChangePassword: user.mustChangePassword };
}

/**
 * Validasi token sesi -> AuthContext. Mengembalikan null bila sesi tidak ada/kedaluwarsa
 * atau user sudah nonaktif (user nonaktif langsung kehilangan akses di request berikutnya).
 */
export async function validateSession(token: string | undefined | null, meta: LoginMeta = {}): Promise<AuthContext | null> {
  if (!token || token.length > 200) return null;
  const id = sha256(token);
  const session = await db.session.findUnique({ where: { id } });
  if (!session) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() <= now) {
    await db.session.delete({ where: { id } }).catch(() => undefined);
    return null;
  }
  const ctx = await buildAuthContext(session.userId, meta);
  if (!ctx) {
    await db.session.deleteMany({ where: { userId: session.userId } });
    return null;
  }
  if (session.expiresAt.getTime() - now < SESSION_REFRESH_THRESHOLD_MS) {
    await db.session.update({ where: { id }, data: { expiresAt: new Date(now + SESSION_TTL_MS), lastSeenAt: new Date() } });
  }
  return ctx;
}

export async function logout(token: string | undefined | null) {
  if (!token) return;
  await db.session.deleteMany({ where: { id: sha256(token) } });
}

/**
 * Ganti password milik sendiri. Seluruh sesi LAIN dicabut agar sesi yang mungkin dicuri ikut mati.
 */
export async function changeOwnPassword(ctx: AuthContext, currentPassword: string, newPassword: string, currentToken?: string) {
  const parsed = passwordPolicy.safeParse(newPassword);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
  if (!(await verifyPassword(currentPassword, user.passwordHash))) throw validation("Password saat ini salah.");
  if (currentPassword === newPassword) throw validation("Password baru harus berbeda dari password lama.");
  const hash = await hashPassword(newPassword);
  const keepId = currentToken ? sha256(currentToken) : undefined;
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: ctx.userId }, data: { passwordHash: hash, mustChangePassword: false } });
    await tx.session.deleteMany({ where: { userId: ctx.userId, ...(keepId ? { id: { not: keepId } } : {}) } });
    await writeAudit(tx, ctx, { action: "auth.password_changed", entityType: "user", entityId: ctx.userId });
  });
}

export async function purgeExpiredSessions() {
  const r = await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return r.count;
}
