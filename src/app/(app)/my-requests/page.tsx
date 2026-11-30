/**
 * MODUL       : src/app/(app)/my-requests/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : My Requests — pengajuan task, perpanjangan deadline, penyesuaian beban kerja + riwayat keputusan.
 */
import Link from "next/link";
import { requirePageAuth } from "@/server/auth/session";
import { myRequests, WORKLOAD_REQUEST_LABELS } from "@/server/services/request.service";
import { listTasks } from "@/server/services/task.service";
import { db } from "@/server/db";
import { projectVisibilityWhere } from "@/server/services/access";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, PageHeader, RequestBadge } from "@/components/common";
import { formatDateTime, formatMinutes } from "@/lib/format";
import { ProposalDialog, WorkloadRequestDialog, CancelProposalButton } from "./request-dialogs";

export const metadata = { title: "My Requests" };

export default async function MyRequestsPage({ searchParams }: PageProps<"/my-requests">) {
  const ctx = await requirePageAuth();
  const sp = await searchParams;
  const [r, projects, categories, myTasks, users] = await Promise.all([
    myRequests(ctx),
    db.project.findMany({ where: { AND: [projectVisibilityWhere(ctx), { status: { not: "ARCHIVED" } }] }, select: { id: true, name: true } }),
    db.taskCategory.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true } }),
    listTasks(ctx, { mine: true, status: ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA"], pageSize: 200 }),
    db.user.findMany({ where: { organizationId: ctx.orgId, isActive: true, deletedAt: null, id: { not: ctx.userId } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const tab = typeof sp.tab === "string" ? sp.tab : sp.new === "workload" ? "workload" : "proposals";
  return (
    <>
      <PageHeader
        title="My Requests"
        description="Pengajuan Anda beserta riwayat keputusan dan alasan"
        actions={
          <>
            {ctx.permissions.has("task.proposeOwn") && <ProposalDialog projects={projects} categories={categories} defaultOpen={sp.new === "proposal"} />}
            <WorkloadRequestDialog tasks={myTasks.items.map((t) => ({ id: t.id, name: `${t.code} ${t.title}` }))} users={users} defaultOpen={sp.new === "workload"} />
          </>
        }
      />
      <Tabs defaultValue={tab}>
        <TabsList>
          <TabsTrigger value="proposals">Pengajuan Task ({r.proposals.length})</TabsTrigger>
          <TabsTrigger value="extensions">Perpanjangan ({r.extensions.length})</TabsTrigger>
          <TabsTrigger value="workload">Beban Kerja ({r.workload.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="proposals" className="mt-4 flex flex-col gap-2">
          {r.proposals.length === 0 && <EmptyState title="Belum ada pengajuan task" />}
          {r.proposals.map((p) => (
            <Card key={p.id} size="sm"><CardContent className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2"><span className="font-medium">{p.title}</span><RequestBadge status={p.status} /></div>
              <div className="text-xs text-muted-foreground">Diajukan {formatDateTime(p.createdAt)} · estimasi {formatMinutes(p.estimatedMinutes)} · deadline {formatDateTime(p.dueDate)}</div>
              {p.status === "REJECTED" && <p className="text-xs text-red-600">Alasan penolakan: {p.rejectionReason}</p>}
              {p.taskId && <Link href={`/tasks/${p.taskId}`} className="text-xs text-primary hover:underline">Lihat task →</Link>}
              {p.status === "PENDING" && <div><CancelProposalButton id={p.id} /></div>}
            </CardContent></Card>
          ))}
        </TabsContent>
        <TabsContent value="extensions" className="mt-4 flex flex-col gap-2">
          {r.extensions.length === 0 && <EmptyState title="Belum ada permintaan perpanjangan" description="Ajukan dari halaman detail task." />}
          {r.extensions.map((e) => (
            <Card key={e.id} size="sm"><CardContent className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2"><Link href={`/tasks/${e.task.id}`} className="font-medium hover:text-primary">{e.task.code} {e.task.title}</Link><RequestBadge status={e.status} /></div>
              <div className="text-xs text-muted-foreground">{formatDateTime(e.currentDueDate)} → {formatDateTime(e.requestedDueDate)} · +{formatMinutes(e.additionalMinutes)}</div>
              <p className="text-xs">{e.reason}</p>
              {e.decisionNote && <p className="text-xs text-muted-foreground">Keputusan: {e.decisionNote}</p>}
            </CardContent></Card>
          ))}
        </TabsContent>
        <TabsContent value="workload" className="mt-4 flex flex-col gap-2">
          {r.workload.length === 0 && <EmptyState title="Belum ada permintaan penyesuaian beban" />}
          {r.workload.map((w) => (
            <Card key={w.id} size="sm"><CardContent className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2"><span className="font-medium">{WORKLOAD_REQUEST_LABELS[w.type]}</span><RequestBadge status={w.status} /></div>
              {w.task && <Link href={`/tasks/${w.task.id}`} className="text-xs text-primary hover:underline">{w.task.code} {w.task.title}</Link>}
              <p className="text-xs">{w.reason}</p>
              <div className="text-xs text-muted-foreground">Diajukan {formatDateTime(w.createdAt)}{w.decidedAt && ` · diputuskan ${formatDateTime(w.decidedAt)}`}</div>
              {w.decisionNote && <p className="text-xs text-muted-foreground">Catatan: {w.decisionNote}</p>}
            </CardContent></Card>
          ))}
        </TabsContent>
      </Tabs>
    </>
  );
}
