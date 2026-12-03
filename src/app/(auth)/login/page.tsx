/**
 * ==========================================================
 * MODUL       : src/app/(auth)/login/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Halaman login. Tidak ada registrasi publik — akun dibuat administrator.
 *               Desain: latar cahaya warna tema + efek kaca, animasi brand (Lottie, transparan TANPA kartu/latar),
 *               logo & NAMA sistem dinamis + warna tema organisasi (Pengaturan Sistem).
 *               Tata letak "desain kaca" (dipilih Boss 30 Nov 2026, versi sebelum penyesuaian tanpa-scroll):
 *               di layar rendah (≈ ≤ 800 px) halaman dapat menggulir.
 * MEMANGGIL   : session (getAuth), branding.service (logo & organisasi publik), settings.service (warna tema),
 *               lib/theme-colors (CSS), LottieAnimation, BrandMark, LoginForm
 * RISIKO      : Halaman PUBLIK: hanya menampilkan logo & warna tema (bukan data internal). Organisasi dipilih
 *               otomatis HANYA bila sistem berisi satu organisasi (getPublicOrgId) — selain itu tampilan default.
 * ==========================================================
 */
import { redirect } from "next/navigation";
import { Bot, Gauge, Timer } from "lucide-react";
import { getAuth } from "@/server/auth/session";
import { DEFAULT_BRANDING, getBranding, getPublicOrgId } from "@/server/services/branding.service";
import { getAppearance } from "@/server/services/settings.service";
import { buildThemeCss } from "@/lib/theme-colors";
import { LottieAnimation } from "@/components/lottie-animation";
import { BrandMark } from "@/components/brand-mark";
import { PwaInstallButton } from "@/components/pwa-install-button";
import { LoginForm } from "./login-form";

export const metadata = { title: "Masuk" };

const FEATURES = [
  { icon: Gauge, title: "Beban kerja terukur", text: "Distribusi tugas berbasis kapasitas jam kerja nyata." },
  { icon: Timer, title: "Time tracking akurat", text: "Hanya jam di dalam jadwal kerja yang dihitung." },
  { icon: Bot, title: "AI Assistant", text: "Draf tugas otomatis — tetap Anda yang menyetujui." },
];

export default async function LoginPage() {
  if (await getAuth()) redirect("/");
  const isDev = process.env.NODE_ENV !== "production";
  const orgId = await getPublicOrgId();
  const [branding, appearance] = orgId ? await Promise.all([getBranding(orgId), getAppearance(orgId)]) : [DEFAULT_BRANDING, null];

  return (
    <div className="relative min-h-screen overflow-hidden">
      {/* Warna tema organisasi juga berlaku di login (CSS dari nilai tervalidasi — lihat lib/theme-colors.ts). */}
      {appearance && <style id="org-theme" dangerouslySetInnerHTML={{ __html: buildThemeCss(appearance) }} />}

      {/* Cahaya dekoratif mengikuti warna tema; di atas gradasi body::before (globals.css). Cahaya kiri-atas sengaja dihapus. */}
      <div aria-hidden className="pointer-events-none absolute -right-48 -bottom-48 size-[38rem] rounded-full bg-(--glow-2)/20 blur-3xl" />

      <div className="relative mx-auto grid min-h-screen w-full max-w-7xl items-center gap-8 px-5 py-8 lg:grid-cols-[1.15fr_1fr] lg:gap-14 lg:px-12">
        {/* ---------------- Kiri: identitas + cerita produk + animasi ---------------- */}
        <section className="flex flex-col gap-6">
          <div className="flex items-center gap-3">
            {/* Logo 56 px agar logo detail (lambang + tulisan) tetap terbaca. Nama & logo dari Pengaturan Sistem. */}
            <BrandMark logoUrl={branding.logoUrl} className="size-14 rounded-2xl" />
            <span className="line-clamp-2 text-xl leading-tight font-semibold tracking-tight">{branding.appName}</span>
          </div>

          <div className="hidden lg:block">
            <span className="glass inline-flex items-center gap-1.5 rounded-full border bg-card/60 px-3 py-1 text-xs font-medium text-muted-foreground">
              <span className="size-1.5 rounded-full bg-primary" /> Task &amp; Productivity Management
            </span>
            <h1 className="mt-4 text-4xl leading-[1.15] font-semibold tracking-tight xl:text-5xl">
              Tugas yang tepat, untuk orang yang tepat,{" "}
              <span className="bg-gradient-to-r from-primary to-chart-5 bg-clip-text text-transparent">di waktu yang tepat.</span>
            </h1>
            <p className="mt-4 max-w-lg text-base text-muted-foreground">Kelola tugas tim berdasarkan kapasitas kerja, pantau waktu secara adil, dan biarkan AI membantu membagi beban dengan seimbang.</p>
          </div>

          {/* Animasi transparan — tanpa kartu/latar. Pendaran warna tema di belakangnya memberi kedalaman. */}
          <div className="relative mx-auto w-full max-w-sm sm:max-w-md lg:mx-0 lg:max-w-xl">
            <div aria-hidden className="absolute inset-x-8 top-1/4 bottom-0 rounded-full bg-primary/20 blur-3xl" />
            <LottieAnimation className="login-float relative" />
          </div>

          <ul className="hidden gap-3 sm:grid sm:grid-cols-3">
            {FEATURES.map((f) => (
              <li key={f.title} className="glass rounded-2xl border bg-card/55 p-3.5">
                <f.icon className="size-4 text-primary" />
                <div className="mt-2 text-sm font-semibold">{f.title}</div>
                <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{f.text}</div>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------------- Kanan: form login ---------------- */}
        <section className="mx-auto w-full max-w-md">
          <div className="glass rounded-3xl border bg-card/70 p-7 shadow-2xl shadow-primary/10 sm:p-9">
            <h2 className="text-2xl font-semibold tracking-tight">Selamat datang kembali</h2>
            <p className="mt-1.5 mb-7 text-sm text-muted-foreground">Masuk dengan akun yang dibuat oleh administrator.</p>
            <LoginForm />
            {isDev && (
              <div className="mt-6 rounded-xl border border-dashed bg-background/50 p-3 text-xs text-muted-foreground">
                <div className="font-medium text-foreground">Akun demo (development)</div>
                admin@demo.local · supervisor@demo.local · budi@demo.local — password <code>Demo12345</code>
              </div>
            )}
          </div>
          <div className="mx-auto mt-4 max-w-xs">
            <PwaInstallButton variant="full" />
          </div>
          <p className="mt-5 text-center text-xs text-muted-foreground">© {new Date().getFullYear()} {branding.appName} · Akses hanya untuk anggota tim terdaftar</p>
        </section>
      </div>
    </div>
  );
}
