"use client";
/**
 * MODUL       : src/app/(auth)/login/login-form.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Form login (React Hook Form + Zod) -> loginAction. Validasi final tetap di server.
 */
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { loginAction } from "@/actions/auth";
import { alertError } from "@/lib/swal";

const schema = z.object({ email: z.string().email("Email tidak valid"), password: z.string().min(1, "Password wajib diisi") });

export function LoginForm() {
  const router = useRouter();
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  return (
    <form
      onSubmit={handleSubmit(async (v) => {
        const r = await loginAction(v);
        if (!r.ok) return alertError(r.error, "Login gagal");
        router.replace(r.data.mustChangePassword ? "/profile" : "/");
        router.refresh();
      })}
    >
      <FieldGroup>
        <Field data-invalid={!!formState.errors.email}>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" type="email" autoComplete="username" autoFocus {...register("email")} />
          <FieldError errors={[formState.errors.email]} />
        </Field>
        <Field data-invalid={!!formState.errors.password}>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <Input id="password" type="password" autoComplete="current-password" {...register("password")} />
          <FieldError errors={[formState.errors.password]} />
        </Field>
        <Button type="submit" className="w-full" size="lg" disabled={formState.isSubmitting}>
          {formState.isSubmitting && <Loader2 className="size-4 animate-spin" />} Masuk
        </Button>
      </FieldGroup>
    </form>
  );
}
