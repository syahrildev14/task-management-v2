/**
 * ==========================================================
 * MODUL       : src/app/(app)/dashboard/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Admin Dashboard — kartu ringkasan + donut status, penyelesaian, produktivitas, heatmap workload,
 *               performa member, progres project, analisis overdue, aktivitas terbaru. Semua dari DB.
 * ==========================================================
 */
import Link from "next/link";
import { Activity, AlertTriangle, Briefcase, CheckCircle2, Clock, Gauge, ListTodo, PlayCircle, Users } from "lucide-react";
import { requirePageAuth } from "@/server/auth/session";
import { adminDashboard } from "@/server/services/dashboard.service";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard, UtilBar } from "@/components/common";
import { CompletionBar, HorizontalBars, ProductivityLine, StatusDonut, WorkloadHeatmap } from "@/components/charts";
import { formatMinutes, formatPercent, relativeTime } from "@/lib/format";
import { describeActivity } from "@/lib/activity-labels";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const ctx = await requirePageAuth("dashboard.viewAll");
  const sp = await searchParams;
  const days = [7, 30, 90].includes(Number(sp.d)) ? Number(sp.d) : 30;
  const d = await adminDashboard(ctx, days);
  const c = d.cards;
  return (
    <>
      <PageHeader title="Dashboard" description="Ringkasan produktivitas & distribusi kerja organisasi" actions={[7, 30, 90].map((x) => <Button key={x} size="sm" variant={x === days ? "default" : "outline"} asChild><Link href={`?d=${x}`}>{x} hari</Link></Button>)} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <StatCard label="User aktif" value={c.activeUsers} icon={Users} />
        <StatCard label="Project aktif" value={c.projects} icon={Briefcase} />
        <StatCard label="Total task" value={c.totalTasks} icon={ListTodo} />
        <StatCard label="Selesai" value={c.done} hint={`completion ${formatPercent(c.completionRate)}`} icon={CheckCircle2} tone="success" />
        <StatCard label="Berjalan" value={c.running} hint={`${c.todo} belum dimulai`} icon={PlayCircle} tone="primary" />
        <StatCard label="Review" value={c.review} icon={Clock} tone="warning" />
        <StatCard label="Overdue" value={c.overdue} icon={AlertTriangle} tone={c.overdue ? "danger" : "default"} />
        <StatCard label="On-time rate" value={formatPercent(c.onTimeRate)} hint={`${days} hari terakhir`} icon={Activity} tone="success" />
        <StatCard label="Kapasitas tim (10 hari)" value={formatMinutes(c.teamCapacity)} icon={Gauge} />
        <StatCard label="Beban tim (10 hari)" value={formatMinutes(c.teamLoad)} />
        <StatCard label="Utilisasi tim" value={formatPercent(c.utilization)} hint={<UtilBar value={c.utilization} />} tone={c.utilization > 1 ? "danger" : "primary"} />
        <StatCard label="Belum dimulai" value={c.todo} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card><CardHeader><CardTitle>Status Task</CardTitle></CardHeader><CardContent><StatusDonut data={d.statusDistribution} /></CardContent></Card>
        <Card className="xl:col-span-2"><CardHeader><CardTitle>Penyelesaian Task</CardTitle><CardDescription>Jumlah task di-approve per hari (tepat waktu vs terlambat)</CardDescription></CardHeader><CardContent><CompletionBar data={d.daily} /></CardContent></Card>
        <Card className="xl:col-span-2"><CardHeader><CardTitle>Produktivitas</CardTitle><CardDescription>Estimasi vs realisasi jam kerja task yang selesai per hari</CardDescription></CardHeader><CardContent><ProductivityLine data={d.daily} /></CardContent></Card>
        <Card>
          <CardHeader><CardTitle>Analisis Overdue</CardTitle><CardDescription>{c.overdue} task melewati deadline</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-2">
            {d.overdueBuckets.map((b) => (
              <div key={b.label} className="flex items-center gap-3 text-sm">
                <span className="w-20 text-muted-foreground">{b.label}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full bg-red-500" style={{ width: `${c.overdue ? (b.count / c.overdue) * 100 : 0}%` }} /></div>
                <span className="w-6 text-right tabular-nums">{b.count}</span>
              </div>
            ))}
            <Button size="sm" variant="outline" className="mt-2 w-fit" asChild><Link href="/tasks?overdue=1">Lihat task overdue</Link></Button>
          </CardContent>
        </Card>
        <Card className="xl:col-span-3">
          <CardHeader><CardTitle>Workload Heatmap</CardTitle><CardDescription>Beban terencana / kapasitas per member per hari (10 hari ke depan)</CardDescription></CardHeader>
          <CardContent><WorkloadHeatmap rows={d.heatmap} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Distribusi Workload</CardTitle><CardDescription>Utilisasi (%) 10 hari ke depan</CardDescription></CardHeader>
          <CardContent><HorizontalBars data={d.workloadDistribution.map((w) => ({ name: w.name, util: Math.round(w.utilization * 100) }))} valueKey="util" label="Utilisasi" unit="%" /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Performa Member</CardTitle><CardDescription>Poin KPI {days} hari terakhir</CardDescription></CardHeader>
          <CardContent>{d.memberPerformance.length ? <HorizontalBars data={d.memberPerformance.map((m) => ({ name: m.name, points: Math.round(m.points * 10) / 10 }))} valueKey="points" label="Poin" /> : <p className="text-sm text-muted-foreground">Belum ada data.</p>}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Progres Project</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            {d.projectProgress.map((p) => (
              <Link key={p.id} href={`/projects/${p.id}`} className="group">
                <div className="mb-1 flex items-center justify-between text-sm"><span className="flex items-center gap-2 group-hover:text-primary"><span className="size-2 rounded-full" style={{ background: p.color }} />{p.name}</span><span className="text-xs text-muted-foreground">{p.done}/{p.total} · {p.progress}%</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${p.progress}%`, background: p.color }} /></div>
              </Link>
            ))}
          </CardContent>
        </Card>
        <Card className="xl:col-span-3">
          <CardHeader className="flex-row items-center justify-between"><CardTitle>Aktivitas Terbaru</CardTitle>{ctx.permissions.has("activity.view") && <Button size="sm" variant="ghost" asChild><Link href="/activity">Semua →</Link></Button>}</CardHeader>
          <CardContent className="divide-y">
            {d.recent.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate"><span className="font-medium">{r.actorName}</span> {describeActivity(r.action, r.newValue as never, r.oldValue as never)}{r.taskId && <Link href={`/tasks/${r.taskId}`} className="ml-1 text-primary hover:underline">lihat</Link>}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{relativeTime(r.createdAt)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
