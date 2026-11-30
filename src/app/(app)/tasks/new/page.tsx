/**
 * MODUL       : src/app/(app)/tasks/new/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Halaman buat task (admin) + rekomendasi assignee.
 */
import { requirePageAuth } from "@/server/auth/session";
import { PageHeader } from "@/components/common";
import { TaskForm } from "@/components/tasks/task-form";
import { filterOptions } from "../_lib";
import { db } from "@/server/db";

export const metadata = { title: "Buat Task" };

export default async function NewTaskPage({ searchParams }: PageProps<"/tasks/new">) {
  const ctx = await requirePageAuth("task.manage");
  const sp = await searchParams;
  const opts = await filterOptions(ctx);
  const users = await db.user.findMany({ where: { organizationId: ctx.orgId, isActive: true, deletedAt: null }, select: { id: true, name: true, position: true }, orderBy: { name: "asc" } });
  return (
    <>
      <PageHeader title="Buat Task" description="Tentukan estimasi & deadline agar distribusi beban kerja akurat." />
      <TaskForm
        mode="create"
        defaults={{ projectId: typeof sp.projectId === "string" ? sp.projectId : undefined }}
        projects={opts.projects}
        categories={opts.categories}
        users={users}
        canAssign={ctx.permissions.has("task.assign")}
        canRecommend={ctx.permissions.has("workload.recommend") || ctx.permissions.has("task.assign")}
      />
    </>
  );
}
