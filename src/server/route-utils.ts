/**
 * ==========================================================
 * MODUL       : src/server/route-utils.ts
 * KLASIFIKASI : API
 * TUJUAN      : Helper Route Handler: autentikasi sesi, cek Origin (CSRF) untuk mutasi, pemetaan error -> HTTP.
 * DIPANGGIL   : src/app/api/**
 * RISIKO      : Route mutasi tanpa cek Origin = rentan CSRF (cookie SameSite=Lax sudah mengurangi risiko).
 * ==========================================================
 */
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { getAuth } from "@/server/auth/session";
import { isAppError } from "@/server/errors";
import type { AuthContext } from "@/server/auth/context";

const STATUS: Record<string, number> = { UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 422, CONFLICT: 409, RATE_LIMITED: 429, INVALID_TRANSITION: 409, CONFIG: 503 };

export function errorResponse(e: unknown) {
  if (isAppError(e)) return NextResponse.json({ error: e.message, code: e.code }, { status: STATUS[e.code] ?? 400 });
  console.error("[route] internal error", e);
  return NextResponse.json({ error: "Terjadi kesalahan internal." }, { status: 500 });
}

/** GUARD CSRF: request mutasi harus berasal dari origin aplikasi sendiri. */
export function isSameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function withAuth(req: NextRequest, fn: (ctx: AuthContext) => Promise<Response>, opts: { mutating?: boolean } = {}) {
  try {
    if (opts.mutating && !isSameOrigin(req)) return NextResponse.json({ error: "Origin tidak valid." }, { status: 403 });
    const ctx = await getAuth();
    if (!ctx) return NextResponse.json({ error: "Sesi berakhir. Silakan login kembali." }, { status: 401 });
    return await fn(ctx);
  } catch (e) {
    return errorResponse(e);
  }
}
