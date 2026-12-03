/**
 * ==========================================================
 * MODUL       : src/app/layout.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Root layout: font, ThemeProvider (light/dark), TooltipProvider, judul tab dinamis (nama sistem).
 * DIPANGGIL   : Next.js App Router (seluruh halaman)
 * ==========================================================
 */
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getAuth } from "@/server/auth/session";
import { DEFAULT_APP_NAME, getBranding, getPublicBranding, getPublicOrgId } from "@/server/services/branding.service";
import { getAppearance } from "@/server/services/settings.service";
import { forcedThemeFor } from "@/lib/theme-colors";
import { PWA_CAPTURE_SCRIPT } from "@/lib/pwa-install";
import "./globals.css";

const geistSans = Geist({ variable: "--font-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

/**
 * Judul tab = "<halaman> · <Nama Sistem>" (Pengaturan Sistem → Identitas Sistem).
 * Login: organisasi user; belum login: organisasi publik (hanya bila sistem berisi satu organisasi).
 * GUARD: gagal baca DB → nama bawaan, agar seluruh halaman tidak ikut error hanya karena judul tab.
 */
export async function generateMetadata(): Promise<Metadata> {
  let appName = DEFAULT_APP_NAME;
  let logoUrl: string | null = null;
  try {
    const ctx = await getAuth();
    ({ appName, logoUrl } = ctx ? await getBranding(ctx.orgId) : await getPublicBranding());
  } catch { /* pakai nama & ikon bawaan */ }
  return {
    title: { default: appName, template: `%s · ${appName}` },
    description: "Task management berbasis produktivitas karyawan dengan AI Assistant",
    // iPhone/iPad: dapat dipasang ke layar utama sebagai web app (syarat push notification di iOS).
    appleWebApp: { capable: true, title: appName, statusBarStyle: "default" },
    // Ikon tab = logo sistem (Pengaturan Sistem → Logo) bila ada; URL berversi (?v=) sehingga ganti logo = ikon baru.
    // Tanpa logo → ikon bawaan aplikasi (public/favicon.ico & apple-touch-icon.png).
    icons: logoUrl
      ? {
          icon: [
            { url: `${logoUrl}&size=32`, type: "image/png", sizes: "32x32" },
            { url: `${logoUrl}&size=192`, type: "image/png", sizes: "192x192" },
          ],
          apple: { url: `${logoUrl}&size=180&bg=solid`, sizes: "180x180" },
        }
      : { icon: { url: "/favicon.ico", sizes: "48x48" }, apple: "/apple-touch-icon.png" },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

/**
 * Tema yang dipaksa oleh Warna Tema organisasi (mis. preset Space = selalu gelap).
 * Login: organisasi user; belum login: organisasi publik. GUARD: gagal baca DB → ikuti pilihan user.
 */
async function orgForcedTheme() {
  try {
    const ctx = await getAuth();
    const orgId = ctx ? ctx.orgId : await getPublicOrgId();
    return orgId ? forcedThemeFor(await getAppearance(orgId)) : undefined;
  } catch {
    return undefined;
  }
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const forcedTheme = await orgForcedTheme();
  return (
    <html lang="id" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        {/* Tangkap event "Pasang aplikasi" (PWA) sebelum React hydrate — event ini hanya terpicu sekali. Skrip konstanta. */}
        <script dangerouslySetInnerHTML={{ __html: PWA_CAPTURE_SCRIPT }} />
      </head>
      <body className="min-h-full">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange forcedTheme={forcedTheme}>
          <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
