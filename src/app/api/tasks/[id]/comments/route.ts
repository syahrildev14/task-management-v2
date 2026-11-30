/** GET komentar task (dipakai polling panel komentar). Akses dicek via listComments -> getVisibleTaskOrThrow. */
import { NextResponse, type NextRequest } from "next/server";
import { withAuth } from "@/server/route-utils";
import { listComments } from "@/server/services/collaboration.service";

export async function GET(req: NextRequest, { params }: RouteContext<"/api/tasks/[id]/comments">) {
  const { id } = await params;
  return withAuth(req, async (ctx) => NextResponse.json(await listComments(ctx, id), { headers: { "cache-control": "no-store" } }));
}
