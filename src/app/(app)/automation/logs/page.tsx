/** MODUL : src/app/(app)/automation/logs/page.tsx — Automation Run Logs (CREATED/SKIPPED/DEFERRED/FAILED). */
import Link from "next/link";
import { requirePageAuth } from "@/server/auth/session";
import { listRunLogs } from "@/server/services/automation.service";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, PageHeader } from "@/components/common";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "Automation Logs" };
const TONE: Record<string, string> = { CREATED: "text-emerald-600", SKIPPED: "text-slate-500", DEFERRED: "text-amber-600", FAILED: "text-red-600" };

export default async function AutomationLogsPage() {
  const ctx = await requirePageAuth("automation.manage");
  const logs = await listRunLogs(ctx, { take: 300 });
  return (
    <>
      <PageHeader title="Automation Logs" description="Riwayat eksekusi scheduler (300 terakhir)" />
      {logs.length === 0 ? <EmptyState title="Belum ada log" description="Jalankan scheduler: POST /api/cron/automation atau npm run worker." /> : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Waktu</TableHead><TableHead>Template</TableHead><TableHead>Periode</TableHead><TableHead>Status</TableHead><TableHead>Pesan</TableHead></TableRow></TableHeader>
            <TableBody>
              {logs.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="text-xs whitespace-nowrap">{formatDateTime(l.createdAt)}</TableCell>
                  <TableCell className="text-sm">{l.template.name}</TableCell>
                  <TableCell className="font-mono text-xs">{l.periodKey}</TableCell>
                  <TableCell className={`text-xs font-semibold ${TONE[l.status]}`}>{l.status}</TableCell>
                  <TableCell className="text-xs">{l.message}{l.taskId && <Link href={`/tasks/${l.taskId}`} className="ml-1 text-primary hover:underline">buka</Link>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
