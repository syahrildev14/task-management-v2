"use client";
/** MODUL : src/app/(app)/automation/client.tsx — form template berulang, dialog baru/ubah/duplikat, jalankan manual. */
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { saveTemplateAction, runTemplateAction } from "@/actions/management";
import { alertError, alertInfo, toastSuccess } from "@/lib/swal";
import { PRIORITY_LABEL } from "@/lib/format";
import { SelectField, optionsFrom } from "@/components/select-field";

type Opt = { id: string; name: string };
export type Opts = { users: Opt[]; projects: Opt[]; categories: Opt[] };
type V = {
  name: string; title: string; description: string; projectId: string; categoryId: string; priority: string; estimatedMinutes: number;
  strategy: string; frequency: string; intervalDays: number; weekdays: number[]; monthDays: string; startDate: string; endDate: string;
  dueOffsetDays: number; maxActiveTasks: number; holidayPolicy: string; isActive: boolean; assigneeIds: string[]; checklist: string;
};
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const EMPTY: V = { name: "", title: "", description: "", projectId: "", categoryId: "", priority: "NORMAL", estimatedMinutes: 60, strategy: "TIME_BASED", frequency: "DAILY", intervalDays: 1, weekdays: [], monthDays: "", startDate: today(), endDate: "", dueOffsetDays: 0, maxActiveTasks: 1, holidayPolicy: "SHIFT_NEXT_WORKDAY", isActive: true, assigneeIds: [], checklist: "" };
const DOW = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

function TemplateForm({ v, setV, users, projects, categories }: { v: V; setV: (v: V) => void } & Opts) {
  const s = <K extends keyof V>(k: K, val: V[K]) => setV({ ...v, [k]: val });
  return (
    <FieldGroup>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field><FieldLabel>Nama template</FieldLabel><Input value={v.name} onChange={(e) => s("name", e.target.value)} /></Field>
        <Field><FieldLabel>Judul task</FieldLabel><Input value={v.title} onChange={(e) => s("title", e.target.value)} /><FieldDescription>Tanggal periode ditambahkan otomatis.</FieldDescription></Field>
      </div>
      <Field><FieldLabel>Deskripsi</FieldLabel><Textarea rows={2} value={v.description} onChange={(e) => s("description", e.target.value)} /></Field>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field><FieldLabel>Project</FieldLabel><SelectField value={v.projectId} onValueChange={(x) => s("projectId", x)} emptyLabel="—" options={projects.map((p) => ({ value: p.id, label: p.name }))} /></Field>
        <Field><FieldLabel>Kategori</FieldLabel><SelectField value={v.categoryId} onValueChange={(x) => s("categoryId", x)} emptyLabel="—" options={categories.map((p) => ({ value: p.id, label: p.name }))} /></Field>
        <Field><FieldLabel>Prioritas</FieldLabel><SelectField value={v.priority} onValueChange={(x) => s("priority", x)} options={optionsFrom(PRIORITY_LABEL)} /></Field>
        <Field><FieldLabel>Estimasi (menit)</FieldLabel><Input type="number" min={0} value={v.estimatedMinutes} onChange={(e) => s("estimatedMinutes", Number(e.target.value))} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field><FieldLabel>Strategi</FieldLabel><SelectField value={v.strategy} onValueChange={(x) => s("strategy", x)} options={[{ value: "TIME_BASED", label: "Time based (interval)" }, { value: "COMPLETION_BASED", label: "Completion based" }, { value: "CALENDAR_ANCHORED", label: "Calendar anchored" }]} /></Field>
        {v.strategy !== "CALENDAR_ANCHORED" && <Field><FieldLabel>Frekuensi</FieldLabel><SelectField value={v.frequency} onValueChange={(x) => s("frequency", x)} options={[{ value: "DAILY", label: "Harian" }, { value: "WEEKLY", label: "Mingguan" }, { value: "MONTHLY", label: "Bulanan" }, { value: "CUSTOM_INTERVAL", label: "Setiap N hari" }]} /></Field>}
        {v.frequency === "CUSTOM_INTERVAL" && v.strategy !== "CALENDAR_ANCHORED" && <Field><FieldLabel>Interval (hari)</FieldLabel><Input type="number" min={1} value={v.intervalDays} onChange={(e) => s("intervalDays", Number(e.target.value))} /></Field>}
      </div>
      {(v.strategy === "CALENDAR_ANCHORED" || (v.strategy === "TIME_BASED" && v.frequency === "WEEKLY")) && (
        <Field><FieldLabel>Hari</FieldLabel><div className="flex flex-wrap gap-3">{DOW.map((d, i) => <label key={d} className="flex items-center gap-1.5 text-sm"><Checkbox checked={v.weekdays.includes(i)} onCheckedChange={(c) => s("weekdays", c ? [...v.weekdays, i] : v.weekdays.filter((x) => x !== i))} />{d}</label>)}</div></Field>
      )}
      {(v.strategy === "CALENDAR_ANCHORED" || (v.strategy === "TIME_BASED" && v.frequency === "MONTHLY")) && (
        <Field><FieldLabel>Tanggal dalam bulan</FieldLabel><Input value={v.monthDays} onChange={(e) => s("monthDays", e.target.value)} placeholder="contoh: 1,15,31" /><FieldDescription>31 = hari terakhir bulan bila bulan lebih pendek.</FieldDescription></Field>
      )}
      <div className="grid gap-3 sm:grid-cols-4">
        <Field><FieldLabel>Mulai</FieldLabel><Input type="date" value={v.startDate} onChange={(e) => s("startDate", e.target.value)} /></Field>
        <Field><FieldLabel>Berakhir</FieldLabel><Input type="date" value={v.endDate} onChange={(e) => s("endDate", e.target.value)} /></Field>
        <Field><FieldLabel>Deadline (+hari kerja)</FieldLabel><Input type="number" min={0} value={v.dueOffsetDays} onChange={(e) => s("dueOffsetDays", Number(e.target.value))} /></Field>
        <Field><FieldLabel>Maks task aktif</FieldLabel><Input type="number" min={1} value={v.maxActiveTasks} onChange={(e) => s("maxActiveTasks", Number(e.target.value))} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field><FieldLabel>Hari libur</FieldLabel><SelectField value={v.holidayPolicy} onValueChange={(x) => s("holidayPolicy", x)} options={[{ value: "SHIFT_NEXT_WORKDAY", label: "Geser ke hari kerja berikutnya" }, { value: "SKIP", label: "Lewati periode" }, { value: "NONE", label: "Tetap dibuat" }]} /></Field>
        <Field orientation="horizontal"><Switch checked={v.isActive} onCheckedChange={(c) => s("isActive", c)} /><FieldLabel>Aktif</FieldLabel></Field>
      </div>
      <Field><FieldLabel>Assignee default</FieldLabel><div className="thin-scroll grid max-h-32 grid-cols-2 gap-1 overflow-y-auto rounded-lg border p-2">{users.map((u) => <label key={u.id} className="flex items-center gap-2 text-sm"><Checkbox checked={v.assigneeIds.includes(u.id)} onCheckedChange={(c) => s("assigneeIds", c ? [...v.assigneeIds, u.id] : v.assigneeIds.filter((x) => x !== u.id))} />{u.name}</label>)}</div></Field>
      <Field><FieldLabel>Checklist template (satu per baris)</FieldLabel><Textarea rows={3} value={v.checklist} onChange={(e) => s("checklist", e.target.value)} /></Field>
    </FieldGroup>
  );
}

