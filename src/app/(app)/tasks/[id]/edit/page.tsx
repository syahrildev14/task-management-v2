/**
 * MODUL       : src/app/(app)/tasks/[id]/edit/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Ubah atribut task (bukan status). Assignee diubah dari halaman detail.
 */
import { notFound, redirect } from "next/navigation";
import { requirePageAuth } from "@/server/auth/session";
import { getTaskDetail } from "@/server/services/task.service";
import { PageHeader } from "@/components/common";
import { TaskForm } from "@/components/tasks/task-form";
import { filterOptions } from "../../_lib";
import { datetimeLocalWib } from "@/lib/format";
import { isAppError } from "@/server/errors";

export const metadata = { title: "Ubah Task" };

export default async function EditTaskPage({ params }: PageProps<"/tasks/[id]/edit">) {
  const ctx = await requirePageAuth("task.manage");
  const { id } = await params;
  const d = await getTaskDetail(ctx, id).catch((e) => { if (isAppError(e)) notFound(); throw e; });
  if (d.task.status === "SELESAI") redirect(`/tasks/${id}`);
  const opts = await filterOptions(ctx);
  const t = d.task;
  return (
    <>
      <PageHeader title={`Ubah ${t.code}`} description={t.title} />
      <TaskForm
        mode="edit"
        taskId={t.id}
        defaults={{
          title: t.title, description: t.description ?? "", projectId: t.projectId ?? "", categoryId: t.categoryId ?? "", priority: t.priority,
          estimatedMinutes: t.estimatedMinutes, startDate: datetimeLocalWib(t.startDate), dueDate: datetimeLocalWib(t.dueDate), tags: t.tags.map((x) => x.tag.name).join(", "),
        }}
        projects={opts.projects}
        categories={opts.categories}
        users={opts.users}
        canAssign={false}
        canRecommend={false}
      />
    </>
  );
}
