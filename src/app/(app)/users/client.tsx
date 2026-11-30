"use client";
/** MODUL : src/app/(app)/users/client.tsx — dialog user, skill, override permission, aktif/nonaktif. */
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { KeyRound, Pencil, Plus, Power, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { createUserAction, updateUserAction, setUserActiveAction, setSkillsAction, setOverridesAction } from "@/actions/management";
import { alertError, confirmAction, runWithFeedback, toastSuccess } from "@/lib/swal";
import { SelectField } from "@/components/select-field";

type Role = { id: string; name: string; key: string };
const OVERRIDE_OPTIONS = [{ value: "inherit", label: "ikut role" }, { value: "grant", label: "beri" }, { value: "revoke", label: "cabut" }];
const pw = z.string().min(8, "Minimal 8 karakter").regex(/[A-Za-z]/, "Harus ada huruf").regex(/[0-9]/, "Harus ada angka");
const schema = z.object({
  name: z.string().trim().min(2, "Wajib"),
  email: z.string().trim().email("Email tidak valid"),
  position: z.string().optional(),
  phone: z.string().optional(),
  roleIds: z.array(z.string()).min(1, "Pilih minimal satu role"),
  capacityPercent: z.coerce.number<number>().int().min(0).max(200),
  password: z.union([pw, z.literal("")]),
});
type V = z.infer<typeof schema>;

export function UserDialog({ roles, user }: { roles: Role[]; user?: { id: string } & Omit<V, "password"> }) {
  const [open, setOpen] = useState(false);
  const { register, handleSubmit, formState, control, setValue, reset } = useForm<V>({
    resolver: zodResolver(schema.refine((v) => !!user || v.password.length > 0, { message: "Password awal wajib", path: ["password"] })),
    defaultValues: { name: "", email: "", position: "", phone: "", roleIds: [], capacityPercent: 100, password: "", ...user },
  });
  const roleIds = useWatch({ control, name: "roleIds" });
  return (
    <>
      {user ? <Button size="icon-xs" variant="ghost" title="Ubah" onClick={() => setOpen(true)}><Pencil className="size-3.5" /></Button> : <Button onClick={() => setOpen(true)}><Plus className="size-4" /> User Baru</Button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{user ? "Ubah User" : "User Baru"}</DialogTitle><DialogDescription>{user ? "Kosongkan password bila tidak ingin me-reset." : "User wajib mengganti password saat login pertama."}</DialogDescription></DialogHeader>
          <form
            id="user-form"
            onSubmit={handleSubmit(async (v) => {
              const payload = { ...v, position: v.position || null, phone: v.phone || null };
              const r = user ? await updateUserAction(user.id, payload) : await createUserAction({ ...payload, mustChangePassword: true });
              if (!r.ok) return alertError(r.error);
              toastSuccess(user ? "User diperbarui" : "User dibuat");
              setOpen(false);
              if (!user) reset();
            })}
          >
            <FieldGroup>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field data-invalid={!!formState.errors.name}><FieldLabel>Nama</FieldLabel><Input {...register("name")} /><FieldError errors={[formState.errors.name]} /></Field>
                <Field data-invalid={!!formState.errors.email}><FieldLabel>Email</FieldLabel><Input type="email" {...register("email")} /><FieldError errors={[formState.errors.email]} /></Field>
                <Field><FieldLabel>Jabatan</FieldLabel><Input {...register("position")} /></Field>
                <Field><FieldLabel>Telepon</FieldLabel><Input {...register("phone")} /></Field>
                <Field><FieldLabel>Kapasitas kerja (%)</FieldLabel><Input type="number" min={0} max={200} {...register("capacityPercent")} /><FieldDescription>100 = penuh sesuai jadwal; 50 = paruh waktu.</FieldDescription></Field>
                <Field data-invalid={!!formState.errors.password}><FieldLabel>{user ? "Reset password" : "Password awal"}</FieldLabel><Input type="password" autoComplete="new-password" {...register("password")} /><FieldError errors={[formState.errors.password]} /></Field>
              </div>
              <Field data-invalid={!!formState.errors.roleIds}>
                <FieldLabel>Role</FieldLabel>
                <div className="grid grid-cols-2 gap-1.5">
                  {roles.map((r) => <label key={r.id} className="flex items-center gap-2 text-sm"><Checkbox checked={roleIds.includes(r.id)} onCheckedChange={(c) => setValue("roleIds", c ? [...roleIds, r.id] : roleIds.filter((x) => x !== r.id))} /> {r.name}</label>)}
                </div>
                <FieldError errors={[formState.errors.roleIds]} />
              </Field>
            </FieldGroup>
          </form>
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Batal</Button><Button type="submit" form="user-form" disabled={formState.isSubmitting}>Simpan</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ToggleActiveButton({ id, active, name }: { id: string; active: boolean; name: string }) {
  return (
    <Button size="icon-xs" variant="ghost" title={active ? "Nonaktifkan" : "Aktifkan"} onClick={async () => {
      const ok = await confirmAction({ title: active ? `Nonaktifkan ${name}?` : `Aktifkan ${name}?`, text: active ? "User tidak dapat login dan seluruh sesinya dicabut. Data & riwayat tetap tersimpan." : "User dapat login kembali.", danger: active });
      if (ok) await runWithFeedback(() => setUserActiveAction(id, !active));
    }}><Power className={`size-3.5 ${active ? "text-red-600" : "text-emerald-600"}`} /></Button>
  );
}

export function SkillsDialog({ userId, name, categories, skills }: { userId: string; name: string; categories: { id: string; name: string }[]; skills: { categoryId: string; level: number }[] }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<Record<string, number>>(() => Object.fromEntries(skills.map((s) => [s.categoryId, s.level])));
  return (
    <>
      <Button size="icon-xs" variant="ghost" title="Skill" onClick={() => setOpen(true)}><Star className="size-3.5" /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Skill {name}</DialogTitle><DialogDescription>Dipakai rekomendasi assignee (level 1–5; 0 = tidak punya).</DialogDescription></DialogHeader>
          <div className="flex flex-col gap-2">
            {categories.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 text-sm">
                <span>{c.name}</span>
                <SelectField aria-label={`Level skill ${c.name}`} className="w-20" value={String(state[c.id] ?? 0)} onValueChange={(l) => setState({ ...state, [c.id]: Number(l) })} options={[0, 1, 2, 3, 4, 5].map((l) => ({ value: String(l), label: l === 0 ? "—" : String(l) }))} />
              </div>
            ))}
          </div>
          <DialogFooter><Button onClick={async () => { const ok = await runWithFeedback(() => setSkillsAction(userId, Object.entries(state).filter(([, l]) => l > 0).map(([categoryId, level]) => ({ categoryId, level })))); if (ok) setOpen(false); }}>Simpan</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function OverridesDialog({ userId, name, all, current }: { userId: string; name: string; all: readonly string[]; current: { key: string; granted: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<Record<string, "inherit" | "grant" | "revoke">>(() => Object.fromEntries(current.map((c) => [c.key, c.granted ? "grant" : "revoke"])));
  return (
    <>
      <Button size="icon-xs" variant="ghost" title="Override permission" onClick={() => setOpen(true)}><KeyRound className="size-3.5" /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Override Permission — {name}</DialogTitle><DialogDescription>Tambah/cabut permission khusus user ini di luar role. Tidak berlaku untuk Super Admin.</DialogDescription></DialogHeader>
          <div className="flex flex-col gap-1">
            {all.map((k) => (
              <div key={k} className="flex items-center justify-between text-sm">
                <code className="text-xs">{k}</code>
                <SelectField aria-label={`Override ${k}`} size="sm" className="w-28 text-xs" value={state[k] ?? "inherit"} onValueChange={(x) => setState({ ...state, [k]: x as "inherit" | "grant" | "revoke" })} options={OVERRIDE_OPTIONS} />
              </div>
            ))}
          </div>
          <DialogFooter><Button onClick={async () => { const ok = await runWithFeedback(() => setOverridesAction(userId, Object.entries(state).filter(([, v]) => v !== "inherit").map(([key, v]) => ({ key, granted: v === "grant" })))); if (ok) setOpen(false); }}>Simpan</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

