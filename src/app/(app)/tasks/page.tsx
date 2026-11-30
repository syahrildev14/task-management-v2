/**
 * MODUL       : src/app/(app)/tasks/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : All Tasks (manager/approver) dengan filter, list/kanban, pagination.
 */
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePageAnyAuth } from "@/server/auth/session";
import { listTasks } from "@/server/services/task.service";
import { PageHeader } from "@/components/common";
import { Button } from "@/components/ui/button";
import { TaskFilters } from "@/components/tasks/task-filters";
import { TaskKanban, TaskTable, type TaskRow } from "@/components/tasks/task-views";
import { filterFromSearchParams, filterOptions } from "./_lib";

export const metadata = { title: "Semua Task" };

export default async function TasksPage({ searchParams }: PageProps<"/tasks">) {
  const ctx = await requirePageAnyAuth(["task.manage", "task.approve"]);
  const sp = await searchParams;
  const filter = filterFromSearchParams(sp);
  const [data, opts] = await Promise.all([listTasks(ctx, filter), filterOptions(ctx)]);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const qs = (p: number) => { const u = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : []))); u.set("page", String(p)); return `?${u}`; };
  return (
    <>
      <PageHeader title="Semua Task" description={`${data.total} task sesuai filter`} actions={ctx.permissions.has("task.manage") && <Button asChild><Link href="/tasks/new"><Plus className="size-4" /> Buat Task</Link></Button>} />
      <TaskFilters projects={opts.projects} categories={opts.categories} users={opts.users} />
      {sp.view === "kanban" ? <TaskKanban tasks={data.items as unknown as TaskRow[]} /> : <TaskTable tasks={data.items as unknown as TaskRow[]} />}
      {pages > 1 && sp.view !== "kanban" && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">Halaman {data.page} / {pages}</span>
          <Button variant="outline" size="sm" disabled={data.page <= 1} asChild={data.page > 1}>{data.page > 1 ? <Link href={qs(data.page - 1)}>Sebelumnya</Link> : <span>Sebelumnya</span>}</Button>
          <Button variant="outline" size="sm" disabled={data.page >= pages} asChild={data.page < pages}>{data.page < pages ? <Link href={qs(data.page + 1)}>Berikutnya</Link> : <span>Berikutnya</span>}</Button>
        </div>
      )}
    </>
  );
}
