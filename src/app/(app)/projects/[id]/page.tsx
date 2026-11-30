/**
 * MODUL       : src/app/(app)/projects/[id]/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Detail project: info, anggota, progres per status, seluruh task project (filter + list/kanban).
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { requirePageAuth } from "@/server/auth/session";
import { getProjectDetail } from "@/server/services/project.service";
import { listTasks } from "@/server/services/task.service";
import { listUserOptions } from "@/server/services/user.service";
import { isAppError } from "@/server/errors";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader, PriorityBadge, StatCard } from "@/components/common";
import { TaskFilters } from "@/components/tasks/task-filters";
import { TaskKanban, TaskTable, type TaskRow } from "@/components/tasks/task-views";
import { PROJECT_STATUS_LABEL, STATUS_LABEL, formatDate, formatMinutes, dateKeyWib } from "@/lib/format";
import { ArchiveButton, ProjectFormDialog } from "../project-form";
import { filterFromSearchParams, filterOptions } from "../../tasks/_lib";

export default async function ProjectDetailPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  const ctx = await requirePageAuth("project.view");
  const { id } = await params;
  const sp = await searchParams;
  const { project: p, stats } = await getProjectDetail(ctx, id).catch((e) => { if (isAppError(e)) notFound(); throw e; });
  const [tasks, opts, users] = await Promise.all([listTasks(ctx, { ...filterFromSearchParams(sp), projectId: id, pageSize: 200 }), filterOptions(ctx), listUserOptions(ctx)]);
  const total = stats.reduce((s, x) => s + x._count._all, 0);
  const done = stats.find((s) => s.status === "SELESAI")?._count._all ?? 0;
  const est = stats.reduce((s, x) => s + (x._sum.estimatedMinutes ?? 0), 0);
  const canManage = ctx.permissions.has("project.manage");
  return (
    <>
      <PageHeader
        title={p.name}
        description={`${p.code} · ${PROJECT_STATUS_LABEL[p.status]} · Owner ${p.owner.name}${p.supervisor ? ` · Supervisor ${p.supervisor.name}` : ""}`}
        actions={
          <>
            {ctx.permissions.has("task.manage") && p.status !== "ARCHIVED" && <Button asChild><Link href={`/tasks/new?projectId=${p.id}`}><Plus className="size-4" /> Task</Link></Button>}
            {canManage && p.status !== "ARCHIVED" && (
              <ProjectFormDialog
                users={users}
                project={{
                  id: p.id, name: p.name, code: p.code, description: p.description ?? "", ownerId: p.ownerId, supervisorId: p.supervisorId ?? "",
                  memberIds: p.members.filter((m) => m.role === "MEMBER").map((m) => m.userId), startDate: p.startDate ? dateKeyWib(p.startDate) : "", targetDate: p.targetDate ? dateKeyWib(p.targetDate) : "",
                  status: p.status as "ACTIVE", priority: p.priority, color: p.color,
                }}
              />
            )}
            {canManage && <ArchiveButton id={p.id} archived={p.status === "ARCHIVED"} />}
          </>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Progres" value={`${total ? Math.round((done / total) * 100) : 0}%`} hint={`${done}/${total} task selesai`} />
        <StatCard label="Total estimasi" value={formatMinutes(est)} />
        <StatCard label="Periode" value={<span className="text-base">{formatDate(p.startDate)} – {formatDate(p.targetDate)}</span>} />
        <StatCard label="Prioritas" value={<PriorityBadge priority={p.priority} />} hint={`${p.members.length} anggota`} />
      </div>
      <div className="mb-5 grid gap-5 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader><CardTitle>Status task</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-4">
            {["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA", "REVIEW", "SELESAI"].map((s) => <div key={s} className="text-sm"><div className="text-xs text-muted-foreground">{STATUS_LABEL[s]}</div><div className="text-xl font-semibold">{stats.find((x) => x.status === s)?._count._all ?? 0}</div></div>)}
            {p.description && <p className="w-full text-sm whitespace-pre-wrap text-muted-foreground">{p.description}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Anggota</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            {p.members.map((m) => <div key={m.id} className="flex justify-between text-sm"><span>{m.user.name}</span><span className="text-xs text-muted-foreground">{m.role === "OWNER" ? "Owner" : m.role === "SUPERVISOR" ? "Supervisor" : m.user.position ?? "Member"}</span></div>)}
          </CardContent>
        </Card>
      </div>
      <TaskFilters projects={[]} categories={opts.categories} users={opts.users} />
      {sp.view === "kanban" ? <TaskKanban tasks={tasks.items as unknown as TaskRow[]} /> : <TaskTable tasks={tasks.items as unknown as TaskRow[]} />}
    </>
  );
}
