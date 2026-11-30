/**
 * ==========================================================
 * MODUL       : src/server/action-utils.ts
 * KLASIFIKASI : API
 * TUJUAN      : Pembungkus standar Server Action: ambil AuthContext dari sesi (BUKAN dari input browser),
 *               jalankan service, petakan error ke ActionResult yang aman ditampilkan.
 * DIPANGGIL   : seluruh file src/actions/*.ts
 * MEMANGGIL   : session.ts, errors.ts
 * RISIKO      : Error internal (stack, SQL) bocor ke client -> dicegah: hanya AppError/ZodError yang diteruskan.
 * CATATAN CSRF: Next.js memvalidasi header Origin vs Host untuk setiap Server Action; cookie sesi SameSite=Lax.
 * ==========================================================
 */
import "server-only";
import { ZodError } from "zod";
import { getAuth } from "@/server/auth/session";
import type { AuthContext } from "@/server/auth/context";
import { isAppError } from "@/server/errors";
import type { ActionResult } from "@/lib/swal";
import { refresh } from "next/cache";
import { after } from "next/server";
import { kickPushQueue } from "@/server/services/push.service";

export function toActionError(e: unknown): Extract<ActionResult, { ok: false }> {
  if (isAppError(e)) return { ok: false, error: e.message, code: e.code };
  if (e instanceof ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const i of e.issues) (fieldErrors[i.path.join(".") || "_"] ??= []).push(i.message);
    return { ok: false, error: e.issues[0]?.message ?? "Input tidak valid.", code: "VALIDATION", fieldErrors };
  }
  // Redirect/notFound Next.js harus dilempar ulang, bukan ditangkap.
  if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_")) throw e;
  console.error("[action] internal error", e);
  return { ok: false, error: "Terjadi kesalahan internal. Silakan coba lagi.", code: "INTERNAL" };
}

/** Jalankan aksi yang membutuhkan login. */
export async function authed<T>(fn: (ctx: AuthContext) => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    const ctx = await getAuth();
    if (!ctx) return { ok: false, error: "Sesi berakhir. Silakan login kembali.", code: "UNAUTHENTICATED" };
    const data = await fn(ctx);
    return { ok: true, data, message };
  } catch (e) {
    return toActionError(e);
  }
}

/**
 * Jalankan aksi MUTASI: sama dengan authed() + refresh router client + proses antrian push
 * SETELAH respons terkirim (after) sehingga FCM tidak menghambat transaksi/UX.
 */
export async function mutation<T>(fn: (ctx: AuthContext) => Promise<T>, message?: string): Promise<ActionResult<T>> {
  const r = await authed(fn, message);
  if (r.ok) {
    refresh();
    after(() => kickPushQueue());
  }
  return r;
}

/** Ubah Date -> string ISO agar aman diserialisasi ke client component. */
export function serialize<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