async function save(id: string | null, v: V) {
  return saveTemplateAction(id, {
    ...v,
    projectId: v.projectId || null, categoryId: v.categoryId || null, description: v.description || null, endDate: v.endDate || null,
    priority: v.priority as "NORMAL", strategy: v.strategy as "TIME_BASED", frequency: v.frequency as "DAILY", holidayPolicy: v.holidayPolicy as "SKIP",
    monthDays: v.monthDays.split(",").map((x) => Number(x.trim())).filter((n) => n >= 1 && n <= 31),
    checklist: v.checklist.split("\n").map((x) => x.trim()).filter(Boolean),
  });
}

export function TemplateDialog(opts: Opts) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<V>(EMPTY);
  return (
    <>
      <Button onClick={() => { setV(EMPTY); setOpen(true); }}><Plus className="size-4" /> Template Baru</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader><DialogTitle>Template Baru</DialogTitle></DialogHeader>
          <TemplateForm v={v} setV={setV} {...opts} />
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Batal</Button><Button onClick={async () => { const r = await save(null, v); if (!r.ok) return alertError(r.error); toastSuccess("Template disimpan"); setOpen(false); }}>Simpan</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Dialog Ubah / Duplikat template, dikendalikan dari luar (menu ⋯ di tabel).
 * id = null → disimpan sebagai template BARU (dipakai untuk Duplikat).
 */
export function TemplateEditorDialog({ open, onOpenChange, id, title, initial, ...opts }: { open: boolean; onOpenChange: (o: boolean) => void; id: string | null; title: string; initial: V } & Opts) {
  const [v, setV] = useState<V>(initial);
  const [busy, setBusy] = useState(false);
  // Reset isi form tiap kali dialog dibuka (pola "adjust state saat prop berubah", tanpa useEffect).
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) { setLastOpen(open); if (open) setV(initial); }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <TemplateForm v={v} setV={setV} {...opts} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button disabled={busy} onClick={async () => {
            setBusy(true);
            const r = await save(id, v);
            setBusy(false);
            if (!r.ok) return alertError(r.error);
            toastSuccess(id ? "Template disimpan" : "Template dibuat");
            onOpenChange(false);
          }}>Simpan</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Jalankan template sekarang + tampilkan ringkasan hasil. */
export async function runTemplateNow(id: string) {
  const r = await runTemplateAction(id);
  if (!r.ok) return alertError(r.error);
  const st = r.data as { created: number; skipped: number; deferred: number; failed: number };
  alertInfo("Automation dijalankan", `Dibuat: ${st.created} · dilewati (sudah ada): ${st.skipped} · ditunda: ${st.deferred} · gagal: ${st.failed}`, st.failed ? "warning" : "success");
}

export type TemplateValues = V;
