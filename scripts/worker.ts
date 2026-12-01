/**
 * ==========================================================
 * MODUL       : scripts/worker.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Worker background (alternatif crontab): automation, pengingat deadline/overdue,
 *               antrian push FCM, housekeeping. Dijalankan sebagai proses terpisah dari web server.
 * PEMAKAIAN   : npm run worker            (loop terus-menerus)
 *               npm run worker -- --once  (sekali jalan, cocok untuk crontab)
 * RISIKO      : Semua job idempotent, sehingga worker ganda / restart tidak membuat data ganda.
 * ==========================================================
 */
import { envPositiveNumber } from "../src/lib/env-number";
import "dotenv/config";
import { runAllAutomation } from "../src/server/services/automation.service";
import { runDeadlineNotifications, runHousekeeping } from "../src/server/services/scheduler.service";
import { processPushQueue } from "../src/server/services/push.service";
import { db } from "../src/server/db";

// Interval (detik). Push paling sering agar notifikasi terasa cepat; automation cukup per 5 menit.
const PUSH_EVERY = envPositiveNumber(process.env.WORKER_PUSH_INTERVAL, 30);
const AUTOMATION_EVERY = envPositiveNumber(process.env.WORKER_AUTOMATION_INTERVAL, 300);
const DEADLINE_EVERY = envPositiveNumber(process.env.WORKER_DEADLINE_INTERVAL, 900);
const HOUSEKEEPING_EVERY = 3600;

const log = (job: string, r: unknown) => console.log(`[worker] ${new Date().toISOString()} ${job}`, JSON.stringify(r));

async function safe(job: string, fn: () => Promise<unknown>) {
  try {
    log(job, await fn());
  } catch (e) {
    console.error(`[worker] ${job} gagal:`, (e as Error).message);
  }
}

async function runAll() {
  await safe("automation", runAllAutomation);
  await safe("deadlines", runDeadlineNotifications);
  await safe("push", () => processPushQueue(200));
  await safe("housekeeping", runHousekeeping);
}

async function main() {
  if (process.argv.includes("--once")) {
    await runAll();
    await db.$disconnect();
    return;
  }
  console.log("[worker] mulai (Ctrl+C untuk berhenti)");
  await runAll();
  let tick = 0;
  let stopping = false;
  const stop = () => { stopping = true; };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  while (!stopping) {
    await new Promise((r) => setTimeout(r, 1000 * PUSH_EVERY));
    tick += PUSH_EVERY;
    await safe("push", () => processPushQueue(200));
    if (tick % AUTOMATION_EVERY < PUSH_EVERY) await safe("automation", runAllAutomation);
    if (tick % DEADLINE_EVERY < PUSH_EVERY) await safe("deadlines", runDeadlineNotifications);
    if (tick % HOUSEKEEPING_EVERY < PUSH_EVERY) await safe("housekeeping", runHousekeeping);
  }
  await db.$disconnect();
  console.log("[worker] berhenti");
}

main();
