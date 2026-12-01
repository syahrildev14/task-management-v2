/**
 * ==========================================================
 * MODUL       : src/app/(app)/tasks/[id]/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Detail task: lifecycle, time tracking per assignee, checklist, komentar, lampiran,
 *               approval, perpanjangan, activity timeline.
 * MEMANGGIL   : task.service.getTaskDetail, collaboration.service (komentar, timeline)
 * ==========================================================
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Clock, Pencil, Timer } from "lucide-react";
import { requirePageAuth } from "@/server/auth/session";
import { getTaskDetail } from "@/server/services/task.service";
import { listComments, taskTimeline } from "@/server/services/collaboration.service";
import { isAppError } from "@/server/errors";
import { db } from "@/server/db";
import { serialize } from "@/server/action-utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { OverdueBadge, PriorityBadge, ProjectDot, RequestBadge, StatusBadge } from "@/components/common";
import { WorkActionButtons, ReviewButtons, AdminStatusButtons } from "@/components/tasks/task-actions";
import { AssigneeManager, AttachmentsPanel, ChecklistPanel, LinksPanel, CommentsPanel, DeleteTaskButton, ExtensionButton, LiveTimer } from "@/components/tasks/task-detail-parts";
import { formatDateTime, formatMinutes, relativeTime } from "@/lib/format";
import { describeActivity } from "@/lib/activity-labels";

export async function generateMetadata({ params }: PageProps<"/tasks/[id]">) {
  const { id } = await params;
  const t = await db.task.findUnique({ where: { id }, select: { code: true } });
  return { title: t?.code ?? "Task" };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

export default async function TaskDetailPage({ params }: PageProps<"/tasks/[id]">) {
  const ctx = await requirePageAuth("task.view");
  const { id } = await params;
  const d = await getTaskDetail(ctx, id).catch((e) => { if (isAppError(e)) notFound(); throw e; });
  const t = d.task;
  const [comments, timeline, users] = await Promise.all([
    listComments(ctx, id),
    taskTimeline(ctx, id),
    db.user.findMany({ where: { organizationId: ctx.orgId, isActive: true, deletedAt: null }, select: { id: true, name: true, position: true }, orderBy: { name: "asc" } }),
  ]);
  const active = t.assignees.filter((a) => a.isActive);
  const former = t.assignees.filter((a) => !a.isActive);
  const checklistOpen = t.checklist.filter((c) => !c.isDone).length;
  const myOpen = d.perUser.find((p) => p.userId === ctx.userId)?.openSegment;
  const isAssignee = active.some((a) => a.userId === ctx.userId);

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-mono">{t.code}</span>
            <StatusBadge status={t.status} />
            <PriorityBadge priority={t.priority} />
            {d.isOverdue && <OverdueBadge />}
            {t.source !== "MANUAL" && <span className="rounded bg-muted px-1.5 py-0.5">Sumber: {t.source}</span>}
          </div>
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {d.permissions.canEdit && <Button size="sm" variant="outline" asChild><Link href={`/tasks/${t.id}/edit`}><Pencil className="size-3.5" /> Ubah</Link></Button>}
          {d.permissions.canRequestExtension && <ExtensionButton taskId={t.id} dueDate={t.dueDate?.toISOString() ?? null} attachments={t.attachments.map((a) => ({ id: a.id, originalName: a.originalName }))} />}
          {d.permissions.canDelete && <DeleteTaskButton taskId={t.id} code={t.code} />}
        </div>
      </div>

      {/* Panel aksi kerja */}
      {(d.workActions.length > 0 || d.permissions.canApprove || myOpen || d.permissions.canAdmin) && (
        <Card className="border-primary/30 bg-primary/5">
          <CardContent className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="text-sm">
              {myOpen ? (
                <span className="flex items-center gap-2"><Timer className="size-4 animate-pulse text-primary" /> Anda sedang mengerjakan task ini sejak {formatDateTime(myOpen.startedAt)} · <LiveTimer since={myOpen.startedAt.toISOString()} /></span>
              ) : t.status === "REVIEW" ? (
                <span className="flex items-center gap-2"><Clock className="size-4 text-violet-600" /> Menunggu review sejak {formatDateTime(t.submittedAt)}</span>
              ) : isAssignee ? (
                <span>Gunakan tombol di samping untuk mencatat waktu kerja. Hanya jam di dalam jadwal kerja yang dihitung.</span>
              ) : (
                <span className="text-muted-foreground">Aksi administratif tersedia untuk pengelola task.</span>
              )}
              {checklistOpen > 0 && d.workActions.includes("SUBMIT") && <div className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle className="size-3" /> {checklistOpen} checklist belum selesai</div>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <WorkActionButtons taskId={t.id} actions={d.workActions} version={t.version} checklistOpen={checklistOpen} />
              {d.permissions.canApprove && <ReviewButtons taskId={t.id} code={t.code} />}
              {d.permissions.canAdmin && <AdminStatusButtons taskId={t.id} status={t.status} />}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <CardHeader><CardTitle>Deskripsi</CardTitle></CardHeader>
            <CardContent><p className="text-sm whitespace-pre-wrap text-foreground/90">{t.description || <span className="text-muted-foreground">Tidak ada deskripsi.</span>}</p></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Checklist</CardTitle></CardHeader>
            <CardContent>
              <ChecklistPanel taskId={t.id} items={t.checklist.map((c) => ({ id: c.id, title: c.title, isDone: c.isDone }))} canCheck={d.permissions.canCheck} canManage={d.permissions.canManageChecklist} canAdd={d.permissions.canAddChecklist} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Komentar</CardTitle></CardHeader>
            <CardContent><CommentsPanel taskId={t.id} initial={serialize(comments) as never} currentUserId={ctx.userId} users={users} /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Activity Timeline</CardTitle></CardHeader>
            <CardContent>
              <ol className="relative ml-2 border-l">
                {timeline.map((l) => (
                  <li key={l.id} className="mb-3 ml-4">
                    <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full border-2 border-background bg-primary/60" />
                    <div className="text-sm"><span className="font-medium">{l.actorName}</span> {describeActivity(l.action, l.newValue as Record<string, unknown> | null, l.oldValue as Record<string, unknown> | null)}</div>
                    <div className="text-[11px] text-muted-foreground" title={formatDateTime(l.createdAt)}>{relativeTime(l.createdAt)}</div>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader><CardTitle>Detail</CardTitle></CardHeader>
            <CardContent className="divide-y">
              <Row label="Project">{t.project ? <ProjectDot color={t.project.color} name={t.project.name} href={`/projects/${t.project.id}`} /> : "-"}</Row>
              <Row label="Kategori">{t.category?.name ?? "-"}</Row>
              <Row label="Estimasi">{formatMinutes(t.estimatedMinutes)}</Row>
              <Row label={t.actualMinutes != null ? "Realisasi (dibekukan)" : "Realisasi (berjalan)"}><span className="font-medium">{formatMinutes(d.totalMinutes)}</span></Row>
              <Row label="Mulai">{formatDateTime(t.startDate)}</Row>
              <Row label="Deadline"><span className={d.isOverdue ? "font-medium text-red-600" : ""}>{formatDateTime(t.dueDate)}</span></Row>
              {t.originalDueDate && t.dueDate && t.originalDueDate.getTime() !== t.dueDate.getTime() && <Row label="Deadline awal">{formatDateTime(t.originalDueDate)}</Row>}
              <Row label="Dibuat oleh">{t.createdBy.name} · {formatDateTime(t.createdAt)}</Row>
              {t.submittedAt && <Row label="Disubmit">{formatDateTime(t.submittedAt)}</Row>}
              {t.approvedBy && <Row label="Disetujui">{t.approvedBy.name} · {formatDateTime(t.approvedAt)}</Row>}
              <Row label="Ditolak">{t.rejectionCount}×</Row>
              {t.qualityRating && <Row label="Rating kualitas">{"★".repeat(t.qualityRating)}{"☆".repeat(5 - t.qualityRating)}</Row>}
              {t.tags.length > 0 && <Row label="Tag"><span className="flex flex-wrap justify-end gap-1">{t.tags.map((x) => <span key={x.tagId} className="rounded bg-muted px-1.5 py-0.5 text-xs">{x.tag.name}</span>)}</span></Row>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Assignee & Waktu Kerja</CardTitle>
              {d.permissions.canAssign && <AssigneeManager taskId={t.id} currentIds={active.map((a) => a.userId)} users={users} />}
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {active.length === 0 && <p className="text-xs text-muted-foreground">Belum ada assignee.</p>}
              {[...active, ...former].map((a) => {
                const p = d.perUser.find((x) => x.userId === a.userId);
                return (
                  <div key={a.id} className={`rounded-lg border p-2.5 ${a.isActive ? "" : "opacity-60"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{a.user.name}{!a.isActive && <span className="ml-1 text-xs font-normal">(dilepas)</span>}</span>
                      <span className="text-sm tabular-nums">{formatMinutes(p?.minutes ?? 0)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{p?.segmentCount ?? 0} segmen · kalender {formatMinutes(p?.rawMinutes ?? 0)}</span>
                      {p?.openSegment && <span className="flex items-center gap-1 text-primary"><span className="size-1.5 animate-pulse rounded-full bg-primary" /> sedang bekerja</span>}
                    </div>
                  </div>
                );
              })}
              {active.length > 1 && <p className="text-[11px] text-muted-foreground">Multi-assignee: estimasi perencanaan {formatMinutes(t.estimatedMinutes / active.length)} per orang; poin KPI penuh per assignee.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Link Laporan</CardTitle></CardHeader>
            <CardContent>
              {/* Izin sama dengan lampiran: assignee aktif atau task.manage, dan task belum SELESAI. */}
              <LinksPanel taskId={t.id} items={serialize(t.links) as never} canAdd={(isAssignee || ctx.permissions.has("task.manage")) && t.status !== "SELESAI"} canManage={ctx.permissions.has("task.manage")} currentUserId={ctx.userId} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Lampiran</CardTitle></CardHeader>
            <CardContent>
              <AttachmentsPanel taskId={t.id} items={serialize(t.attachments) as never} canUpload={(isAssignee || ctx.permissions.has("task.manage")) && t.status !== "SELESAI"} canManage={ctx.permissions.has("task.manage")} currentUserId={ctx.userId} />
            </CardContent>
          </Card>

          {(t.approvals.length > 0 || t.extensions.length > 0) && (
            <Card>
              <CardHeader><CardTitle>Riwayat Review & Perpanjangan</CardTitle></CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                {t.approvals.map((a) => (
                  <div key={a.id} className="rounded-lg border p-2">
                    <div className="flex justify-between"><span className={a.action === "APPROVED" ? "font-medium text-emerald-600" : "font-medium text-red-600"}>{a.action === "APPROVED" ? "Disetujui" : "Ditolak"}</span><span className="text-xs text-muted-foreground">{formatDateTime(a.createdAt)}</span></div>
                    <div className="text-xs text-muted-foreground">oleh {d.userNames[a.reviewerId] ?? "?"}{a.qualityRating ? ` · rating ${a.qualityRating}/5` : ""}</div>
                    {a.reason && <p className="mt-1 text-xs">{a.reason}</p>}
                  </div>
                ))}
                {t.extensions.map((e) => (
                  <div key={e.id} className="rounded-lg border p-2">
                    <div className="flex justify-between"><span className="font-medium">Perpanjangan → {formatDateTime(e.requestedDueDate)}</span><RequestBadge status={e.status} /></div>
                    <div className="text-xs text-muted-foreground">oleh {d.userNames[e.requesterId] ?? "?"} · +{formatMinutes(e.additionalMinutes)}</div>
                    <p className="mt-1 text-xs">{e.reason}</p>
                    {e.decisionNote && <p className="mt-1 text-xs text-muted-foreground">Catatan: {e.decisionNote}</p>}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
