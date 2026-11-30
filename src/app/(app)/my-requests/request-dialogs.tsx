"use client";
/**
 * MODUL       : src/app/(app)/my-requests/request-dialogs.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Dialog pengajuan task (task.proposeOwn) & permintaan penyesuaian beban kerja.
 */
import { useState } from "react";
import { FilePlus2, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { createProposalAction, createWorkloadRequestAction, cancelProposalAction } from "@/actions/management";
import { confirmAction, runWithFeedback, alertError } from "@/lib/swal";
import { PRIORITY_LABEL, wibLocalToIso } from "@/lib/format";
import { SelectField, optionsFrom } from "@/components/select-field";

type Opt = { id: string; name: string };
const toOptions = (xs: Opt[]) => xs.map((x) => ({ value: x.id, label: x.name }));

export function ProposalDialog({ projects, categories, defaultOpen }: { projects: Opt[]; categories: Opt[]; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ title: "", description: "", projectId: "", categoryId: "", priority: "NORMAL", estimatedMinutes: 60, dueDate: "" });
  return (
    <>
      <Button onClick={() => setOpen(true)}><FilePlus2 className="size-4" /> Ajukan Task</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Ajukan Task untuk Diri Sendiri</DialogTitle><DialogDescription>Pengajuan direview admin. Belum menjadi task aktif sampai disetujui.</DialogDescription></DialogHeader>
          <FieldGroup>
            <Field><FieldLabel>Judul</FieldLabel><Input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
            <Field><FieldLabel>Deskripsi</FieldLabel><Textarea rows={3} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field><FieldLabel>Project</FieldLabel><SelectField value={v.projectId} onValueChange={(projectId) => setV({ ...v, projectId })} emptyLabel="—" options={toOptions(projects)} /></Field>
              <Field><FieldLabel>Kategori</FieldLabel><SelectField value={v.categoryId} onValueChange={(categoryId) => setV({ ...v, categoryId })} emptyLabel="—" options={toOptions(categories)} /></Field>
              <Field><FieldLabel>Prioritas</FieldLabel><SelectField value={v.priority} onValueChange={(priority) => setV({ ...v, priority })} options={optionsFrom(PRIORITY_LABEL)} /></Field>
              <Field><FieldLabel>Estimasi (menit)</FieldLabel><Input type="number" min={0} step={15} value={v.estimatedMinutes} onChange={(e) => setV({ ...v, estimatedMinutes: Number(e.target.value) })} /></Field>
            </div>
            <Field><FieldLabel>Deadline usulan (WIB)</FieldLabel><Input type="datetime-local" value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} /></Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Batal</Button>
            <Button disabled={busy} onClick={async () => {
              setBusy(true);
              const ok = await runWithFeedback(() => createProposalAction({ ...v, projectId: v.projectId || null, categoryId: v.categoryId || null, priority: v.priority as "NORMAL", dueDate: wibLocalToIso(v.dueDate) as never }), "Pengajuan dikirim");
              setBusy(false);
              if (ok) { setOpen(false); setV({ ...v, title: "", description: "" }); }
            }}>Kirim Pengajuan</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const TYPES: [string, string][] = [["REQUEST_HELP", "Minta bantuan anggota lain"], ["TRANSFER_TASK", "Pindahkan task ke anggota lain"], ["ADJUST_DEADLINE", "Sesuaikan deadline"], ["CAPACITY_FULL", "Laporkan kapasitas penuh"]];

export function WorkloadRequestDialog({ tasks, users, defaultOpen }: { tasks: Opt[]; users: Opt[]; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ type: "REQUEST_HELP", taskId: "", suggestedUserId: "", suggestedDueDate: "", reason: "" });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><Scale className="size-4" /> Penyesuaian Beban</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Permintaan Penyesuaian Beban Kerja</DialogTitle><DialogDescription>Request ditinjau admin/supervisor. Task tidak berubah sampai disetujui.</DialogDescription></DialogHeader>
          <FieldGroup>
            <Field><FieldLabel>Jenis</FieldLabel><SelectField value={v.type} onValueChange={(type) => setV({ ...v, type })} options={TYPES.map(([value, label]) => ({ value, label }))} /></Field>
            {v.type !== "CAPACITY_FULL" && <Field><FieldLabel>Task terkait</FieldLabel><SelectField value={v.taskId} onValueChange={(taskId) => setV({ ...v, taskId })} placeholder="— pilih task —" options={toOptions(tasks)} /></Field>}
            {(v.type === "REQUEST_HELP" || v.type === "TRANSFER_TASK") && <Field><FieldLabel>Usulan rekan (opsional)</FieldLabel><SelectField value={v.suggestedUserId} onValueChange={(suggestedUserId) => setV({ ...v, suggestedUserId })} emptyLabel="—" options={toOptions(users)} /></Field>}
            {v.type === "ADJUST_DEADLINE" && <Field><FieldLabel>Usulan deadline baru (WIB)</FieldLabel><Input type="datetime-local" value={v.suggestedDueDate} onChange={(e) => setV({ ...v, suggestedDueDate: e.target.value })} /></Field>}
            <Field><FieldLabel>Alasan</FieldLabel><Textarea rows={3} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} /></Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Batal</Button>
            <Button disabled={busy} onClick={async () => {
              if (v.type !== "CAPACITY_FULL" && !v.taskId) return alertError("Pilih task terkait.");
              setBusy(true);
              const ok = await runWithFeedback(() => createWorkloadRequestAction({ type: v.type as "REQUEST_HELP", taskId: v.taskId || null, suggestedUserId: v.suggestedUserId || null, suggestedDueDate: wibLocalToIso(v.suggestedDueDate) as never, reason: v.reason }), "Permintaan dikirim");
              setBusy(false);
              if (ok) setOpen(false);
            }}>Kirim</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function CancelProposalButton({ id }: { id: string }) {
  return <Button size="xs" variant="ghost" onClick={async () => { if (await confirmAction({ title: "Batalkan pengajuan?", danger: true, confirmText: "Batalkan" })) await runWithFeedback(() => cancelProposalAction(id)); }}>Batalkan</Button>;
}
