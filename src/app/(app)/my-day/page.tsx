/**
 * ==========================================================
 * MODUL       : src/app/(app)/my-day/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : My Day — pusat aktivitas harian member: task aktif, overdue, deadline hari ini & terdekat,
 *               prioritas, rekomendasi pekerjaan berikutnya, kapasitas & beban hari ini.
 * MEMANGGIL   : dashboard.service.myDay, workload.service.myWorkload, task-lifecycle (aksi tersedia)
 * ==========================================================
 */
import Link from "next/link";
import { AlertTriangle, CalendarCheck, CheckCircle2, Flame, Gauge, Lightbulb, PlayCircle } from "lucide-react";
import { requirePageAuth } from "@/server/auth/session";
import { myDay } from "@/server/services/dashboard.service";
import { myWorkload } from "@/server/services/workload.service";
import { availableWorkActions } from "@/server/domain/task-lifecycle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, OverdueBadge, PageHeader, PriorityBadge, ProjectDot, StatCard, StatusBadge, UtilBar } from "@/components/common";
import { WorkActionButtons } from "@/components/tasks/task-actions";
import { formatDate, formatDateTime, formatMinutes, formatPercent } from "@/lib/format";

export const metadata = { title: "My Day" };

type T = Awaited<ReturnType<typeof myDay>>["all"][number];

function TaskLine({ t, withActions = false }: { t: T; withActions?: boolean }) {
  const actions = withActions
    ? availableWorkActions({ status: t.status, isActorAssignee: true, actorHasOpenSegment: t.working, otherOpenSegments: 0, checklistTotal: t.checklistTotal, checklistDone: t.checklistDone, canApprove: false, canAdminister: false })
    : [];
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[11px] text-muted-foreground">{t.code}</span>
          <StatusBadge status={t.status} />
          <PriorityBadge priority={t.priority} />
          {t.isOverdue && <OverdueBadge />}
          {t.working && <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary"><span className="size-1.5 animate-pulse rounded-full bg-primary" /> berjalan</span>}
        </div>
        <Link href={`/tasks/${t.id}`} className="mt-0.5 line-clamp-1 text-sm font-medium hover:text-primary">{t.title}</Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          <ProjectDot color={t.project?.color} name={t.project?.name} />
          <span>Estimasi {formatMinutes(t.estimatedMinutes)}</span>
          {t.dueDate && <span className={t.isOverdue ? "font-medium text-red-600" : ""}>Deadline {formatDateTime(t.dueDate)}</span>}
          {t.checklistTotal > 0 && <span>Checklist {t.checklistDone}/{t.checklistTotal}</span>}
        </div>
      </div>
      {withActions && <WorkActionButtons taskId={t.id} actions={actions} version={t.version} checklistOpen={t.checklistTotal - t.checklistDone} />}
    </div>
  );
}

function Section({ title, icon: Icon, items, empty, withActions, tone }: { title: string; icon: React.ComponentType<{ className?: string }>; items: T[]; empty: string; withActions?: boolean; tone?: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Icon className={`size-4 ${tone ?? "text-primary"}`} /> {title} <span className="text-xs font-normal text-muted-foreground">({items.length})</span></CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {items.length === 0 ? <p className="text-xs text-muted-foreground">{empty}</p> : items.map((t) => <TaskLine key={t.id} t={t} withActions={withActions} />)}
      </CardContent>
    </Card>
  );
}

export default async function MyDayPage() {
  const ctx = await requirePageAuth();
  const [d, w] = await Promise.all([myDay(ctx), myWorkload(ctx)]);
  const today = w.workload.days[0];
  const util = today?.capacity ? today.load / today.capacity : today?.load ? Infinity : 0;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const greet = hour < 11 ? "Selamat pagi" : hour < 15 ? "Selamat siang" : hour < 18 ? "Selamat sore" : "Selamat malam";

  return (
    <>
      <PageHeader title={`${greet}, ${ctx.name.split(" ")[0]} 👋`} description={`${formatDate(new Date(), { weekday: "long" })} · ${d.all.length} task terbuka`} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Kapasitas hari ini" value={formatMinutes(today?.capacity ?? 0)} hint={today?.capacity ? "sesuai jadwal kerja" : "hari libur"} icon={Gauge} tone="primary" />
        <StatCard label="Beban terencana hari ini" value={formatMinutes(today?.load ?? 0)} hint={<span className="flex items-center gap-2"><UtilBar value={util} className="w-16" /> {formatPercent(util)}</span>} icon={CalendarCheck} tone={util > 1 ? "danger" : util > 0.85 ? "warning" : "success"} />
        <StatCard label="Overdue" value={d.overdue.length} icon={AlertTriangle} tone={d.overdue.length ? "danger" : "default"} />
        <StatCard label="Selesai hari ini" value={d.completedToday} hint={`${d.inReview.length} menunggu review`} icon={CheckCircle2} tone="success" />
      </div>
      {w.warnings.length > 0 && (
        <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <div className="font-medium">Peringatan beban kerja</div>
          <ul className="mt-1 list-disc pl-5 text-xs">{w.warnings.map((x) => <li key={x.code + x.message}>{x.message}</li>)}</ul>
          <Link href="/my-requests?new=workload" className="mt-1 inline-block text-xs font-medium underline">Ajukan penyesuaian beban kerja →</Link>
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-2">
        <div className="flex flex-col gap-5">
          <Section title="Sedang dikerjakan" icon={PlayCircle} items={d.active} empty="Tidak ada task aktif. Mulai task berikutnya di bawah." withActions />
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Lightbulb className="size-4 text-amber-500" /> Rekomendasi berikutnya</CardTitle>
              <CardDescription>Diurutkan: overdue → deadline terdekat → prioritas.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {d.next.length === 0 ? <EmptyState title="Semua beres" description="Tidak ada task yang menunggu dimulai." /> : d.next.map((t) => <TaskLine key={t.id} t={t} withActions />)}
            </CardContent>
          </Card>
          <Section title="Overdue" icon={AlertTriangle} tone="text-red-600" items={d.overdue} empty="Tidak ada task overdue. 👍" />
        </div>
        <div className="flex flex-col gap-5">
          <Section title="Deadline hari ini" icon={CalendarCheck} items={d.dueToday} empty="Tidak ada deadline hari ini." />
          <Section title="Prioritas tinggi" icon={Flame} tone="text-orange-500" items={d.priority} empty="Tidak ada task prioritas tinggi/mendesak." />
          <Section title="Deadline terdekat" icon={CalendarCheck} items={d.upcoming} empty="Tidak ada deadline mendatang." />
        </div>
      </div>
    </>
  );
}
