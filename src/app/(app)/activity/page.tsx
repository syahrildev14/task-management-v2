/**
 * MODUL       : src/app/(app)/activity/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Activity Log (read-only, immutable) dengan filter user, aksi, entitas, project, periode + pagination.
 */
import Link from "next/link";
import { requirePageAuth } from "@/server/auth/session";
import { listActivity } from "@/server/services/activity.service";
import { db } from "@/server/db";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { SelectField } from "@/components/select-field";
import { PageHeader } from "@/components/common";
import { formatDateTime } from "@/lib/format";
import { describeActivity } from "@/lib/activity-labels";

export const metadata = { title: "Activity Log" };

export default async function ActivityPage({ searchParams }: PageProps<"/activity">) {
  const ctx = await requirePageAuth("activity.view");
  const sp = await searchParams;
  const s = (k: string) => (typeof sp[k] === "string" && sp[k] ? (sp[k] as string) : undefined);
  const data = await listActivity(ctx, {
    actorId: s("actor"), action: s("action"), entityType: s("entity"), projectId: s("project"),
    from: s("from") ? new Date(s("from") + "T00:00:00+07:00") : undefined, to: s("to") ? new Date(s("to") + "T23:59:59+07:00") : undefined,
    page: Number(s("page") ?? 1), pageSize: 50,
  });
  const [users, projects] = await Promise.all([
    db.user.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.project.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true } }),
  ]);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const qs = (page: number) => { const u = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : []))); u.set("page", String(page)); return `?${u}`; };
  const ENTITIES = ["task", "project", "user", "role", "comment", "attachment", "task_link", "deadline_extension", "task_proposal", "workload_request", "task_template", "work_schedule", "holiday", "kpi_configuration", "ai_draft", "ai_conversation", "ai_provider_config", "settings"];
  // SelectField merender <input hidden name=...> sehingga form GET di server component tetap bekerja tanpa JS tambahan.
  const w = "w-auto min-w-36";
  return (
    <>
      <PageHeader title="Activity Log" description={`${data.total} event · audit trail tidak dapat diubah atau dihapus`} />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <SelectField name="actor" defaultValue={s("actor") ?? ""} emptyLabel="Semua user" aria-label="Filter user" className={w} options={users.map((u) => ({ value: u.id, label: u.name }))} />
        <SelectField name="action" defaultValue={s("action") ?? ""} emptyLabel="Semua aksi" aria-label="Filter aksi" className={w} options={data.actions.map((a) => ({ value: a, label: a }))} />
        <SelectField name="entity" defaultValue={s("entity") ?? ""} emptyLabel="Semua entitas" aria-label="Filter entitas" className={w} options={ENTITIES.map((e) => ({ value: e, label: e }))} />
        <SelectField name="project" defaultValue={s("project") ?? ""} emptyLabel="Semua project" aria-label="Filter project" className={w} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
        <Input type="date" name="from" defaultValue={s("from")} aria-label="Dari tanggal" className="w-auto" />
        <Input type="date" name="to" defaultValue={s("to")} aria-label="Sampai tanggal" className="w-auto" />
        <Button size="sm" type="submit">Terapkan</Button>
        <Button size="sm" variant="ghost" asChild><Link href="/activity">Reset</Link></Button>
      </form>
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Waktu</TableHead><TableHead>Aktor</TableHead><TableHead>Aksi</TableHead><TableHead>Entitas</TableHead><TableHead className="hidden lg:table-cell">Perubahan</TableHead><TableHead className="hidden md:table-cell">IP</TableHead></TableRow></TableHeader>
          <TableBody>
            {data.items.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="text-xs whitespace-nowrap">{formatDateTime(l.createdAt)}</TableCell>
                <TableCell className="text-sm">{l.actorName}</TableCell>
                <TableCell className="text-sm"><code className="text-xs text-muted-foreground">{l.action}</code><div>{describeActivity(l.action, l.newValue as never, l.oldValue as never)}</div></TableCell>
                <TableCell className="text-xs">{l.entityType}{l.taskId ? <Link className="ml-1 text-primary hover:underline" href={`/tasks/${l.taskId}`}>task</Link> : null}</TableCell>
                <TableCell className="hidden max-w-md lg:table-cell">
                  <Collapsible className="text-[11px]"><CollapsibleTrigger className="cursor-pointer text-muted-foreground hover:text-foreground">lihat</CollapsibleTrigger><CollapsibleContent><pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 whitespace-pre-wrap">{JSON.stringify({ old: l.oldValue, new: l.newValue }, null, 1)}</pre></CollapsibleContent></Collapsible>
                </TableCell>
                <TableCell className="hidden text-xs text-muted-foreground md:table-cell">{l.ipAddress ?? "-"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">Halaman {data.page} / {pages}</span>
          {data.page > 1 && <Button size="sm" variant="outline" asChild><Link href={qs(data.page - 1)}>Sebelumnya</Link></Button>}
          {data.page < pages && <Button size="sm" variant="outline" asChild><Link href={qs(data.page + 1)}>Berikutnya</Link></Button>}
        </div>
      )}
    </>
  );
}
