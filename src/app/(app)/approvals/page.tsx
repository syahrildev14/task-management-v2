/**
 * ==========================================================
 * MODUL       : src/app/(app)/approvals/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Approval Center — review task (approve/reject), pengajuan task, perpanjangan deadline,
 *               penyesuaian beban kerja. Tab tampil sesuai permission.
 * ==========================================================
 */
import Link from "next/link";
import { requirePageAnyAuth } from "@/server/auth/session";
import { pendingApprovals, WORKLOAD_REQUEST_LABELS } from "@/server/services/request.service";
import { db } from "@/server/db";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { AvatarStack, EmptyState, PageHeader, PriorityBadge, ProjectDot } from "@/components/common";
import { ReviewButtons } from "@/components/tasks/task-actions";
import { formatDateTime, formatMinutes, relativeTime } from "@/lib/format";
import { ProposalDecision, ExtensionDecision, WorkloadDecision } from "./client";

export const metadata = { title: "Approval Center" };

export default async function ApprovalsPage({ searchParams }: PageProps<"/approvals">) {
  const ctx = await requirePageAnyAuth(["task.approve", "extension.approve", "workload.manage"]);
  const sp = await searchParams;
  const p = await pendingApprovals(ctx);
  const users = await db.user.findMany({ where: { organizationId: ctx.orgId, isActive: true, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const can = (x: Parameters<typeof ctx.permissions.has>[0]) => ctx.permissions.has(x);
  const first = can("task.approve") ? "reviews" : can("extension.approve") ? "extensions" : "workload";
  const tab = typeof sp.tab === "string" ? sp.tab : first;
  return (
    <>
      <PageHeader title="Approval Center" description="Keputusan final hanya dapat diambil sekali dan tercatat di activity log." />
      <Tabs defaultValue={tab}>
        <TabsList className="flex-wrap">
          {can("task.approve") && <TabsTrigger value="reviews">Review Task ({p.reviews.length})</TabsTrigger>}
          {can("task.approve") && <TabsTrigger value="proposals">Pengajuan Task ({p.proposals.length})</TabsTrigger>}
          {can("extension.approve") && <TabsTrigger value="extensions">Perpanjangan ({p.extensions.length})</TabsTrigger>}
          {can("workload.manage") && <TabsTrigger value="workload">Beban Kerja ({p.workload.length})</TabsTrigger>}
        </TabsList>

        <TabsContent value="reviews" className="mt-4 flex flex-col gap-2">
          {p.reviews.length === 0 && <EmptyState title="Tidak ada task menunggu review" />}
          {p.reviews.map((t) => (
            <Card key={t.id} size="sm">
              <CardContent className="flex flex-col gap-3 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <Link href={`/tasks/${t.id}`} className="font-medium hover:text-primary"><span className="font-mono text-xs text-muted-foreground">{t.code}</span> {t.title}</Link>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <PriorityBadge priority={t.priority} />
                    <ProjectDot color={t.project?.color} name={t.project?.name} />
                    <AvatarStack users={t.assignees.map((a) => a.user)} />
                    <span>Disubmit {relativeTime(t.submittedAt)}</span>
                    <span>Estimasi {formatMinutes(t.estimatedMinutes)}</span>
                    {t.rejectionCount > 0 && <span className="text-amber-600">Pernah ditolak {t.rejectionCount}×</span>}
                    {t.dueDate && <span className={t.submittedAt && t.submittedAt > (t.originalDueDate ?? t.dueDate) ? "text-red-600" : ""}>Deadline {formatDateTime(t.dueDate)}</span>}
                  </div>
                </div>
                <ReviewButtons taskId={t.id} code={t.code} />
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="proposals" className="mt-4 flex flex-col gap-2">
          {p.proposals.length === 0 && <EmptyState title="Tidak ada pengajuan" />}
          {p.proposals.map((x) => (
            <Card key={x.id} size="sm">
              <CardContent className="flex flex-col gap-3 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{x.title}</div>
                  <div className="text-xs text-muted-foreground">oleh {p.names[x.proposerId]} · {relativeTime(x.createdAt)} · estimasi {formatMinutes(x.estimatedMinutes)} · deadline {formatDateTime(x.dueDate)}</div>
                  {x.description && <p className="mt-1 text-xs">{x.description}</p>}
                </div>
                <ProposalDecision id={x.id} title={x.title} estimatedMinutes={x.estimatedMinutes} />
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="extensions" className="mt-4 flex flex-col gap-2">
          {p.extensions.length === 0 && <EmptyState title="Tidak ada permintaan perpanjangan" />}
          {p.extensions.map((e) => (
            <Card key={e.id} size="sm">
              <CardContent className="flex flex-col gap-3 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <Link href={`/tasks/${e.task.id}`} className="font-medium hover:text-primary"><span className="font-mono text-xs text-muted-foreground">{e.task.code}</span> {e.task.title}</Link>
                  <div className="text-xs text-muted-foreground">oleh {p.names[e.requesterId]} · {formatDateTime(e.currentDueDate)} → <b>{formatDateTime(e.requestedDueDate)}</b> · +{formatMinutes(e.additionalMinutes)}</div>
                  <p className="mt-1 text-xs">{e.reason}</p>
                  {e.evidenceAttachmentId && <a className="text-xs text-primary underline" href={`/api/attachments/${e.evidenceAttachmentId}?inline=1`} target="_blank" rel="noopener">Lihat bukti</a>}
                </div>
                <ExtensionDecision id={e.id} requested={e.requestedDueDate.toISOString()} minutes={e.additionalMinutes} />
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="workload" className="mt-4 flex flex-col gap-2">
          {p.workload.length === 0 && <EmptyState title="Tidak ada permintaan penyesuaian beban" />}
          {p.workload.map((w) => (
            <Card key={w.id} size="sm">
              <CardContent className="flex flex-col gap-3 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{WORKLOAD_REQUEST_LABELS[w.type]} — {p.names[w.requesterId]}</div>
                  {w.task && <Link href={`/tasks/${w.task.id}`} className="text-xs text-primary hover:underline">{w.task.code} {w.task.title}</Link>}
                  <p className="mt-1 text-xs">{w.reason}</p>
                  <div className="text-xs text-muted-foreground">{w.suggestedUserId && `Usulan rekan: ${p.names[w.suggestedUserId]} · `}{w.suggestedDueDate && `Usulan deadline: ${formatDateTime(w.suggestedDueDate)} · `}{relativeTime(w.createdAt)}</div>
                </div>
                <WorkloadDecision id={w.id} type={w.type} hasTask={!!w.task} users={users.filter((u) => u.id !== w.requesterId)} suggestedUserId={w.suggestedUserId} suggestedDueDate={w.suggestedDueDate?.toISOString() ?? null} />
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>
    </>
  );
}
