/**
 * ==========================================================
 * MODUL       : src/server/auth/session.ts
 * KLASIFIKASI : API
 * TUJUAN      : Jembatan cookie <-> auth.service. Satu-satunya tempat membaca/menulis cookie sesi.
 * DIPANGGIL   : layout (app), server actions, route handlers
 * MEMANGGIL   : next/headers, auth.service.ts
 * RISIKO      : Flag cookie salah (tanpa httpOnly/secure) = sesi bisa dicuri via XSS / jaringan.
 * ==========================================================
 */
import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_TTL_MS, validateSession } from "@/server/services/auth.service";
import type { AuthContext } from "@/server/auth/context";
import type { PermissionKey } from "@/lib/permissions";

export const SESSION_COOKIE = "tm_session";

export async function getRequestMeta() {
  const h = await headers();
  // x-forwarded-for diisi reverse proxy (Nginx) — ambil IP pertama (client asli).
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
  return { ip, userAgent: h.get("user-agent") };
}

/**
 * Flag Secure cookie sesi. SUMBER: env COOKIE_SECURE ("true"/"false"); kosong = ikut NODE_ENV (production → true).
 * DIPAKAI: setSessionCookie; next.config.ts memakai aturan yang sama untuk header HSTS.
 */
export function cookieSecure() {
  const v = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (v === "true") return true;
  if (v === "false") return false;
  return process.env.NODE_ENV === "production";
}

export async function setSessionCookie(token: string) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    // secure: default AKTIF di production (cookie hanya lewat HTTPS). Dapat dimatikan dengan COOKIE_SECURE=false
    // KHUSUS untuk akses http di jaringan lokal (mis. presentasi via Wi-Fi: http://192.168.x.x:3000) — tanpa ini
    // browser menolak cookie Secure di http dan login gagal diam-diam. JANGAN dimatikan di server publik/internet.
    secure: cookieSecure(),
    // lax: cookie tidak ikut di POST lintas situs -> lapisan proteksi CSRF tambahan.
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function getSessionToken() {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

/** AuthContext untuk request ini (di-cache per request oleh React `cache`). null = belum login. */
export const getAuth = cache(async (): Promise<AuthContext | null> => {
  const token = await getSessionToken();
  if (!token) return null;
  return validateSession(token, await getRequestMeta());
});

/** Untuk halaman: redirect ke /login bila belum login, /unauthorized bila izin kurang. */
export async function requirePageAuth(...perms: PermissionKey[]): Promise<AuthContext> {
  const ctx = await getAuth();
  if (!ctx) redirect("/login");
  for (const p of perms) if (!ctx.permissions.has(p)) redirect("/unauthorized");
  return ctx;
}

/** Untuk halaman: cukup salah satu izin. */
export async function requirePageAnyAuth(perms: PermissionKey[]): Promise<AuthContext> {
  const ctx = await getAuth();
  if (!ctx) redirect("/login");
  if (!perms.some((p) => ctx.permissions.has(p))) redirect("/unauthorized");
  return ctx;
}
