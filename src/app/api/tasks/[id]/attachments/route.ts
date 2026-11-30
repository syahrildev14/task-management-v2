/**
 * POST upload lampiran (multipart/form-data, field "file").
 * GUARD: Origin check (CSRF), rate limit 30 upload / 10 menit / user, validasi ukuran & tipe di service.
 */
import { NextResponse, type NextRequest } from "next/server";
import { withAuth } from "@/server/route-utils";
import { uploadAttachment } from "@/server/services/collaboration.service";
import { hitRateLimit } from "@/server/rate-limit";

export async function POST(req: NextRequest, { params }: RouteContext<"/api/tasks/[id]/attachments">) {
  const { id } = await params;
  return withAuth(
    req,
    async (ctx) => {
      await hitRateLimit(`upload:${ctx.userId}`, 30, 600);
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return NextResponse.json({ error: "File wajib diisi." }, { status: 422 });
      const a = await uploadAttachment(ctx, id, { name: file.name, type: file.type, size: file.size, bytes: Buffer.from(await file.arrayBuffer()) });
      return NextResponse.json({ id: a.id }, { status: 201 });
    },
    { mutating: true },
  );
}
