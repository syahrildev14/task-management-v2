"use client";
/**
 * MODUL       : src/app/(app)/projects/project-form.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Dialog buat/ubah project + tombol arsip/aktifkan kembali.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, Controller, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Archive, ArchiveRestore, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { saveProjectAction, archiveProjectAction } from "@/actions/management";
import { alertError, confirmAction, runWithFeedback, toastSuccess } from "@/lib/swal";
import { PRIORITY_LABEL, PROJECT_STATUS_LABEL } from "@/lib/format";
import { SelectField, optionsFrom } from "@/components/select-field";

type U = { id: string; name: string };
const schema = z.object({
  name: z.string().trim().min(3, "Minimal 3 karakter"),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,20}$/, "2–20 huruf besar/angka/strip"),
  description: z.string().optional(),
  ownerId: z.string().min(1, "Pilih owner"),
  supervisorId: z.string().optional(),
  memberIds: z.array(z.string()),
  startDate: z.string().optional(),
  targetDate: z.string().optional(),
  status: z.enum(["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED"]),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
type V = z.infer<typeof schema>;

export function ProjectFormDialog({ users, project }: { users: U[]; project?: { id: string } & Partial<V> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { register, handleSubmit, control, formState, setValue } = useForm<V>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", code: "", description: "", ownerId: "", supervisorId: "", memberIds: [], startDate: "", targetDate: "", status: "PLANNING", priority: "NORMAL", color: "#6366f1", ...project },
  });
  const members = useWatch({ control, name: "memberIds" });
  const userOptions = users.map((u) => ({ value: u.id, label: u.name }));
  return (
    <>
      {project ? <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Pencil className="size-3.5" /> Ubah</Button> : <Button onClick={() => setOpen(true)}><Plus className="size-4" /> Project Baru</Button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{project ? "Ubah Project" : "Project Baru"}</DialogTitle></DialogHeader>
          <form
            id="project-form"
            onSubmit={handleSubmit(async (v) => {
              const r = await saveProjectAction(project?.id ?? null, { ...v, supervisorId: v.supervisorId || null, startDate: v.startDate || null, targetDate: v.targetDate || null, description: v.description || null });
              if (!r.ok) return alertError(r.error);
              toastSuccess("Project disimpan");
              setOpen(false);
              if (!project) router.push(`/projects/${r.data}`);
            })}
          >
            <FieldGroup>
              <div className="grid gap-3 sm:grid-cols-[1fr_140px_80px]">
                <Field data-invalid={!!formState.errors.name}><FieldLabel>Nama</FieldLabel><Input {...register("name")} /><FieldError errors={[formState.errors.name]} /></Field>
                <Field data-invalid={!!formState.errors.code}><FieldLabel>Kode</FieldLabel><Input {...register("code")} placeholder="WH" /><FieldError errors={[formState.errors.code]} /></Field>
                <Field><FieldLabel>Warna</FieldLabel><Input type="color" className="p-1" {...register("color")} /></Field>
              </div>
              <Field><FieldLabel>Deskripsi</FieldLabel><Textarea rows={3} {...register("description")} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                {/* Radix Select bukan elemen <select> native → dihubungkan ke React Hook Form lewat Controller, bukan register(). */}
                <Field data-invalid={!!formState.errors.ownerId}><FieldLabel>Owner</FieldLabel><Controller control={control} name="ownerId" render={({ field }) => <SelectField value={field.value} onValueChange={field.onChange} onBlur={field.onBlur} invalid={!!formState.errors.ownerId} placeholder="— pilih —" options={userOptions} />} /><FieldError errors={[formState.errors.ownerId]} /></Field>
                <Field><FieldLabel>Supervisor</FieldLabel><Controller control={control} name="supervisorId" render={({ field }) => <SelectField value={field.value ?? ""} onValueChange={field.onChange} emptyLabel="—" options={userOptions} />} /></Field>
                <Field><FieldLabel>Status</FieldLabel><Controller control={control} name="status" render={({ field }) => <SelectField value={field.value} onValueChange={field.onChange} options={optionsFrom(PROJECT_STATUS_LABEL, ["ARCHIVED"])} />} /></Field>
                <Field><FieldLabel>Prioritas</FieldLabel><Controller control={control} name="priority" render={({ field }) => <SelectField value={field.value} onValueChange={field.onChange} options={optionsFrom(PRIORITY_LABEL)} />} /></Field>
                <Field><FieldLabel>Tanggal mulai</FieldLabel><Input type="date" {...register("startDate")} /></Field>
                <Field><FieldLabel>Target selesai</FieldLabel><Input type="date" {...register("targetDate")} /></Field>
              </div>
              <Field>
                <FieldLabel>Anggota ({members.length})</FieldLabel>
                <Controller control={control} name="memberIds" render={() => (
                  <div className="thin-scroll grid max-h-44 grid-cols-2 gap-1 overflow-y-auto rounded-lg border p-2">
                    {users.map((u) => (
                      <label key={u.id} className="flex items-center gap-2 text-sm">
                        <Checkbox checked={members.includes(u.id)} onCheckedChange={(c) => setValue("memberIds", c ? [...members, u.id] : members.filter((x) => x !== u.id))} /> {u.name}
                      </label>
                    ))}
                  </div>
                )} />
              </Field>
            </FieldGroup>
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Batal</Button>
            <Button type="submit" form="project-form" disabled={formState.isSubmitting}>Simpan</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ArchiveButton({ id, archived }: { id: string; archived: boolean }) {
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={async () => {
        const ok = await confirmAction({ title: archived ? "Aktifkan kembali project?" : "Arsipkan project?", text: archived ? "Project kembali ke status sebelum diarsipkan." : "Project yang diarsipkan tidak dapat menerima task baru. Task yang ada tidak dihapus.", danger: !archived });
        if (ok) await runWithFeedback(() => archiveProjectAction(id, !archived));
      }}
    >
      {archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />} {archived ? "Aktifkan" : "Arsipkan"}
    </Button>
  );
}
