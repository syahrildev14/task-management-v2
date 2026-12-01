/**
 * ==========================================================
 * MODUL       : src/lib/theme-colors.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Warna tema dinamis — daftar preset + warna kustom (hex) → CSS variable shadcn
 *               (--primary, --ring, --chart-1, --sidebar-primary, ...) untuk mode terang & gelap.
 * DIPANGGIL   : server/services/settings.service (validasi & simpan), app/(app)/layout.tsx (inject <style>),
 *               app/(app)/settings/theme-color.tsx (preview langsung di browser)
 * MEMANGGIL   : zod (tanpa dependency lain; aman dipakai di server & client)
 * DATA MASUK  : AppearanceSettings { preset, customColor } dari system_settings.key = "appearance"
 * DATA KELUAR : string CSS `html:root{...} html.dark{...}`
 * RISIKO      : CSS di-inject sebagai <style>. Input WAJIB lolos `appearanceSchema` (hex ketat / id preset),
 *               dan string CSS hanya dibangun dari ANGKA hasil hitungan — tidak pernah dari teks user mentah.
 * ==========================================================
 */
import { z } from "zod";

/** Warna dalam ruang OKLCH (L 0–1, C ≥ 0, H derajat). Dipakai shadcn/Tailwind v4 di globals.css. */
export type Oklch = { l: number; c: number; h: number };

/**
 * Preset warna. `c`/`h` = chroma & hue warna utama.
 * `l` (opsional) = lightness tombol di mode terang; default 0.511 (= nilai indigo bawaan globals.css).
 * Warna kuning/oranye memakai L lebih tinggi agar tidak tampak cokelat, sehingga teks tombolnya gelap.
 */
export const THEME_PRESETS = [
  { id: "indigo", label: "Indigo", c: 0.262, h: 276.966 },
  { id: "blue", label: "Biru", c: 0.243, h: 262.881 },
  { id: "sky", label: "Langit", c: 0.165, h: 236.62, l: 0.588 },
  { id: "teal", label: "Teal", c: 0.118, h: 184.704, l: 0.56 },
  { id: "emerald", label: "Zamrud", c: 0.15, h: 162.48, l: 0.55 },
  { id: "green", label: "Hijau", c: 0.17, h: 149.579, l: 0.56 },
  { id: "amber", label: "Kuning", c: 0.17, h: 70.08, l: 0.72 },
  { id: "orange", label: "Oranye", c: 0.213, h: 47.604, l: 0.646 },
  { id: "rose", label: "Mawar", c: 0.246, h: 16.439, l: 0.586 },
  { id: "pink", label: "Pink", c: 0.25, h: 354.308, l: 0.592 },
  { id: "violet", label: "Ungu", c: 0.27, h: 292.581, l: 0.541 },
  { id: "slate", label: "Netral", c: 0.042, h: 264.695, l: 0.372 },
] as const satisfies readonly { id: string; label: string; c: number; h: number; l?: number }[];

export type ThemePresetId = (typeof THEME_PRESETS)[number]["id"] | "custom";
const PRESET_IDS = THEME_PRESETS.map((p) => p.id) as [string, ...string[]];

export const DEFAULT_APPEARANCE = { preset: "indigo" as ThemePresetId, customColor: "#4f46e5" };

// GUARD keamanan: hanya id preset yang dikenal atau "custom"; hex wajib 6 digit (#rrggbb).
// Tanpa regex ketat ini, nilai seperti "red;} body{display:none" bisa ikut ke <style>.
export const appearanceSchema = z.object({
  preset: z.enum([...PRESET_IDS, "custom"]),
  customColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Warna harus format hex #RRGGBB"),
});
export type AppearanceSettings = z.infer<typeof appearanceSchema>;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const fmt = (o: Oklch) => `oklch(${o.l.toFixed(3)} ${o.c.toFixed(3)} ${o.h.toFixed(3)})`;

/**
 * Konversi hex sRGB → OKLCH (rumus resmi OKLab, Björn Ottosson 2020).
 * Konstanta matriks berasal dari spesifikasi OKLab, bukan angka karangan.
 */
export function hexToOklch(hex: string): Oklch {
  const n = parseInt(hex.slice(1), 16);
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = lin;
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  const c = Math.sqrt(A * A + B * B);
  let h = (Math.atan2(B, A) * 180) / Math.PI;
  if (h < 0) h += 360;
  // Warna abu-abu (chroma ~0) tidak punya hue yang berarti; pakai 0 agar stabil.
  return { l: L, c, h: c < 0.0001 ? 0 : h };
}

