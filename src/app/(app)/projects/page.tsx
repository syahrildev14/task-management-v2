/**
 * MODUL       : src/app/(app)/projects/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Daftar project (sesuai visibilitas) dengan progres, overdue, filter status.
 */
import Link from "next/link";
import { requirePageAuth } from "@/server/auth/session";
import { listProjects } from "@/server/services/project.service";
import { listUserOptions } from "@/server/services/user.service";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PriorityBadge } from "@/components/common";
import { PROJECT_STATUS_LABEL, formatDate } from "@/lib/format";
import { ProjectFormDialog } from "./project-form";

export const metadata = { title: "Project" };

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const ctx = await requirePageAuth("project.view");
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : undefined;
  const [projects, users] = await Promise.all([listProjects(ctx, { status, q: typeof sp.q === "string" ? sp.q : undefined }), listUserOptions(ctx)]);
  return (
    <>
      <PageHeader title="Project" description={`${projects.length} project`} actions={ctx.permissions.has("project.manage") && <ProjectFormDialog users={users} />} />
      <div className="mb-4 flex flex-wrap gap-1">
        <Button size="sm" variant={!status ? "secondary" : "ghost"} asChild><Link href="/projects">Aktif</Link></Button>
        {Object.entries(PROJECT_STATUS_LABEL).map(([k, l]) => <Button key={k} size="sm" variant={status === k ? "secondary" : "ghost"} asChild><Link href={`?status=${k}`}>{l}</Link></Button>)}
      </div>
      {projects.length === 0 && <EmptyState title="Belum ada project" />}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {projects.map((p) => (
          <Link key={p.id} href={`/projects/${p.id}`}>
            <Card className="h-full transition hover:ring-primary/40">
              <CardContent className="flex h-full flex-col gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white" style={{ background: p.color }}>{p.code.slice(0, 3)}</span>
                    <div className="min-w-0"><div className="truncate font-medium">{p.name}</div><div className="text-xs text-muted-foreground">{p.code} · {PROJECT_STATUS_LABEL[p.status]}</div></div>
                  </div>
                  <PriorityBadge priority={p.priority} />
                </div>
                {p.description && <p className="line-clamp-2 text-xs text-muted-foreground">{p.description}</p>}
                <div className="mt-auto">
                  <div className="mb-1 flex justify-between text-xs text-muted-foreground"><span>{p.taskDone}/{p.taskTotal} task selesai</span><span>{Math.round(p.progress * 100)}%</span></div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${p.progress * 100}%`, background: p.color }} /></div>
                  <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
                    <span>Owner: {p.owner.name}</span>
                    <span>{p.overdue > 0 ? <span className="font-medium text-red-600">{p.overdue} overdue</span> : `Target ${formatDate(p.targetDate)}`}</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}
