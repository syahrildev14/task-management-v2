"use client";
/** MODUL : src/app/(app)/profile/client.tsx — form profil & ganti password (React Hook Form + Zod). */
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { updateProfileAction } from "@/actions/management";
import { changePasswordAction } from "@/actions/auth";
import { runWithFeedback } from "@/lib/swal";

const profileSchema = z.object({ name: z.string().trim().min(2, "Nama minimal 2 karakter"), phone: z.string().max(40), position: z.string().max(120) });

export function ProfileForm({ initial }: { initial: z.infer<typeof profileSchema> }) {
  const { register, handleSubmit, formState } = useForm({ resolver: zodResolver(profileSchema), defaultValues: initial });
  return (
    <form onSubmit={handleSubmit((v) => runWithFeedback(() => updateProfileAction({ ...v, phone: v.phone || null, position: v.position || null })))}>
      <FieldGroup>
        <Field data-invalid={!!formState.errors.name}><FieldLabel>Nama</FieldLabel><Input {...register("name")} /><FieldError errors={[formState.errors.name]} /></Field>
        <Field><FieldLabel>Jabatan</FieldLabel><Input {...register("position")} /></Field>
        <Field><FieldLabel>Telepon</FieldLabel><Input {...register("phone")} /></Field>
        <Button type="submit" className="w-fit" disabled={formState.isSubmitting}>Simpan</Button>
      </FieldGroup>
    </form>
  );
}

const pwSchema = z
  .object({
    currentPassword: z.string().min(1, "Wajib diisi"),
    newPassword: z.string().min(8, "Minimal 8 karakter").regex(/[A-Za-z]/, "Harus ada huruf").regex(/[0-9]/, "Harus ada angka"),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, { message: "Konfirmasi tidak sama", path: ["confirm"] });

export function PasswordForm({ mustChange }: { mustChange: boolean }) {
  const { register, handleSubmit, formState, reset } = useForm({ resolver: zodResolver(pwSchema), defaultValues: { currentPassword: "", newPassword: "", confirm: "" } });
  return (
    <form onSubmit={handleSubmit(async (v) => { const ok = await runWithFeedback(() => changePasswordAction({ currentPassword: v.currentPassword, newPassword: v.newPassword })); if (ok) reset(); })}>
      <FieldGroup>
        {mustChange && <p className="rounded-md bg-amber-100 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">Anda wajib mengganti password sementara dari administrator.</p>}
        <Field data-invalid={!!formState.errors.currentPassword}><FieldLabel>Password saat ini</FieldLabel><Input type="password" autoComplete="current-password" {...register("currentPassword")} /><FieldError errors={[formState.errors.currentPassword]} /></Field>
        <Field data-invalid={!!formState.errors.newPassword}><FieldLabel>Password baru</FieldLabel><Input type="password" autoComplete="new-password" {...register("newPassword")} /><FieldError errors={[formState.errors.newPassword]} /></Field>
        <Field data-invalid={!!formState.errors.confirm}><FieldLabel>Konfirmasi password baru</FieldLabel><Input type="password" autoComplete="new-password" {...register("confirm")} /><FieldError errors={[formState.errors.confirm]} /></Field>
        <Button type="submit" className="w-fit" disabled={formState.isSubmitting}>Ganti Password</Button>
      </FieldGroup>
    </form>
  );
}
