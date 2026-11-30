/**
 * ==========================================================
 * MODUL       : src/components/tasks/task-views.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Tampilan daftar task: List (tabel) dan Kanban (kolom per status). Server component.
 * DIPANGGIL   : /my-tasks, /tasks, /projects/[id]
 * ==========================================================
 */
import Link from "next/link";
import { CheckSquare, MessageSquare, Paperclip, Timer } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AvatarStack, EmptyState, OverdueBadge, PriorityBadge, ProjectDot, StatusBadge } from "@/components/common";
import { formatDateTime, formatMinutes, STATUS_COLOR, STATUS_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";

export type TaskRow = {
  id: string;
  code: string;
  title: string;
  status: string;
  priority: string;
  estimatedMinutes: number;
  dueDate: Date | string | null;
  isOverdue: boolean;
  project: { id: string; name: string; color: string } | null;
  category?: { name: string; color: string } | null;
  assignees: { user: { id: string; name: string } }[];
  checklistDone: number;
  checklistTotal: number;
  _count?: { comments: number; attachments: number };
};

export function TaskTable({ tasks, showAssignees = true }: { tasks: TaskRow[]; showAssignees?: boolean }) {
  if (!tasks.length) return <EmptyState title="Tidak ada task" description="Ubah filter atau buat task baru." />;
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-24">Kode</TableHead>
            <TableHead>Judul</TableHead>
            <TableHead className="hidden md:table-cell">Project</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden sm:table-cell">Prioritas</TableHead>
            <TableHead className="hidden lg:table-cell">Estimasi</TableHead>
            <TableHead className="hidden md:table-cell">Deadline</TableHead>
            {showAssignees && <TableHead className="hidden lg:table-cell">Assignee</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {tasks.map((t) => (
            <TableRow key={t.id} className="group">
              <TableCell className="font-mono text-xs text-muted-foreground">{t.code}</TableCell>
              <TableCell className="max-w-[320px]">
                <Link href={`/tasks/${t.id}`} className="line-clamp-1 font-medium group-hover:text-primary">{t.title}</Link>
                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                  {t.checklistTotal > 0 && <span className="inline-flex items-center gap-0.5"><CheckSquare className="size-3" />{t.checklistDone}/{t.checklistTotal}</span>}
                  {!!t._count?.comments && <span className="inline-flex items-center gap-0.5"><MessageSquare className="size-3" />{t._count.comments}</span>}
                  {!!t._count?.attachments && <span className="inline-flex items-center gap-0.5"><Paperclip className="size-3" />{t._count.attachments}</span>}
                  {t.isOverdue && <OverdueBadge />}
                </div>
              </TableCell>
              <TableCell className="hidden md:table-cell"><ProjectDot color={t.project?.color} name={t.project?.name} /></TableCell>
              <TableCell><StatusBadge status={t.status} /></TableCell>
              <TableCell className="hidden sm:table-cell"><PriorityBadge priority={t.priority} /></TableCell>
              <TableCell className="hidden text-xs tabular-nums lg:table-cell">{formatMinutes(t.estimatedMinutes)}</TableCell>
              <TableCell className={cn("hidden text-xs md:table-cell", t.isOverdue && "font-medium text-red-600")}>{formatDateTime(t.dueDate)}</TableCell>
              {showAssignees && <TableCell className="hidden lg:table-cell"><AvatarStack users={t.assignees.map((a) => a.user)} /></TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const COLUMNS = ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA", "REVIEW", "SELESAI"];

export function TaskKanban({ tasks }: { tasks: TaskRow[] }) {
  return (
    <div className="thin-scroll flex gap-3 overflow-x-auto pb-3">
      {COLUMNS.map((s) => {
        const col = tasks.filter((t) => t.status === s);
        return (
          <div key={s} className="flex w-72 shrink-0 flex-col rounded-xl border bg-muted/40">
            <div className="flex items-center gap-2 border-b px-3 py-2">
              <span className="size-2 rounded-full" style={{ background: STATUS_COLOR[s] }} />
              <span className="text-sm font-medium">{STATUS_LABEL[s]}</span>
              <span className="ml-auto text-xs text-muted-foreground">{col.length}</span>
            </div>
            <div className="flex flex-col gap-2 p-2">
              {col.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">Kosong</p>}
              {col.map((t) => (
                <Link key={t.id} href={`/tasks/${t.id}`} className="rounded-lg border bg-card p-3 shadow-xs transition hover:border-primary/40 hover:shadow-sm">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground">{t.code}</span>
                    <PriorityBadge priority={t.priority} />
                  </div>
                  <div className="line-clamp-2 text-sm font-medium">{t.title}</div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <ProjectDot color={t.project?.color} name={t.project?.name} />
                    <AvatarStack users={t.assignees.map((a) => a.user)} max={2} />
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><Timer className="size-3" />{formatMinutes(t.estimatedMinutes)}</span>
                    {t.checklistTotal > 0 && <span className="inline-flex items-center gap-1"><CheckSquare className="size-3" />{t.checklistDone}/{t.checklistTotal}</span>}
                    {t.dueDate && <span className={cn(t.isOverdue && "font-medium text-red-600")}>{formatDateTime(t.dueDate)}</span>}
                  </div>
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
