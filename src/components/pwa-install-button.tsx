"use client";
/**
 * ==========================================================
 * MODUL       : src/components/pwa-install-button.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Tombol "Pasang Aplikasi" (PWA). Android/Chrome/Edge → dialog install asli browser;
 *               iPhone/iPad & browser lain → panduan langkah demi langkah; sudah terpasang → tombol disembunyikan.
 * DIPANGGIL   : components/shell/app-shell.tsx (header, varian ikon), app/(auth)/login/page.tsx (varian penuh)
 * MEMANGGIL   : lib/pwa-install (status & prompt), lib/swal (toast)
 * RISIKO      : PWA dipasang dari browser, bukan file .apk. Pemasangan WAJIB lewat HTTPS (atau localhost) —
 *               akses via http://IP-LAN tidak bisa dipasang; dialog menjelaskan hal ini.
 * ==========================================================
 */
import { useState, useSyncExternalStore } from "react";
import { Download, EllipsisVertical, Lock, PlusSquare, Share } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getInstallState, getServerInstallState, promptInstall, subscribeInstallState, type InstallState } from "@/lib/pwa-install";
import { toastSuccess } from "@/lib/swal";

export function PwaInstallButton({ variant = "icon" }: { variant?: "icon" | "full" }) {
  const state = useSyncExternalStore(subscribeInstallState, getInstallState, getServerInstallState);
  const [help, setHelp] = useState<InstallState | null>(null);
  if (state === "unknown" || state === "installed") return null;

  const onClick = async () => {
    if (state === "prompt") {
      const r = await promptInstall();
      if (r === "accepted") toastSuccess("Aplikasi sedang dipasang");
      if (r !== "unavailable") return;
    }
    setHelp(getInstallState());
  };

  return (
    <>
      {variant === "icon" ? (
        <Button variant="ghost" size="icon" aria-label="Pasang aplikasi" title="Pasang aplikasi" onClick={onClick}>
          <Download className="size-4" />
        </Button>
      ) : (
        <Button variant="outline" className="w-full" onClick={onClick}>
          <Download className="size-4" /> Pasang Aplikasi
        </Button>
      )}
      <Dialog open={!!help} onOpenChange={(o) => { if (!o) setHelp(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Pasang Aplikasi</DialogTitle>
            <DialogDescription>Aplikasi dipasang langsung dari browser (tanpa file APK), lalu terbuka seperti aplikasi biasa dari layar utama.</DialogDescription>
          </DialogHeader>
          <InstallSteps state={help} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n}</span>
      <span className="pt-0.5">{children}</span>
    </li>
  );
}

function InstallSteps({ state }: { state: InstallState | null }) {
  if (state === "insecure") {
    return (
      <div className="flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
        <Lock className="mt-0.5 size-4 shrink-0" />
        <p>Browser hanya mengizinkan pemasangan aplikasi lewat koneksi aman <b>HTTPS</b>. Buka aplikasi melalui alamat domain HTTPS resmi (bukan alamat IP <code>http://</code>), lalu tekan tombol ini lagi.</p>
      </div>
    );
  }
  if (state === "ios") {
    return (
      <ol className="flex flex-col gap-3 text-sm">
        <Step n={1}>Buka halaman ini di <b>Safari</b>.</Step>
        <Step n={2}>Ketuk tombol <b>Bagikan</b> <Share className="inline size-4 align-text-bottom" /> di bawah layar.</Step>
        <Step n={3}>Pilih <b>Tambahkan ke Layar Utama</b> <PlusSquare className="inline size-4 align-text-bottom" />, lalu ketuk <b>Tambah</b>.</Step>
        <Step n={4}>Buka aplikasi dari ikon di layar utama. Notifikasi push di iPhone hanya aktif dari aplikasi yang sudah dipasang.</Step>
      </ol>
    );
  }
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div>
        <p className="mb-2 font-medium">Android (Chrome / Edge / Samsung Internet)</p>
        <ol className="flex flex-col gap-2.5">
          <Step n={1}>Ketuk menu <b>⋮</b> <EllipsisVertical className="inline size-4 align-text-bottom" /> di pojok kanan atas browser.</Step>
          <Step n={2}>Pilih <b>Instal aplikasi</b> atau <b>Tambahkan ke layar utama</b>.</Step>
        </ol>
      </div>
      <div>
        <p className="mb-2 font-medium">Komputer (Chrome / Edge)</p>
        <ol className="flex flex-col gap-2.5">
          <Step n={1}>Klik ikon <b>Instal</b> <Download className="inline size-4 align-text-bottom" /> di ujung kanan kolom alamat, atau menu browser → <b>Instal aplikasi</b>.</Step>
        </ol>
      </div>
      <p className="text-xs text-muted-foreground">Firefox di komputer belum mendukung pemasangan aplikasi web — gunakan Chrome atau Edge.</p>
    </div>
  );
}
