"use client";
/**
 * ==========================================================
 * MODUL       : src/app/(app)/settings/theme-color.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Pemilih warna tema organisasi (preset + warna kustom) dengan PRATINJAU LANGSUNG
 *               sebelum disimpan. Setelah disimpan berlaku untuk seluruh user organisasi.
 * DIPANGGIL   : app/(app)/settings/page.tsx (hanya user dengan settings.manage)
 * MEMANGGIL   : lib/theme-colors (buildThemeCss), actions/management (saveAppearanceAction)
 * DATA MASUK  : initial = getAppearance(orgId) dari server
 * DATA KELUAR : <style id="org-theme-preview"> sementara di <body>; simpan via server action
 * RISIKO      : Preview tidak dibersihkan = user melihat warna yang belum tersimpan setelah pindah halaman.
 *               Karena itu style preview SELALU dihapus saat komponen di-unmount.
 * ==========================================================
 */
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Check, RotateCcw, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { saveAppearanceAction } from "@/actions/management";
import { runWithFeedback } from "@/lib/swal";
import { THEME_PRESETS, DEFAULT_APPEARANCE, buildThemeCss, forcedThemeFor, swatchCss, type AppearanceSettings, type ThemePresetId } from "@/lib/theme-colors";

const PREVIEW_ID = "org-theme-preview";
const HEX = /^#[0-9a-fA-F]{6}$/;

/** Pasang/hapus CSS pratinjau. Ditempel di akhir <body> agar menang atas <style id="org-theme"> (spesifisitas sama). */
function applyPreview(css: string | null) {
  let el = document.getElementById(PREVIEW_ID);
  if (!css) return el?.remove();
  if (!el) {
    el = document.createElement("style");
    el.id = PREVIEW_ID;
    document.body.appendChild(el);
  }
  el.textContent = css;
}

const same = (a: AppearanceSettings, b: AppearanceSettings) => a.preset === b.preset && (a.preset !== "custom" || a.customColor.toLowerCase() === b.customColor.toLowerCase());

export function ThemeColorCard({ initial }: { initial: AppearanceSettings }) {
  const [saved, setSaved] = useState(initial);
  const [value, setValue] = useState(initial);
  // Teks hex diketik terpisah: nilai setengah jadi ("#12") tidak boleh masuk ke `value` (akan gagal validasi).
  const [hexText, setHexText] = useState(initial.customColor);
  const dirty = !same(value, saved);

  // SIDE EFFECT: pratinjau hanya aktif selama ada perubahan belum tersimpan; cleanup saat unmount.
  useEffect(() => {
    applyPreview(dirty ? buildThemeCss(value) : null);
  }, [dirty, value]);
  useEffect(() => () => applyPreview(null), []);

  // Pratinjau preset "selalu gelap" (Space): pasang class .dark sementara; selain itu kembali ke pilihan user.
  // (forcedTheme next-themes baru berlaku setelah disimpan, saat layout dirender ulang.)
  const { theme, systemTheme } = useTheme();
  const userDark = (theme === "system" ? systemTheme : theme) === "dark";
  useEffect(() => {
    const html = document.documentElement;
    const want = forcedThemeFor(dirty ? value : saved) === "dark" || userDark;
    html.classList.toggle("dark", want);
    html.style.colorScheme = want ? "dark" : "light";
  }, [dirty, value, saved, userDark]);

  const pick = (preset: ThemePresetId) => setValue({ ...value, preset });
  const setCustom = (hex: string) => {
    setHexText(hex);
    if (HEX.test(hex)) setValue({ preset: "custom", customColor: hex.toLowerCase() });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Warna Tema</CardTitle>
        <CardDescription>Warna utama aplikasi untuk seluruh user organisasi (mode terang & gelap menyesuaikan otomatis). Klik warna untuk pratinjau langsung.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-6" role="radiogroup" aria-label="Preset warna">
          {THEME_PRESETS.map((p) => {
            const active = value.preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => pick(p.id)}
                className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-[11px] transition-colors hover:bg-muted ${active ? "border-foreground/40 bg-muted" : ""}`}
              >
                <span className="flex size-7 items-center justify-center rounded-full" style={{ background: swatchCss({ preset: p.id, customColor: value.customColor }) }}>
                  {active && <Check className="size-4 text-white mix-blend-difference" />}
                </span>
                {p.label}
              </button>
            );
          })}
        </div>

        {forcedThemeFor(value) === "dark" && (
          <p className="text-xs text-muted-foreground">Tema ini selalu tampil gelap untuk seluruh user; tombol terang/gelap disembunyikan.</p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Warna kustom</span>
          <Input type="color" aria-label="Pilih warna kustom" value={HEX.test(hexText) ? hexText : value.customColor} onChange={(e) => setCustom(e.target.value)} className="h-8 w-12 p-1" />
          <Input aria-label="Kode hex" value={hexText} onChange={(e) => setCustom(e.target.value.trim())} placeholder="#4f46e5" className="h-8 w-28 font-mono text-xs" maxLength={7} />
          {value.preset === "custom" && <Badge variant="secondary">dipakai</Badge>}
          {!HEX.test(hexText) && <span className="text-xs text-destructive">Format #RRGGBB</span>}
        </div>

        {/* Contoh elemen yang memakai warna utama agar efek pilihan terlihat sebelum disimpan. */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-3">
          <Button size="sm">Tombol utama</Button>
          <Button size="sm" variant="outline">Sekunder</Button>
          <Badge>Badge</Badge>
          <span className="text-sm font-medium text-primary">Tautan</span>
          <div className="h-2 w-24 overflow-hidden rounded-full bg-muted"><div className="h-full w-2/3 bg-primary" /></div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button disabled={!dirty} onClick={async () => { if (await runWithFeedback(() => saveAppearanceAction(value))) setSaved(value); }}>Simpan Warna</Button>
          <Button variant="outline" disabled={!dirty} onClick={() => { setValue(saved); setHexText(saved.customColor); }}><Undo2 className="size-3.5" /> Batalkan pratinjau</Button>
          <Button variant="ghost" disabled={same(value, DEFAULT_APPEARANCE)} onClick={() => { setValue(DEFAULT_APPEARANCE); setHexText(DEFAULT_APPEARANCE.customColor); }}><RotateCcw className="size-3.5" /> Default</Button>
        </div>
        {dirty && <p className="text-xs text-muted-foreground">Pratinjau — belum disimpan. Pengguna lain belum melihat perubahan ini.</p>}
      </CardContent>
    </Card>
  );
}
