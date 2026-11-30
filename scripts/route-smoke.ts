/**
 * MODUL       : scripts/route-smoke.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Smoke test render server seluruh halaman per role (development). Login via auth.service,
 *               lalu GET setiap route dengan cookie sesi; laporkan status & indikasi error.
 * PEMAKAIAN   : npx tsx scripts/route-smoke.ts http://127.0.0.1:3000
 */
import "dotenv/config";
import { login } from "../src/server/services/auth.service";
import { db } from "../src/server/db";

const BASE = process.argv[2] ?? "http://127.0.0.1:3000";
const ROUTES = ["/", "/my-day", "/my-tasks", "/my-tasks?view=kanban", "/my-capacity", "/my-schedule", "/my-performance", "/my-requests", "/notifications", "/profile",
  "/dashboard", "/tasks", "/tasks?view=kanban&overdue=1", "/tasks/new", "/projects", "/approvals", "/workload", "/workload/recommend", "/ai", "/ai/logs",
  "/leaderboard", "/kpi", "/activity", "/users", "/roles", "/schedule", "/automation", "/automation/logs", "/settings", "/settings/ai"];

async function main() {
  const task = await db.task.findFirstOrThrow({ where: { status: "DIKERJAKAN_AKTIF" }, orderBy: { code: "asc" } });
  const project = await db.project.findFirstOrThrow();
  const extra = [`/tasks/${task.id}`, `/tasks/${task.id}/edit`, `/projects/${project.id}`];
  let fails = 0;
  for (const email of ["superadmin@demo.local", "supervisor@demo.local", "budi@demo.local"]) {
    const { token } = await login(email, "Demo12345");
    const row: string[] = [];
    for (const r of [...ROUTES, ...extra]) {
      const res = await fetch(BASE + r, { headers: { cookie: `tm_session=${token}` }, redirect: "manual" });
      const body = res.status === 200 ? await res.text() : "";
      const loc = res.headers.get("location") ?? "";
      const bad = res.status >= 500 || /Terjadi kesalahan|Application error|Internal Server Error/.test(body);
      if (bad) fails++;
      // Redirect di dalam stream RSC (status 200) ditandai agar akses-ditolak terlihat jelas.
      const streamRedirect = /NEXT_REDIRECT;[a-z]+;(\/[a-z-]+)/.exec(body)?.[1] ?? (/NEXT_REDIRECT/.test(body) ? "/redirect" : undefined);
      row.push(`${bad ? "✗" : "✓"} ${res.status}${loc ? "→" + loc.replace(BASE, "") : streamRedirect ? "↪" + streamRedirect : ""} ${r}`);
    }
    console.log(`\n== ${email}\n` + row.join("\n"));
  }
  console.log(`\nFAIL: ${fails}`);
  await db.$disconnect();
}
main();
