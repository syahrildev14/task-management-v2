/**
 * ==========================================================
 * MODUL       : src/app/(app)/dashboard/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Admin Dashboard — kartu ringkasan + donut status, penyelesaian, produktivitas, heatmap workload,
 *               performa member, progres project, analisis overdue, aktivitas terbaru. Semua dari DB.
 *               Filter (URL): periode preset/custom, project, member, prioritas — lihat lib/dashboard-filter.ts.
 * ==========================================================
 */
import Link from "next/link";
import { Activity, AlertTriangle, CalendarCheck, FilePlus2, Briefcase, CheckCircle2, Clock, Gauge, ListTodo, PlayCircle, Users } from "lucide-react";
import { requirePageAuth } from "@/server/auth/session";
import { adminDashboard } from "@/server/services/dashboard.service";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatCard, UtilBar } from "@/components/common";
import { CompletionBar, HorizontalBars, ProductivityLine, StatusDonut, WorkloadHeatmap } from "@/components/charts";
import { formatMinutes, formatPercent, relativeTime } from "@/lib/format";
import { describeActivity } from "@/lib/activity-labels";
import { Button } from "@/components/ui/button";
import { db } from "@/server/db";
import { getOrgCalculator } from "@/server/services/schedule.service";
import { localDateKey } from "@/server/domain/business-hours";
import { parseDashboardFilter } from "@/lib/dashboard-filter";
import { DashboardFilters } from "./dashboard-filters";

/** Selisih vs periode sebelumnya, mis. "+3 vs periode sebelumnya". */
function delta(cur: number, prev: number) {
  const d = cur - prev;
  return d === 0 ? "sama dgn periode sebelumnya" : `${d > 0 ? "+" : ""}${d} vs periode sebelumnya`;
}

export const metadata = { title: "Dashboard" };

const GRAN = { day: "hari", week: "minggu", month: "bulan" } as const;

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const ctx = await requirePageAuth("dashboard.viewAll");
  const sp = await searchParams;
  const today = localDateKey(new Date(), (await getOrgCalculator(ctx.orgId)).timezone);
  const filter = parseDashboardFilter(sp, today);
  const [d, projects, users] = await Promise.all([
    adminDashboard(ctx, filter),
    db.project.findMany({ where: { organizationId: ctx.orgId, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.user.findMany({ where: { organizationId: ctx.orgId, deletedAt: null, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const c = d.cards;
  // Tautan "Lihat task overdue" membawa filter yang sama ke halaman /tasks.
  const overdueHref = `/tasks?${new URLSearchParams({ overdue: "1", ...(filter.projectId && { projectId: filter.projectId }), ...(filter.priority && { priority: filter.priority }), ...(filter.userId && { assigneeId: filter.userId }) })}`;
  const period = filter.preset === "custom" ? filter.label : filter.label.toLowerCase();
  const otDelta = c.prevOnTimeRate != null && c.hasOnTimeData ? Math.round((c.onTimeRate - c.prevOnTimeRate) * 100) : null;
  return (
    <>
            <PageHeader title="Dashboard" description="Ringkasan produktivitas & distribusi kerja organisasi" />
      <DashboardFilters filter={filter} today={today} projects={projects} users={users} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <StatCard label="User aktif" value={c.activeUsers} icon={Users} />
        <StatCard label="Project aktif" value={c.projects} icon={Briefcase} />
        <StatCard label="Dibuat (periode)" value={c.createdInPeriod} hint={period} icon={FilePlus2} />
        <StatCard label="Selesai (periode)" value={c.completedInPeriod} hint={delta(c.completedInPeriod, c.prevCompleted)} icon={CalendarCheck} tone="success" />
        <StatCard label="On-time rate" value={c.hasOnTimeData ? formatPercent(c.onTimeRate) : "—"} hint={otDelta == null ? period : `${otDelta >= 0 ? "+" : ""}${otDelta} poin % vs periode sebelumnya`} icon={Activity} tone="success" />
        <StatCard label="Total task (saat ini)" value={c.totalTasks} icon={ListTodo} />
        <StatCard label="Selesai (total)" value={c.done} hint={`completion ${formatPercent(c.completionRate)}`} icon={CheckCircle2} tone="success" />
        <StatCard label="Berjalan" value={c.running} hint={`${c.todo} belum dimulai`} icon={PlayCircle} tone="primary" />
        <StatCard label="Review" value={c.review} icon={Clock} tone="warning" />
        <StatCard label="Overdue" value={c.overdue} icon={AlertTriangle} tone={c.overdue ? "danger" : "default"} />
        <StatCard label="Kapasitas tim (hari ini)" value={formatMinutes(c.todayCapacity)} hint={c.todayCapacity ? `beban ${formatMinutes(c.todayLoad)} · ${formatPercent(c.todayUtilization)}` : "hari libur / di luar jadwal kerja"} icon={Gauge} />
        <StatCard label="Utilisasi tim (10 hari)" value={formatPercent(c.utilization)} hint={<UtilBar value={c.utilization} />} tone={c.utilization > 1 ? "danger" : "primary"} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card><CardHeader><CardTitle>Status Task</CardTitle></CardHeader><CardContent><StatusDonut data={d.statusDistribution} /></CardContent></Card>
        <Card className="xl:col-span-2"><CardHeader><CardTitle>Penyelesaian Task</CardTitle><CardDescription>Task di-approve per {GRAN[filter.granularity]} (tepat waktu vs terlambat) · {filter.label}</CardDescription></CardHeader><CardContent><CompletionBar data={d.daily} /></CardContent></Card>
        <Card className="xl:col-span-2"><CardHeader><CardTitle>Produktivitas</CardTitle><CardDescription>Estimasi vs realisasi jam kerja task selesai per {GRAN[filter.granularity]} · {filter.label}</CardDescription></CardHeader><CardContent><ProductivityLine data={d.daily} /></CardContent></Card>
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
            <Button size="sm" variant="outline" className="mt-2 w-fit" asChild><Link href={overdueHref}>Lihat task overdue</Link></Button>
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
          <CardHeader><CardTitle>Performa Member</CardTitle><CardDescription>Poin KPI · {filter.label}</CardDescription></CardHeader>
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
          <CardHeader className="flex-row items-center justify-between"><div><CardTitle>Aktivitas Terbaru</CardTitle><CardDescription className="mt-1">{filter.label}</CardDescription></div>{ctx.permissions.has("activity.view") && <Button size="sm" variant="ghost" asChild><Link href="/activity">Semua →</Link></Button>}</CardHeader>
          <CardContent className="divide-y">
            {d.recent.length === 0 && <p className="py-2 text-sm text-muted-foreground">Tidak ada aktivitas pada periode/filter ini.</p>}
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