/** Warna dasar (mode terang) dari pengaturan tampilan. */
export function baseColor(a: AppearanceSettings): Oklch {
  if (a.preset === "custom") {
    const o = hexToOklch(a.customColor);
    // Batas L 0.3–0.8: terlalu gelap tak terlihat di mode gelap, terlalu terang tak terbaca di latar putih.
    return { l: clamp(o.l, 0.3, 0.8), c: o.c, h: o.h };
  }
  const p = THEME_PRESETS.find((x) => x.id === a.preset) ?? THEME_PRESETS[0];
  return { l: "l" in p ? p.l : 0.511, c: p.c, h: p.h };
}

// Batas lightness agar teks putih masih terbaca di atas tombol; di atas ini teks tombol jadi gelap.
const LIGHT_TEXT_MAX_L = 0.68;
const onColor = (o: Oklch) => (o.l > LIGHT_TEXT_MAX_L ? "oklch(0.205 0 0)" : "oklch(0.985 0 0)");

/**
 * Warna cahaya latar (body::before di globals.css & halaman login) — semuanya turunan warna tema:
 *   --glow-1 = hue tema (kanan-atas), --glow-2 = hue +40° (kanan-bawah), --glow-3 = hue −40° (kiri-bawah),
 *   --glow-mid = hue +70° (tengah, sangat tipis). Palet analog → bervariasi namun tetap selaras dengan tema.
 * Chroma dibatasi agar tidak "neon"; warna abu-abu (custom chroma ~0) menghasilkan cahaya netral.
 */
function glowTokens(b: Oklch, mode: "light" | "dark"): Record<"--glow-1" | "--glow-2" | "--glow-3" | "--glow-mid", string> {
  const c = clamp(b.c, 0, 0.2);
  const l = mode === "light" ? 0.72 : 0.58;
  const at = (dh: number, ll = l) => fmt({ l: ll, c, h: (((b.h + dh) % 360) + 360) % 360 });
  return { "--glow-1": at(0), "--glow-2": at(40), "--glow-3": at(-40), "--glow-mid": at(70, mode === "light" ? 0.8 : 0.6) };
}

/**
 * Turunkan seluruh token warna dari SATU warna dasar.
 * Rasio (×0.7, ×0.9, L 0.673, dst.) dikalibrasi dari palet indigo bawaan shadcn di globals.css,
 * sehingga preset "indigo" menghasilkan nilai yang (hampir) sama dengan tampilan sebelumnya.
 */
export function themeTokens(a: AppearanceSettings) {
  const b = baseColor(a);
  const dark: Oklch = { l: clamp(Math.max(b.l + 0.16, 0.673), 0.6, 0.82), c: b.c * 0.7, h: b.h };
  return {
    light: {
      ...glowTokens(b, "light"),
      "--primary": fmt(b),
      "--primary-foreground": onColor(b),
      "--ring": fmt({ l: clamp(b.l + 0.16, 0.55, 0.85), c: b.c * 0.7, h: b.h }),
      "--chart-1": fmt({ l: clamp(b.l + 0.074, 0.45, 0.85), c: b.c * 0.89, h: b.h }),
      "--sidebar-primary": fmt(b),
      "--sidebar-primary-foreground": onColor(b),
    },
    dark: {
      ...glowTokens(b, "dark"),
      "--primary": fmt(dark),
      "--primary-foreground": onColor(dark),
      "--ring": fmt({ l: clamp(dark.l - 0.088, 0.45, 0.8), c: b.c * 0.89, h: b.h }),
      "--chart-1": fmt(dark),
      "--sidebar-primary": fmt({ l: clamp(b.l - 0.023, 0.4, 0.75), c: b.c * 0.93, h: b.h }),
      "--sidebar-primary-foreground": onColor({ ...b, l: clamp(b.l - 0.023, 0.4, 0.75) }),
    },
  };
}

/**
 * CSS siap inject. Selector `html:root` / `html.dark` sengaja lebih spesifik daripada `:root` / `.dark`
 * di globals.css, supaya menang tanpa bergantung urutan stylesheet.
 */
export function buildThemeCss(a: AppearanceSettings): string {
  const t = themeTokens(a);
  const decl = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k}:${v};`).join("");
  return `html:root{${decl(t.light)}}html.dark{${decl(t.dark)}}`;
}

/** Warna swatch untuk UI pemilih (mode terang). */
export function swatchCss(a: AppearanceSettings) {
  return fmt(baseColor(a));
}
