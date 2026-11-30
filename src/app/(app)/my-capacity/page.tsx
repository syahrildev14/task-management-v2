/**
 * MODUL       : src/app/(app)/my-capacity/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : My Capacity — kapasitas vs beban estimasi vs realisasi, sisa kapasitas, utilisasi, distribusi harian.
 */
import Link from "next/link";
import { requirePageAuth } from "@/server/auth/session";
import { myWorkload } from "@/server/services/workload.service";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard, StatusBadge, UtilBar } from "@/components/common";
import { CapacityChart } from "@/components/charts";
import { formatDateTime, formatMinutes, formatPercent } from "@/lib/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";

export const metadata = { title: "My Capacity" };

export default async function MyCapacityPage({ searchParams }: PageProps<"/my-capacity">) {
  const ctx = await requirePageAuth();
  const sp = await searchParams;
  const horizon = [5, 10, 20].includes(Number(sp.h)) ? Number(sp.h) : 10;
  const w = await myWorkload(ctx, horizon);
  const actual = w.assignments.reduce((s, a) => s + a.actualMinutesByUser, 0);
  return (
    <>
      <PageHeader
        title="My Capacity"
        description={`Kapasitas & beban kerja ${horizon} hari ke depan (berdasarkan estimasi menit & jadwal kerja Anda)`}
        actions={[5, 10, 20].map((h) => <Button key={h} size="sm" variant={h === horizon ? "default" : "outline"} asChild><Link href={`?h=${h}`}>{h} hari</Link></Button>)}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Kapasitas kerja" value={formatMinutes(w.workload.totalCapacity)} hint={`${w.capacityPercent}% dari jadwal`} />
        <StatCard label="Estimasi beban (horizon)" value={formatMinutes(w.workload.totalLoad)} />
        <StatCard label="Beban aktual (tercatat)" value={formatMinutes(actual)} hint="jam kerja pada task terbuka" />
        <StatCard label="Sisa kapasitas" value={formatMinutes(w.workload.remainingCapacity)} tone="success" />
        <StatCard label="Utilisasi" value={formatPercent(w.workload.utilization)} hint={<UtilBar value={w.workload.utilization} />} tone={w.workload.utilization > 1 ? "danger" : "primary"} />
      </div>
      {w.warnings.length > 0 && (
        <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <ul className="list-disc pl-5">{w.warnings.map((x) => <li key={x.code + x.message}>{x.message}</li>)}</ul>
        </div>
      )}
      <Card className="mb-5">
        <CardHeader>
          <CardTitle>Distribusi beban per hari</CardTitle>
          <CardDescription>Sisa estimasi setiap task disebar rata ke hari kerja sampai deadline; task overdue dibebankan ke hari ini.</CardDescription>
        </CardHeader>
        <CardContent><CapacityChart days={w.workload.days} /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Task terbuka ({w.assignments.length}) · total sisa estimasi {formatMinutes(w.workload.backlogMinutes)}</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Task</TableHead><TableHead>Status</TableHead><TableHead>Estimasi bagian saya</TableHead><TableHead>Realisasi</TableHead><TableHead>Deadline</TableHead></TableRow></TableHeader>
            <TableBody>
              {w.assignments.map((a) => (
                <TableRow key={a.taskId}>
                  <TableCell><Link className="hover:text-primary" href={`/tasks/${a.taskId}`}><span className="font-mono text-xs text-muted-foreground">{a.code}</span> {a.title}</Link></TableCell>
                  <TableCell><StatusBadge status={a.status} /></TableCell>
                  <TableCell className="tabular-nums">{formatMinutes(a.estimatedMinutes / a.assigneeCount)}{a.assigneeCount > 1 && <span className="text-xs text-muted-foreground"> (÷{a.assigneeCount})</span>}</TableCell>
                  <TableCell className="tabular-nums">{formatMinutes(a.actualMinutesByUser)}</TableCell>
                  <TableCell className="text-xs">{formatDateTime(a.dueDate)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
