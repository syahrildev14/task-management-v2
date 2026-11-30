/**
 * ==========================================================
 * MODUL       : src/app/(app)/workload/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Workload Overview — kapasitas & beban per member, warning (threshold dari settings),
 *               heatmap, rekomendasi rebalancing (admin memilih: pertahankan / pindah / tambah assignee).
 * ==========================================================
 */
import Link from "next/link";
import { requirePageAuth } from "@/server/auth/session";
import { teamWorkload, rebalanceSuggestions } from "@/server/services/workload.service";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, StatCard, UtilBar } from "@/components/common";
import { WorkloadHeatmap } from "@/components/charts";
import { Button } from "@/components/ui/button";
import { formatMinutes, formatPercent } from "@/lib/format";
import { RebalanceActions } from "./rebalance";

export const metadata = { title: "Workload" };

export default async function WorkloadPage({ searchParams }: PageProps<"/workload">) {
  const ctx = await requirePageAuth("workload.view");
  const sp = await searchParams;
  const horizon = [5, 10, 20].includes(Number(sp.h)) ? Number(sp.h) : 10;
  const [w, rb] = await Promise.all([teamWorkload(ctx, { horizonDays: horizon }), ctx.permissions.has("workload.manage") ? rebalanceSuggestions(ctx) : null]);
  const warnCount = w.rows.reduce((s, r) => s + r.warnings.length, 0);
  return (
    <>
      <PageHeader
        title="Workload Overview"
        description="Distribusi dihitung dari estimasi menit, jadwal kerja, hari libur, dan deadline — bukan jumlah task."
        actions={[5, 10, 20].map((h) => <Button key={h} size="sm" variant={h === horizon ? "default" : "outline"} asChild><Link href={`?h=${h}`}>{h} hari</Link></Button>)}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Kapasitas tim" value={formatMinutes(w.totalCapacity)} />
        <StatCard label="Beban terencana" value={formatMinutes(w.totalLoad)} />
        <StatCard label="Utilisasi tim" value={formatPercent(w.utilization)} hint={<UtilBar value={w.utilization} />} tone={w.utilization > 1 ? "danger" : "primary"} />
        <StatCard label="Warning aktif" value={warnCount} tone={warnCount ? "warning" : "success"} />
      </div>
      <Card className="mb-5">
        <CardHeader><CardTitle>Kapasitas & beban per member</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Member</TableHead><TableHead>Utilisasi</TableHead><TableHead className="hidden md:table-cell">Kapasitas</TableHead><TableHead className="hidden md:table-cell">Beban</TableHead><TableHead className="hidden lg:table-cell">Sisa backlog</TableHead><TableHead>Aktif / TODO / Overdue</TableHead><TableHead>Warning</TableHead></TableRow></TableHeader>
            <TableBody>
              {w.rows.map((r) => (
                <TableRow key={r.userId}>
                  <TableCell><div className="font-medium">{r.name}</div><div className="text-xs text-muted-foreground">{r.position}</div></TableCell>
                  <TableCell className="w-40"><div className="flex items-center gap-2"><UtilBar value={r.workload.utilization} className="w-20" /><span className="text-xs tabular-nums">{formatPercent(r.workload.utilization)}</span></div></TableCell>
                  <TableCell className="hidden tabular-nums md:table-cell">{formatMinutes(r.workload.totalCapacity)}</TableCell>
                  <TableCell className="hidden tabular-nums md:table-cell">{formatMinutes(r.workload.totalLoad)}</TableCell>
                  <TableCell className="hidden tabular-nums lg:table-cell">{formatMinutes(r.workload.backlogMinutes)}</TableCell>
                  <TableCell className="text-xs tabular-nums">{r.workload.activeCount} / {r.workload.todoCount} / <span className={r.workload.overdueCount ? "font-medium text-red-600" : ""}>{r.workload.overdueCount}</span></TableCell>
                  <TableCell className="max-w-72">
                    {r.warnings.length === 0 ? <span className="text-xs text-emerald-600">Seimbang</span> : (
                      <ul className="space-y-0.5 text-xs">{r.warnings.map((x) => <li key={x.code + x.message} className={x.severity === "critical" ? "text-red-600" : "text-amber-600"}>• {x.message}</li>)}</ul>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card className="mb-5">
        <CardHeader><CardTitle>Heatmap</CardTitle></CardHeader>
        <CardContent><WorkloadHeatmap rows={w.rows.map((r) => ({ userId: r.userId, name: r.name, days: r.workload.days }))} /></CardContent>
      </Card>
      {rb && (
        <Card>
          <CardHeader>
            <CardTitle>Rekomendasi Rebalancing</CardTitle>
            <CardDescription>Sistem mendeteksi ketidakseimbangan dan mengusulkan pemindahan task TODO. Anda yang memutuskan; segmen waktu assignee lama tidak dihapus.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {rb.suggestions.length === 0 && <p className="text-sm text-muted-foreground">{rb.overloaded.length ? "Ada member overload tetapi tidak ada task TODO yang dapat dipindah ke member lain dengan kapasitas cukup." : "Tidak ada member yang overload."}</p>}
            {rb.suggestions.map((s) => (
              <div key={s.taskId} className="flex flex-col gap-2 rounded-lg border p-3 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <Link href={`/tasks/${s.taskId}`} className="text-sm font-medium hover:text-primary"><span className="font-mono text-xs text-muted-foreground">{s.code}</span> {s.title}</Link>
                  <div className="text-xs text-muted-foreground">{s.fromName} → {s.toName} · {formatMinutes(s.minutes)} · {s.reason}</div>
                </div>
                <RebalanceActions taskId={s.taskId} fromId={s.fromUserId} toId={s.toUserId} toName={s.toName} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </>
  );
}
