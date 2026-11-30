"use client";
/**
 * ==========================================================
 * MODUL       : src/app/(app)/settings/logo-card.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Identitas Sistem — ubah NAMA SISTEM & LOGO secara dinamis (sidebar, halaman login, judul tab):
 *               nama → simpan; logo: pilih file → pratinjau → simpan, atau kembalikan ke ikon bawaan.
 * DIPANGGIL   : app/(app)/settings/page.tsx (hanya settings.manage)
 * MEMANGGIL   : saveAppNameAction, POST/DELETE /api/branding/logo (validasi ulang penuh di server), BrandMark
 * RISIKO      : Validasi di browser hanya untuk umpan balik cepat — server tetap memeriksa isi file (magic bytes).
 * ==========================================================
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImageUp, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveAppNameAction } from "@/actions/management";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BrandMark } from "@/components/brand-mark";
import { alertError, confirmAction, runWithFeedback, toastSuccess } from "@/lib/swal";

// Harus sama dengan aturan server (branding.service: LOGO_MAX_BYTES & LOGO_TYPES).
const MAX_BYTES = 1024 * 1024;
const ACCEPT = ["image/png", "image/jpeg", "image/webp"];

export function LogoCard({ logoUrl, appName }: { logoUrl: string | null; appName: string }) {
  const router = useRouter();
  // Nama sistem: batas 2–40 karakter sama dengan appNameSchema di branding.service (validasi final di server).
  const [name, setName] = useState(appName);
  const [savedName, setSavedName] = useState(appName);
  const nameValid = name.trim().length >= 2 && name.trim().length <= 40;
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // URL pratinjau lokal (blob:) dibuat saat file dipilih & DIBEBASKAN saat diganti/dibatalkan/komponen ditutup
  // agar tidak bocor memori. Ref menyimpan URL aktif untuk cleanup saat unmount.
  const previewRef = useRef<string | null>(null);
  const setPreviewUrl = (url: string | null) => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = url;
    setPreview(url);
  };
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); }, []);

  function pick(f: File | undefined) {
    if (!f) return;
    if (!ACCEPT.includes(f.type)) return alertError("Format logo harus PNG, JPG, atau WEBP. SVG tidak didukung demi keamanan.");
    if (f.size > MAX_BYTES) return alertError("Ukuran logo maksimal 1 MB.");
    setFile(f);
    setPreviewUrl(URL.createObjectURL(f));
  }
  function clearPick() {
    setFile(null);
    setPreviewUrl(null);
    if (input.current) input.current.value = "";
  }

  async function save() {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/branding/logo", { method: "POST", body: fd }).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return alertError((r && (await r.json().catch(() => null))?.error) || "Gagal mengunggah logo.");
    clearPick();
    toastSuccess("Logo sistem diperbarui");
    router.refresh(); // sidebar & halaman ini memuat URL logo baru dari server
  }

  async function reset() {
    if (!(await confirmAction({ title: "Kembalikan logo bawaan?", text: "Logo yang diunggah akan dihapus dan diganti ikon bawaan." }))) return;
    setBusy(true);
    const r = await fetch("/api/branding/logo", { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return alertError("Gagal mengembalikan logo bawaan.");
    toastSuccess("Logo dikembalikan ke bawaan");
    router.refresh();
  }

  const shown = preview ?? logoUrl;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Identitas Sistem</CardTitle>
        <CardDescription>Nama & logo tampil di sidebar, halaman login, dan judul tab browser.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {/* Pratinjau dalam dua konteks dengan ukuran ASLI: sidebar (logo 40 px) & login (logo 56 px). */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex w-60 items-center gap-2.5 rounded-xl border bg-background/60 px-4 py-3">
            <BrandMark logoUrl={shown} className="size-10 rounded-xl" />
            <span className="line-clamp-2 min-w-0 leading-tight font-semibold tracking-tight">{name.trim() || appName}</span>
          </div>
          <div className="flex items-center gap-3">
            <BrandMark logoUrl={shown} className="size-14 rounded-2xl" />
            <span className="text-xl font-semibold tracking-tight">{name.trim() || appName}</span>
          </div>
          {(preview || name.trim() !== savedName) && <span className="text-xs text-muted-foreground">Pratinjau — belum disimpan</span>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="app-name" className="text-sm font-medium">Nama sistem</label>
          <div className="flex flex-wrap gap-2">
            <Input id="app-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="max-w-xs" placeholder="mis. Garuda Task" />
            <Button
              disabled={!nameValid || name.trim() === savedName}
              onClick={async () => { const r = await runWithFeedback(() => saveAppNameAction(name)); if (r) setSavedName(r); }}
            >
              Simpan Nama
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">2–40 karakter.</span>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Logo</span>
          <span className="text-xs text-muted-foreground">PNG/JPG/WEBP, maks 1 MB. Disarankan persegi 256–512 px, latar transparan, tanpa ruang kosong berlebih di tepi agar tampak besar.</span>
        </div>
        <input ref={input} type="file" accept={ACCEPT.join(",")} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}><ImageUp className="size-3.5" /> Pilih Gambar</Button>
          {file && <Button disabled={busy} onClick={save}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : null} Simpan Logo</Button>}
          {file && <Button variant="ghost" disabled={busy} onClick={clearPick}>Batal</Button>}
          {!file && logoUrl && <Button variant="ghost" disabled={busy} onClick={reset}><RotateCcw className="size-3.5" /> Kembalikan bawaan</Button>}
        </div>
      </CardContent>
    </Card>
  );
}
