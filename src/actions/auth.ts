/**
 * ==========================================================
 * MODUL       : src/actions/auth.ts
 * KLASIFIKASI : API
 * TUJUAN      : Server Action login/logout/ganti password (jembatan form -> auth.service + cookie).
 * DIPANGGIL   : app/(auth)/login, menu profil, halaman profil
 * RISIKO      : Pesan error login harus seragam (anti user-enumeration) — diteruskan apa adanya dari service.
 * ==========================================================
 */
"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { login, logout, changeOwnPassword } from "@/server/services/auth.service";
import { clearSessionCookie, getRequestMeta, getSessionToken, setSessionCookie } from "@/server/auth/session";
import { authed, toActionError } from "@/server/action-utils";
import type { ActionResult } from "@/lib/swal";

const loginSchema = z.object({ email: z.string().trim().email("Email tidak valid"), password: z.string().min(1, "Password wajib diisi").max(200) });

export async function loginAction(input: { email: string; password: string }): Promise<ActionResult<{ mustChangePassword: boolean }>> {
  try {
    const { email, password } = loginSchema.parse(input);
    const r = await login(email, password, await getRequestMeta());
    await setSessionCookie(r.token);
    return { ok: true, data: { mustChangePassword: r.mustChangePassword } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function logoutAction() {
  await logout(await getSessionToken());
  await clearSessionCookie();
  redirect("/login");
}

export async function changePasswordAction(input: { currentPassword: string; newPassword: string }) {
  return authed(async (ctx) => {
    await changeOwnPassword(ctx, input.currentPassword, input.newPassword, (await getSessionToken()) ?? undefined);
    return true;
  }, "Password berhasil diubah");
}
