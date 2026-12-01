/**
 * MODUL       : src/app/(app)/automation/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Task Templates & Automation (time based, completion based, calendar anchored).
 *               Dirancang untuk ratusan template: ringkasan jumlah, cari & filter (URL), urutan, paginasi,
 *               tabel padat dengan switch aktif per baris + aksi massal (lihat template-table.tsx).
 */
import Link from "next/link";
import { ScrollText } from "lucide-react";
import { requirePageAnyAuth } from "@/server/auth/session";
import { TEMPLATE_PAGE_SIZES, TEMPLATE_SORTS, pageTemplates } from "@/server/services/automation.service";
import { listUserOptions } from "@/server/services/user.service";
import { db } from "@/server/db";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/common";
import { dateOnlyKey } from "@/server/domain/business-hours";
import { TemplateDialog } from "./client";
import { TemplateFilters } from "./template-filters";
import { TemplateTable, type TemplateRow } from "./template-table";

export const metadata = { title: "Automation" };
const STRATEGY: Record<string, string> = { TIME_BASED: "Berbasis waktu", COMPLETION_BASED: "Berbasis penyelesaian", CALENDAR_ANCHORED: "Dijangkar kalender" };
const FREQ: Record<string, string> = { DAILY: "Harian", WEEKLY: "Mingguan", MONTHLY: "Bulanan", CUSTOM_INTERVAL: "Interval kustom" };
const DOW = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const FILTER_KEYS = ["q", "status", "strategy", "frequency", "priority", "projectId", "assigneeId"] as const;

export default async function AutomationPage({ searchParams }: PageProps<"/automation">) {
  const ctx = await requirePageAnyAuth(["tasktemplate.manage", "automation.manage"]);
  const canTpl = ctx.permissions.has("tasktemplate.manage");
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const filter: Record<string, string> = Object.fromEntries(FILTER_KEYS.flatMap((k) => (one(sp[k]) ? [[k, one(sp[k])!]] : [])));
  const hasFilter = Object.keys(filter).length > 0;

  const [data, users, projects, categories] = await Promise.all([
    canTpl ? pageTemplates(ctx, { ...filter, page: one(sp.page), pageSize: one(sp.pageSize), sort: one(sp.sort) }) : Promise.resolve(null),
    listUserOptions(ctx),
    db.project.findMany({ where: { organizationId: ctx.orgId, deletedAt: null, status: { not: "ARCHIVED" } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.taskCategory.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true } }),
  ]);
  const opts = { users, projects, categories };
  const userName = new Map(users.map((u) => [u.id, u.name]));

  const rows: TemplateRow[] = (data?.items ?? []).map((t) => {
    const weekdays = (t.weekdays as number[] | null) ?? [];
    const monthDays = (t.monthDays as number[] | null) ?? [];
    const schedule = `${STRATEGY[t.strategy]} · ${t.strategy === "CALENDAR_ANCHORED"
      ? [weekdays.map((d) => DOW[d]).join(", "), monthDays.map((d) => `tgl ${d}`).join(", ")].filter(Boolean).join(" · ")
      : FREQ[t.frequency] + (t.frequency === "CUSTOM_INTERVAL" ? ` (${t.intervalDays} hari)` : "")}`;
    return {
      id: t.id, name: t.name, title: t.title, isActive: t.isActive, schedule,
      projectName: t.project?.name ?? null, projectColor: t.project?.color ?? null,
      assignees: t.assignees.map((a) => userName.get(a.userId)).filter(Boolean).join(", "),
      priority: t.priority, tasks: t._count.tasks, lastRunAt: t.lastRunAt?.toISOString() ?? null,
      initial: {
        name: t.name, title: t.title, description: t.description ?? "", projectId: t.projectId ?? "", categoryId: t.categoryId ?? "", priority: t.priority, estimatedMinutes: t.estimatedMinutes,
        strategy: t.strategy, frequency: t.frequency, intervalDays: t.intervalDays ?? 1, weekdays, monthDays: monthDays.join(","),
        startDate: dateOnlyKey(t.startDate), endDate: t.endDate ? dateOnlyKey(t.endDate) : "", dueOffsetDays: t.dueOffsetDays, maxActiveTasks: t.maxActiveTasks, holidayPolicy: t.holidayPolicy, isActive: t.isActive,
        assigneeIds: t.assignees.map((a) => a.userId), checklist: t.checklist.map((c) => c.title).join("\n"),
      },
    };
  });

  // Link paginasi mempertahankan filter/urutan.
  const qs = (p: number) => {
    const u = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
    u.set("page", String(p));
    return `?${u}`;
  };
  const sumLink = (status: string | null) => {
    const u = new URLSearchParams(filter);
    u.delete("status");
    if (status) u.set("status", status);
    return `?${u}`;
  };

  return (
    <>
      <PageHeader
        title="Task Automation"
        description="Template task berulang. Anti duplikat via period key unik; catch-up aman bila scheduler sempat mati."
        actions={<>
          {ctx.permissions.has("automation.manage") && <Button variant="outline" asChild><Link href="/automation/logs"><ScrollText className="size-4" /> Automation Logs</Link></Button>}
          {canTpl && <TemplateDialog {...opts} />}
        </>}
      />
      {data && data.summary.total > 0 && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <Link href={sumLink(null)} className={`rounded-full border px-3 py-1 hover:bg-accent ${!filter.status ? "border-primary text-primary" : ""}`}><b className="tabular-nums">{data.summary.total}</b> template</Link>
            <Link href={sumLink("active")} className={`rounded-full border px-3 py-1 hover:bg-accent ${filter.status === "active" ? "border-primary text-primary" : ""}`}><b className="tabular-nums">{data.summary.active}</b> aktif</Link>
            <Link href={sumLink("inactive")} className={`rounded-full border px-3 py-1 hover:bg-accent ${filter.status === "inactive" ? "border-primary text-primary" : ""}`}><b className="tabular-nums">{data.summary.inactive}</b> nonaktif</Link>
          </div>
          <TemplateFilters projects={projects} users={users} strategies={STRATEGY} frequencies={FREQ} sorts={TEMPLATE_SORTS} pageSizes={TEMPLATE_PAGE_SIZES} />
        </>
      )}
      {(!data || data.summary.total === 0) && <EmptyState title="Belum ada template" description="Buat template untuk pekerjaan rutin harian/mingguan/bulanan." />}
      {data && data.summary.total > 0 && data.total === 0 && <EmptyState title="Tidak ada template yang cocok" description="Ubah kata kunci atau reset filter." />}
      {data && data.total > 0 && (
        <>
          <TemplateTable rows={rows} total={data.total} filter={filter} canRun={ctx.permissions.has("automation.manage")} opts={opts} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>
              Menampilkan {(data.page - 1) * data.pageSize + 1}–{(data.page - 1) * data.pageSize + rows.length} dari {data.total} template{hasFilter ? " (terfilter)" : ""}
            </span>
            {data.pages > 1 && (
              <div className="flex items-center gap-2">
                <span>Halaman {data.page} / {data.pages}</span>
                <Button variant="outline" size="sm" disabled={data.page <= 1} asChild={data.page > 1}>{data.page > 1 ? <Link href={qs(data.page - 1)}>Sebelumnya</Link> : <span>Sebelumnya</span>}</Button>
                <Button variant="outline" size="sm" disabled={data.page >= data.pages} asChild={data.page < data.pages}>{data.page < data.pages ? <Link href={qs(data.page + 1)}>Berikutnya</Link> : <span>Berikutnya</span>}</Button>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
