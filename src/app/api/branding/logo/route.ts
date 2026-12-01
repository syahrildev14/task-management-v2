/**
 * ==========================================================
 * MODUL       : src/app/api/branding/logo/route.ts
 * KLASIFIKASI : API
 * TUJUAN      : GET  = sajikan logo organisasi (PUBLIK — dipakai halaman login sebelum masuk)
 *               POST = unggah logo baru (multipart, field "file") — settings.manage
 *               DELETE = kembalikan ke logo default — settings.manage
 * MEMANGGIL   : branding.service, route-utils (withAuth + cek Origin/CSRF), rate-limit
 * RISIKO      : GET publik hanya membaca file yang TERCATAT di setting organisasi (bukan path dari query),
 *               dengan header ketat (nosniff + CSP sandbox) agar file tidak bisa dieksekusi sebagai dokumen.
 * ==========================================================
 */
import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, withAuth } from "@/server/route-utils";
import { LOGO_ICON_SIZES, LOGO_MAX_BYTES, logoAsIcon, readLogo, resetLogo, uploadLogo, type LogoIconSize } from "@/server/services/branding.service";
import { hitRateLimit } from "@/server/rate-limit";

export async function GET(req: NextRequest) {
  const org = req.nextUrl.searchParams.get("org") ?? "";
  // GUARD: id organisasi berformat cuid (huruf kecil + angka). Format lain langsung 404 tanpa query DB.
  if (!/^[a-z0-9]{10,40}$/.test(org)) return NextResponse.json({ error: "Tidak ditemukan." }, { status: 404 });
  // ?size=N (opsional) = versi ikon persegi untuk favicon / apple-touch-icon / manifest; ?bg=solid = latar putih.
  const sizeParam = req.nextUrl.searchParams.get("size");
  const size = sizeParam === null ? null : (LOGO_ICON_SIZES as readonly number[]).includes(Number(sizeParam)) ? (Number(sizeParam) as LogoIconSize) : undefined;
  if (size === undefined) return NextResponse.json({ error: "Ukuran tidak didukung." }, { status: 400 });
  try {
    const logo = await readLogo(org);
    const bytes = size ? await logoAsIcon(logo.bytes, size, req.nextUrl.searchParams.get("bg") === "solid") : logo.bytes;
    const mime = size ? "image/png" : logo.mime;
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": mime,
        "Content-Length": String(bytes.length),
        // URL berversi (?v=) → aman di-cache lama; logo baru = URL baru.
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: NextRequest) {
  return withAuth(
    req,
    async (ctx) => {
      // Batas 20 unggahan / 10 menit / user: cukup untuk mencoba beberapa logo, mencegah penyalahgunaan storage.
      await hitRateLimit(`logo:${ctx.userId}`, 20, 600);
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return NextResponse.json({ error: "File logo wajib diisi." }, { status: 422 });
      if (file.size > LOGO_MAX_BYTES) return NextResponse.json({ error: "Ukuran logo maksimal 1 MB." }, { status: 422 });
      const r = await uploadLogo(ctx, { type: file.type, size: file.size, bytes: Buffer.from(await file.arrayBuffer()) });
      return NextResponse.json(r, { status: 201 });
    },
    { mutating: true },
  );
}

export async function DELETE(req: NextRequest) {
  return withAuth(
    req,
    async (ctx) => {
      await resetLogo(ctx);
      return NextResponse.json({ logoUrl: null });
    },
    { mutating: true },
  );
}
