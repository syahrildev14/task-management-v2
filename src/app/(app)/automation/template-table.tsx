"use client";
/**
 * ==========================================================
 * MODUL       : src/app/(app)/automation/template-table.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Tabel padat template automation (untuk ratusan template):
 *               checkbox pilih → aksi massal (aktifkan / nonaktifkan / hapus), opsi "pilih semua hasil filter",
 *               switch Aktif per baris, menu ⋯ (Ubah, Jalankan sekarang, Duplikat, Hapus).
 * DIPANGGIL   : app/(app)/automation/page.tsx
 * MEMANGGIL   : actions/management (setTemplatesActiveAction, deleteTemplatesAction), ./client (dialog & run)
 * RISIKO      : Aksi massal divalidasi ulang di server (org scope, maks. 500, permission) — UI hanya mengirim id/filter.
 * ==========================================================
 */
import { useState, useTransition } from "react";
import { Copy, MoreHorizontal, Pencil, Play, Power, PowerOff, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PriorityBadge, ProjectDot } from "@/components/common";
import { deleteTemplatesAction, setTemplatesActiveAction } from "@/actions/management";
import { alertError, confirmAction, toastSuccess } from "@/lib/swal";
import { relativeTime } from "@/lib/format";
import { TemplateEditorDialog, runTemplateNow, type Opts, type TemplateValues } from "./client";

export type TemplateRow = {
  id: string;
  name: string;
  title: string;
  isActive: boolean;
  schedule: string;
  projectName: string | null;
  projectColor: string | null;
  assignees: string;
  priority: string;
  tasks: number;
  lastRunAt: string | null;
  initial: TemplateValues;
};

type Editor = { mode: "edit" | "duplicate"; row: TemplateRow } | null;

