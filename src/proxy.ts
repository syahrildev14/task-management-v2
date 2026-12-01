/**
 * ==========================================================
 * MODUL       : src/proxy.ts
 * KLASIFIKASI : API
 * TUJUAN      : Redirect cepat ke /login bila cookie sesi tidak ada (optimistic check).
 *               Validasi sesi SEBENARNYA dilakukan di server (layout/action/route) terhadap database.
 * RISIKO      : Jangan jadikan proxy satu-satunya proteksi — cookie palsu tetap ditolak oleh validateSession().
 * ==========================================================
 */
import { NextResponse, type NextRequest } from "next/server";

// /assets = file statis di public/assets (animasi brand halaman login) — dibutuhkan SEBELUM login.
// Jangan menaruh file rahasia/data internal di public/: semua isinya memang dapat diunduh siapa pun.
// /api/branding = logo sistem (GET publik untuk halaman login). POST/DELETE tetap divalidasi sesi + permission di route.
const PUBLIC_PATHS = ["/login", "/unauthorized", "/api/cron", "/api/health", "/firebase-messaging-sw.js", "/assets", "/api/branding", "/manifest.webmanifest"];

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) return NextResponse.next();
  if (!req.cookies.get("tm_session")?.value) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Lewati aset statis Next & file publik.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt)$).*)"],
};
