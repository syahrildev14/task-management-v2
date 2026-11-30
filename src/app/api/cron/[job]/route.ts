/**
 * ==========================================================
 * MODUL       : src/app/api/cron/[job]/route.ts
 * KLASIFIKASI : API
 * TUJUAN      : Endpoint scheduler eksternal (crontab/systemd). Job: automation | deadlines | push | housekeeping | all
 * AUTH        : Header "Authorization: Bearer <CRON_SECRET>" (dibandingkan constant-time).
 * RISIKO      : Semua job idempotent -> aman dipanggil berulang/bersamaan.
 * ==========================================================
 */
import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runAllAutomation } from "@/server/services/automation.service";
import { runDeadlineNotifications, runHousekeeping } from "@/server/services/scheduler.service";
import { processPushQueue } from "@/server/services/push.service";

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  // Secret < 16 karakter dianggap tidak dikonfigurasi (terlalu mudah ditebak).
  if (!secret || secret.length < 16) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const JOBS: Record<string, () => Promise<unknown>> = {
  automation: () => runAllAutomation(),
  deadlines: () => runDeadlineNotifications(),
  push: () => processPushQueue(200),
  housekeeping: () => runHousekeeping(),
};

async function handle(req: NextRequest, { params }: RouteContext<"/api/cron/[job]">) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { job } = await params;
  const names = job === "all" ? Object.keys(JOBS) : [job];
  if (!names.every((n) => n in JOBS)) return NextResponse.json({ error: "unknown job" }, { status: 404 });
  const result: Record<string, unknown> = {};
  for (const n of names) {
    try {
      result[n] = await JOBS[n]();
    } catch (e) {
      result[n] = { error: (e as Error).message };
    }
  }
  return NextResponse.json({ ok: true, at: new Date().toISOString(), result });
}

export const POST = handle;
export const GET = handle;
