/**
 * ==========================================================
 * MODUL       : src/app/(app)/layout.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Layout seluruh halaman terautentikasi. Validasi sesi di server (redirect /login bila tidak sah).
 * MEMANGGIL   : session.ts (requirePageAuth), ai/config.service (status AI),
 *               settings.service (warna tema organisasi) + lib/theme-colors (CSS variable)
 * ==========================================================
 */
import { AppShell } from "@/components/shell/app-shell";
import { requirePageAuth } from "@/server/auth/session";
import { aiStatus } from "@/server/ai/config.service";
import { db } from "@/server/db";
import { getAppearance } from "@/server/services/settings.service";
import { getBranding } from "@/server/services/branding.service";
import { buildThemeCss } from "@/lib/theme-colors";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const ctx = await requirePageAuth();
  const user = await db.user.findUniqueOrThrow({
    where: { id: ctx.userId },
    select: { mustChangePassword: true, roles: { select: { role: { select: { name: true } } } } },
  });
  const [ai, appearance, branding] = await Promise.all([aiStatus(ctx.orgId), getAppearance(ctx.orgId), getBranding(ctx.orgId)]);
  return (
    <>
      {/* Warna tema organisasi (Pengaturan Sistem → Warna Tema). CSS dibangun dari nilai tervalidasi saja
        (lihat lib/theme-colors.ts), jadi aman di-inject. id dipakai preview untuk mengetahui warna aktif. */}
      <style id="org-theme" dangerouslySetInnerHTML={{ __html: buildThemeCss(appearance) }} />
      <AppShell
        user={{ id: ctx.userId, name: ctx.name, email: ctx.email, roles: user.roles.map((r) => r.role.name) }}
        permissions={[...ctx.permissions]}
        aiEnabled={ctx.permissions.has("aiassistant.use") && ai.configured}
        branding={branding}
      >
        {user.mustChangePassword && (
          <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            Password Anda dibuat/di-reset oleh administrator. Segera ganti password di{" "}
            <a className="font-medium underline" href="/profile">
              halaman Profil
            </a>
            .
          </div>
        )}
        {children}
      </AppShell>
    </>
  );
}