export function TemplateTable({ rows, total, filter, canRun, opts }: { rows: TemplateRow[]; total: number; filter: Record<string, string>; canRun: boolean; opts: Opts }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allFiltered, setAllFiltered] = useState(false);
  const [editor, setEditor] = useState<Editor>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Daftar berubah (halaman/filter/urutan) → pilihan lama tidak berlaku lagi.
  const key = rows.map((r) => r.id).join(",");
  const [lastKey, setLastKey] = useState(key);
  if (key !== lastKey) { setLastKey(key); setSelected(new Set()); setAllFiltered(false); }

  const pageIds = rows.map((r) => r.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const someOnPage = pageIds.some((id) => selected.has(id));
  const count = allFiltered ? total : selected.size;
  const target = allFiltered ? { filter } : { ids: [...selected] };
  const clear = () => { setSelected(new Set()); setAllFiltered(false); };

  const toggleRow = (id: string, on: boolean) => {
    setAllFiltered(false);
    setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  };
  const togglePage = (on: boolean) => { setAllFiltered(false); setSelected(on ? new Set(pageIds) : new Set()); };

  const bulkActive = (active: boolean) => start(async () => {
    if (!(await confirmAction({ title: `${active ? "Aktifkan" : "Nonaktifkan"} ${count} template?`, text: active ? "Template akan kembali dijalankan scheduler sesuai jadwalnya." : "Scheduler berhenti membuat task dari template ini. Task yang sudah ada tidak berubah.", confirmText: active ? "Aktifkan" : "Nonaktifkan" }))) return;
    const r = await setTemplatesActiveAction(target, active);
    if (!r.ok) return void alertError(r.error);
    toastSuccess(`${r.data.changed} template ${active ? "diaktifkan" : "dinonaktifkan"}${r.data.matched - r.data.changed ? ` (${r.data.matched - r.data.changed} sudah ${active ? "aktif" : "nonaktif"})` : ""}`);
    clear();
  });
  const bulkDelete = () => start(async () => {
    if (!(await confirmAction({ title: `Hapus ${count} template?`, text: "Template yang sudah menghasilkan task hanya dinonaktifkan (task & riwayat tetap ada). Sisanya dihapus permanen.", danger: true, confirmText: "Hapus" }))) return;
    const r = await deleteTemplatesAction(target);
    if (!r.ok) return void alertError(r.error);
    toastSuccess(`${r.data.deleted} dihapus${r.data.deactivated ? ` · ${r.data.deactivated} dinonaktifkan (sudah punya task)` : ""}`);
    clear();
  });
  const toggleOne = async (row: TemplateRow, active: boolean) => {
    setRowBusy(row.id);
    const r = await setTemplatesActiveAction({ ids: [row.id] }, active);
    setRowBusy(null);
    if (!r.ok) return alertError(r.error);
    toastSuccess(`"${row.name}" ${active ? "diaktifkan" : "dinonaktifkan"}`);
  };
  const deleteOne = async (row: TemplateRow) => {
    if (!(await confirmAction({ title: `Hapus "${row.name}"?`, text: row.tasks ? "Template ini sudah menghasilkan task, jadi hanya dinonaktifkan (task lama tidak dihapus)." : "Template dihapus permanen.", danger: true, confirmText: "Hapus" }))) return;
    const r = await deleteTemplatesAction({ ids: [row.id] });
    if (!r.ok) return alertError(r.error);
    toastSuccess(r.data.deactivated ? "Template dinonaktifkan" : "Template dihapus");
  };

  return (
    <>
      {count > 0 && (
        <div className={`glass sticky top-2 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-xl border bg-card/80 px-3 py-2 text-sm ${pending ? "opacity-70" : ""}`}>
          <span className="font-medium">{count} dipilih</span>
          {allOnPage && !allFiltered && total > rows.length && (
            <Button size="xs" variant="link" className="px-1" onClick={() => setAllFiltered(true)}>Pilih semua {total} hasil filter</Button>
          )}
          {allFiltered && <span className="text-xs text-muted-foreground">(semua hasil filter)</span>}
          <div className="ml-auto flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={pending} onClick={() => bulkActive(true)}><Power className="size-3.5" /> Aktifkan</Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => bulkActive(false)}><PowerOff className="size-3.5" /> Nonaktifkan</Button>
            <Button size="sm" variant="outline" disabled={pending} className="text-red-600 dark:text-red-400" onClick={bulkDelete}><Trash2 className="size-3.5" /> Hapus</Button>
            <Button size="sm" variant="ghost" onClick={clear}><X className="size-3.5" /> Batal</Button>
          </div>
        </div>
      )}

      <div className="glass overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10"><Checkbox aria-label="Pilih semua di halaman ini" checked={allOnPage ? true : someOnPage ? "indeterminate" : false} onCheckedChange={(c) => togglePage(c === true)} /></TableHead>
              <TableHead>Template</TableHead>
              <TableHead className="hidden md:table-cell">Jadwal</TableHead>
              <TableHead className="hidden lg:table-cell">Project</TableHead>
              <TableHead className="hidden xl:table-cell">Assignee</TableHead>
              <TableHead className="hidden sm:table-cell">Prioritas</TableHead>
              <TableHead className="hidden text-right lg:table-cell">Task</TableHead>
              <TableHead className="hidden xl:table-cell">Run terakhir</TableHead>
              <TableHead className="w-16">Aktif</TableHead>
              <TableHead className="w-10"><span className="sr-only">Aksi</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} data-state={selected.has(r.id) || allFiltered ? "selected" : undefined} className={r.isActive ? "" : "text-muted-foreground"}>
                <TableCell><Checkbox aria-label={`Pilih ${r.name}`} checked={allFiltered || selected.has(r.id)} onCheckedChange={(c) => toggleRow(r.id, c === true)} /></TableCell>
                <TableCell className="max-w-[280px]">
                  <button type="button" className="block max-w-full truncate text-left font-medium text-foreground hover:text-primary hover:underline" onClick={() => setEditor({ mode: "edit", row: r })}>{r.name}</button>
                  <div className="truncate text-xs text-muted-foreground">{r.title}{!r.isActive && " · nonaktif"}</div>
                </TableCell>
                <TableCell className="hidden max-w-[220px] truncate text-xs md:table-cell">{r.schedule}</TableCell>
                <TableCell className="hidden text-xs lg:table-cell">{r.projectName ? <ProjectDot color={r.projectColor} name={r.projectName} /> : "—"}</TableCell>
                <TableCell className="hidden max-w-[180px] truncate text-xs xl:table-cell" title={r.assignees}>{r.assignees || "—"}</TableCell>
                <TableCell className="hidden sm:table-cell"><PriorityBadge priority={r.priority} /></TableCell>
                <TableCell className="hidden text-right tabular-nums lg:table-cell">{r.tasks}</TableCell>
                <TableCell className="hidden text-xs xl:table-cell">{r.lastRunAt ? relativeTime(r.lastRunAt) : "—"}</TableCell>
                <TableCell><Switch aria-label={`${r.isActive ? "Nonaktifkan" : "Aktifkan"} ${r.name}`} checked={r.isActive} disabled={rowBusy === r.id} onCheckedChange={(c) => toggleOne(r, c)} /></TableCell>
                <TableCell>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={`Aksi ${r.name}`}><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-48">
                      <DropdownMenuItem onSelect={() => setEditor({ mode: "edit", row: r })}><Pencil /> Ubah</DropdownMenuItem>
                      {canRun && r.isActive && <DropdownMenuItem onSelect={() => runTemplateNow(r.id)}><Play /> Jalankan sekarang</DropdownMenuItem>}
                      <DropdownMenuItem onSelect={() => setEditor({ mode: "duplicate", row: r })}><Copy /> Duplikat</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => deleteOne(r)}><Trash2 /> Hapus</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <TemplateEditorDialog
        open={!!editor}
        onOpenChange={(o) => { if (!o) setEditor(null); }}
        id={editor?.mode === "edit" ? editor.row.id : null}
        title={editor?.mode === "duplicate" ? "Duplikat Template" : "Ubah Template"}
        initial={editor ? (editor.mode === "duplicate" ? { ...editor.row.initial, name: `${editor.row.initial.name} (salinan)`.slice(0, 150), isActive: false } : editor.row.initial) : ({} as TemplateValues)}
        {...opts}
      />
    </>
  );
}
