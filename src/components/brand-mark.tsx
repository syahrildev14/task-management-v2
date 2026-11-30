/**
 * ==========================================================
 * MODUL       : src/components/brand-mark.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Logo sistem (gambar yang diunggah admin) atau ikon bawaan bila belum diatur. Satu komponen
 *               untuk sidebar, halaman login, dan pratinjau di Pengaturan Sistem agar tampilannya konsisten.
 * DIPANGGIL   : components/shell/app-shell.tsx, app/(auth)/login/page.tsx, app/(app)/settings/logo-card.tsx
 * DATA MASUK  : logoUrl dari branding.service.getBranding (null = ikon bawaan)
 * ==========================================================
 */
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export function BrandMark({ logoUrl, className }: { logoUrl: string | null; className?: string }) {
  if (logoUrl)
    // <img> biasa (bukan next/image): file sudah kecil (≤ 1 MB), di-cache permanen via URL berversi,
    // dan berasal dari route sendiri — tidak perlu optimasi gambar.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logoUrl} alt="Logo" className={cn("size-7 shrink-0 rounded-lg object-contain", className)} />;
  return (
    <div className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground", className)}>
      <Sparkles className="size-[58%]" />
    </div>
  );
}
