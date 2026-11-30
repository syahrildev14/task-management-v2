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
import { DEFAULT_APP_NAME, getBranding, getPublicBranding } from "@/server/services/branding.service";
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
  try {
    const ctx = await getAuth();
    appName = (ctx ? await getBranding(ctx.orgId) : await getPublicBranding()).appName;
  } catch { /* pakai nama bawaan */ }
  return {
    title: { default: appName, template: `%s · ${appName}` },
    description: "Task management berbasis produktivitas karyawan dengan AI Assistant",
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="id" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
