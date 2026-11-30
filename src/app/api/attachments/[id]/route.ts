/**
 * GET unduh / pratinjau lampiran. Akses = harus bisa melihat task-nya (IDOR dicek di service).
 * ?inline=1 hanya untuk tipe aman dipratinjau (gambar/PDF/teks); lainnya selalu attachment.
 */
import { type NextRequest } from "next/server";
import { withAuth } from "@/server/route-utils";
import { PREVIEWABLE, readAttachment } from "@/server/services/collaboration.service";

export async function GET(req: NextRequest, { params }: RouteContext<"/api/attachments/[id]">) {
  const { id } = await params;
  return withAuth(req, async (ctx) => {
    const { meta, bytes } = await readAttachment(ctx, id);
    const inline = req.nextUrl.searchParams.get("inline") === "1" && PREVIEWABLE.has(meta.mimeType);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": meta.mimeType,
        "content-length": String(bytes.length),
        "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(meta.originalName)}`,
        "x-content-type-options": "nosniff",
        // Sandbox: file yang dipratinjau tidak dapat menjalankan skrip di origin aplikasi.
        "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
        "cache-control": "private, no-store",
      },
    });
  });
}
