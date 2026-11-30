/**
 * MODUL       : src/app/(app)/automation/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Task Templates & Automation (time based, completion based, calendar anchored) + jalankan manual.
 */
import Link from "next/link";
import { ScrollText } from "lucide-react";
import { requirePageAnyAuth } from "@/server/auth/session";
import { listTemplates } from "@/server/services/automation.service";
import { listUserOptions } from "@/server/services/user.service";
import { db } from "@/server/db";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PriorityBadge, ProjectDot } from "@/components/common";
import { formatDate, formatDateTime, formatMinutes } from "@/lib/format";
import { dateOnlyKey } from "@/server/domain/business-hours";
import { TemplateDialog, TemplateRowActions } from "./client";

export const metadata = { title: "Automation" };
const STRATEGY: Record<string, string> = { TIME_BASED: "Berbasis waktu", COMPLETION_BASED: "Berbasis penyelesaian", CALENDAR_ANCHORED: "Dijangkar kalender" };
const FREQ: Record<string, string> = { DAILY: "Harian", WEEKLY: "Mingguan", MONTHLY: "Bulanan", CUSTOM_INTERVAL: "Interval kustom" };
const DOW = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

export default async function AutomationPage() {
  const ctx = await requirePageAnyAuth(["tasktemplate.manage", "automation.manage"]);
  const canTpl = ctx.permissions.has("tasktemplate.manage");
  const [templates, users, projects, categories] = await Promise.all([
    canTpl ? listTemplates(ctx) : Promise.resolve([]),
    listUserOptions(ctx),
    db.project.findMany({ where: { organizationId: ctx.orgId, deletedAt: null, status: { not: "ARCHIVED" } }, select: { id: true, name: true } }),
    db.taskCategory.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true } }),
  ]);
  const opts = { users, projects, categories };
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
      {templates.length === 0 && <EmptyState title="Belum ada template" description="Buat template untuk pekerjaan rutin harian/mingguan/bulanan." />}
      <div className="grid gap-4 lg:grid-cols-2">
        {templates.map((t) => (
          <Card key={t.id} className={t.isActive ? "" : "opacity-60"}>
            <CardContent className="flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium">{t.name} {!t.isActive && <span className="text-xs text-muted-foreground">(nonaktif)</span>}</div>
                  <div className="text-xs text-muted-foreground">{STRATEGY[t.strategy]} · {t.strategy === "CALENDAR_ANCHORED" ? [((t.weekdays as number[] | null) ?? []).map((d) => DOW[d]).join(", "), ((t.monthDays as number[] | null) ?? []).map((d) => `tgl ${d}`).join(", ")].filter(Boolean).join(" · ") : FREQ[t.frequency]}{t.frequency === "CUSTOM_INTERVAL" && ` (${t.intervalDays} hari)`}</div>
                </div>
                <PriorityBadge priority={t.priority} />
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                <span>Project</span><span className="text-right"><ProjectDot color={t.project?.color} name={t.project?.name ?? "—"} /></span>
                <span>Estimasi · deadline</span><span className="text-right">{formatMinutes(t.estimatedMinutes)} · +{t.dueOffsetDays} hari kerja</span>
                <span>Periode</span><span className="text-right">{formatDate(t.startDate)} – {t.endDate ? formatDate(t.endDate) : "∞"}</span>
                <span>Maks task aktif</span><span className="text-right">{t.maxActiveTasks}</span>
                <span>Hari libur</span><span className="text-right">{t.holidayPolicy === "SHIFT_NEXT_WORKDAY" ? "Geser ke hari kerja berikutnya" : t.holidayPolicy === "SKIP" ? "Lewati" : "Tetap"}</span>
                <span>Assignee default</span><span className="text-right">{t.assignees.map((a) => users.find((u) => u.id === a.userId)?.name).filter(Boolean).join(", ") || "—"}</span>
                <span>Task dihasilkan</span><span className="text-right">{t._count.tasks}</span>
                <span>Run terakhir</span><span className="text-right">{formatDateTime(t.lastRunAt)}</span>
              </div>
              <TemplateRowActions
                id={t.id}
                canRun={ctx.permissions.has("automation.manage") && t.isActive}
                {...opts}
                initial={{
                  name: t.name, title: t.title, description: t.description ?? "", projectId: t.projectId ?? "", categoryId: t.categoryId ?? "", priority: t.priority, estimatedMinutes: t.estimatedMinutes,
                  strategy: t.strategy, frequency: t.frequency, intervalDays: t.intervalDays ?? 1, weekdays: (t.weekdays as number[] | null) ?? [], monthDays: ((t.monthDays as number[] | null) ?? []).join(","),
                  startDate: dateOnlyKey(t.startDate), endDate: t.endDate ? dateOnlyKey(t.endDate) : "", dueOffsetDays: t.dueOffsetDays, maxActiveTasks: t.maxActiveTasks, holidayPolicy: t.holidayPolicy, isActive: t.isActive,
                  assigneeIds: t.assignees.map((a) => a.userId), checklist: t.checklist.map((c) => c.title).join("\n"),
                }}
              />
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
