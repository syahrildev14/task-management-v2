/**
 * MODUL       : src/app/(app)/my-tasks/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : My Tasks — seluruh task milik user (assignee aktif) dengan filter, List & Kanban.
 */
import Link from "next/link";
import { FilePlus2 } from "lucide-react";
import { requirePageAuth } from "@/server/auth/session";
import { listTasks } from "@/server/services/task.service";
import { PageHeader } from "@/components/common";
import { Button } from "@/components/ui/button";
import { TaskFilters } from "@/components/tasks/task-filters";
import { TaskKanban, TaskTable, type TaskRow } from "@/components/tasks/task-views";
import { filterFromSearchParams, filterOptions } from "../tasks/_lib";

export const metadata = { title: "My Tasks" };

export default async function MyTasksPage({ searchParams }: PageProps<"/my-tasks">) {
  const ctx = await requirePageAuth("task.view");
  const sp = await searchParams;
  const [data, opts] = await Promise.all([listTasks(ctx, { ...filterFromSearchParams(sp), mine: true, pageSize: 200 }), filterOptions(ctx)]);
  return (
    <>
      <PageHeader
        title="My Tasks"
        description={`${data.total} task ditugaskan kepada Anda`}
        actions={ctx.permissions.has("task.proposeOwn") && <Button variant="outline" asChild><Link href="/my-requests?new=proposal"><FilePlus2 className="size-4" /> Ajukan Task</Link></Button>}
      />
      <TaskFilters projects={opts.projects} categories={opts.categories} />
      {sp.view === "kanban" ? <TaskKanban tasks={data.items as unknown as TaskRow[]} /> : <TaskTable tasks={data.items as unknown as TaskRow[]} showAssignees={false} />}
    </>
  );
}
