"use client";
/** MODUL : src/app/(app)/approvals/client.tsx — tombol keputusan pengajuan, perpanjangan, penyesuaian beban. */
import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { SelectField } from "@/components/select-field";
import { decideProposalAction, decideExtensionAction, decideWorkloadRequestAction } from "@/actions/management";
import { confirmAction, promptReason, runWithFeedback } from "@/lib/swal";
import { datetimeLocalWib, wibLocalToIso } from "@/lib/format";

function RejectButton({ onReject }: { onReject: (reason: string) => Promise<unknown> }) {
  return (
    <Button size="sm" variant="destructive" onClick={async () => { const r = await promptReason({ title: "Tolak?", placeholder: "Alasan penolakan (wajib)", confirmText: "Tolak", danger: true }); if (r !== null) await onReject(r); }}>
      <X className="size-3.5" /> Tolak
    </Button>
  );
}

export function ProposalDecision({ id, title, estimatedMinutes }: { id: string; title: string; estimatedMinutes: number }) {
  return (
    <div className="flex gap-2">
      <Button size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700" onClick={async () => { if (await confirmAction({ title: "Setujui pengajuan?", text: `"${title}" menjadi task aktif (estimasi ${estimatedMinutes} menit) dengan pengaju sebagai assignee.` })) await runWithFeedback(() => decideProposalAction(id, { approve: true })); }}><Check className="size-3.5" /> Setujui</Button>
      <RejectButton onReject={(reason) => runWithFeedback(() => decideProposalAction(id, { approve: false, reason }))} />
    </div>
  );
}

export function ExtensionDecision({ id, requested, minutes }: { id: string; requested: string; minutes: number }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ due: datetimeLocalWib(requested), minutes, note: "" });
  return (
    <div className="flex gap-2">
      <Button size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => setOpen(true)}><Check className="size-3.5" /> Setujui</Button>
      <RejectButton onReject={(note) => runWithFeedback(() => decideExtensionAction(id, { approve: false, note }))} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Setujui Perpanjangan</DialogTitle><DialogDescription>Anda dapat menyesuaikan deadline & tambahan estimasi. Deadline awal tetap disimpan.</DialogDescription></DialogHeader>
          <FieldGroup>
            <Field><FieldLabel>Deadline disetujui (WIB)</FieldLabel><Input type="datetime-local" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} /></Field>
            <Field><FieldLabel>Tambahan estimasi (menit)</FieldLabel><Input type="number" min={0} value={v.minutes} onChange={(e) => setV({ ...v, minutes: Number(e.target.value) })} /></Field>
            <Field><FieldLabel>Catatan</FieldLabel><Textarea rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></Field>
          </FieldGroup>
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Batal</Button><Button onClick={async () => { if (await runWithFeedback(() => decideExtensionAction(id, { approve: true, note: v.note, approvedDueDate: wibLocalToIso(v.due) ?? undefined, approvedAdditionalMinutes: v.minutes }))) setOpen(false); }}>Setujui</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function WorkloadDecision({ id, type, hasTask, users, suggestedUserId, suggestedDueDate }: { id: string; type: string; hasTask: boolean; users: { id: string; name: string }[]; suggestedUserId: string | null; suggestedDueDate: string | null }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ mode: type === "TRANSFER_TASK" ? "transfer" : type === "ADJUST_DEADLINE" ? "deadline" : hasTask ? "add" : "none", userId: suggestedUserId ?? "", due: suggestedDueDate ? datetimeLocalWib(suggestedDueDate) : "", note: "" });
  return (
    <div className="flex gap-2">
      <Button size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => setOpen(true)}><Check className="size-3.5" /> Proses</Button>
      <RejectButton onReject={(note) => runWithFeedback(() => decideWorkloadRequestAction(id, { approve: false, note }))} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Setujui & Terapkan</DialogTitle><DialogDescription>Pilih perubahan yang diterapkan. Perubahan dijalankan lewat business logic (notifikasi & activity log otomatis).</DialogDescription></DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel>Tindakan</FieldLabel>
              <SelectField
                value={v.mode}
                onValueChange={(mode) => setV({ ...v, mode })}
                options={[
                  { value: "none", label: "Setujui tanpa perubahan task (catat saja)" },
                  ...(hasTask
                    ? [
                        { value: "add", label: "Tambah assignee (bantuan)" },
                        { value: "transfer", label: "Pindahkan ke anggota lain" },
                        { value: "deadline", label: "Ubah deadline" },
                      ]
                    : []),
                ]}
              />
            </Field>
            {(v.mode === "add" || v.mode === "transfer") && <Field><FieldLabel>Anggota</FieldLabel><SelectField value={v.userId} onValueChange={(userId) => setV({ ...v, userId })} placeholder="— pilih —" options={users.map((u) => ({ value: u.id, label: u.name }))} /></Field>}
            {v.mode === "deadline" && <Field><FieldLabel>Deadline baru (WIB)</FieldLabel><Input type="datetime-local" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} /></Field>}
            <Field><FieldLabel>Catatan</FieldLabel><Textarea rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Batal</Button>
            <Button onClick={async () => {
              const apply = v.mode === "add" ? { addAssigneeId: v.userId } : v.mode === "transfer" ? { transferToUserId: v.userId } : v.mode === "deadline" ? { newDueDate: wibLocalToIso(v.due) ?? undefined } : undefined;
              if ((v.mode === "add" || v.mode === "transfer") && !v.userId) return;
              if (await runWithFeedback(() => decideWorkloadRequestAction(id, { approve: true, note: v.note, apply }))) setOpen(false);
            }}>Setujui & Terapkan</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
