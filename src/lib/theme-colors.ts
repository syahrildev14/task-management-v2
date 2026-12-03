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

/** Tekstur kayu oak asli (public/textures/wood-oak.jpg, 736×1472, serat vertikal). Same-origin → lolos CSP img-src 'self'. */
export const WOOD_TEXTURE_URL = "/textures/wood-oak.jpg";
/** Foto nebula (public/textures/space-nebula.jpg, 736×1394, potret) — dipakai sebagai latar `cover` tema Space. */
export const SPACE_TEXTURE_URL = "/textures/space-nebula.jpg";
/** Ilustrasi SVG orisinal tema Neon: siang (terang) & malam (gelap). Swatch memakai versi malam. */
export const NEON_TEXTURE_URL = "/textures/neon-night.svg";
/** Swatch tema Koran (halaman cetak mini). Latar memakai /textures/paper-grain.svg (lihat NEWS_SURFACE_CSS). */
export const NEWS_TEXTURE_URL = "/textures/news-swatch.svg";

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
  // Tema bertekstur: warna dasar walnut + permukaan kayu 3D (lihat WOOD_SURFACE_CSS).
  { id: "wood", label: "Kayu", c: 0.1, h: 55, l: 0.45, texture: WOOD_TEXTURE_URL },
  // Tema bertekstur: nebula + bintang berkelip, panel kaca kokpit bercahaya (lihat SPACE_SURFACE_CSS).
  { id: "space", label: "Space", c: 0.22, h: 295, l: 0.52, texture: SPACE_TEXTURE_URL, forceDark: true },
  // Tema bertekstur 2 mode: siang tropis (terang) & malam neon (gelap) — lihat NEON_SURFACE_CSS.
  { id: "neon", label: "Neon", c: 0.24, h: 355, l: 0.62, texture: NEON_TEXTURE_URL },
  // Tema bertekstur 2 mode: kertas koran (terang) & edisi malam (gelap) — lihat NEWS_SURFACE_CSS.
  { id: "news", label: "Koran", c: 0.19, h: 27, l: 0.5, texture: NEWS_TEXTURE_URL },
] as const satisfies readonly { id: string; label: string; c: number; h: number; l?: number; texture?: string; forceDark?: boolean }[];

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
  const base = `html:root{${decl(t.light)}}html.dark{${decl(t.dark)}}`;
  const tex = a.preset in TEXTURED ? TEXTURED[a.preset as keyof typeof TEXTURED] : null;
  return tex ? base + `html:root{${decl(tex.tokens.light)}}html.dark{${decl(tex.tokens.dark)}}` + tex.css : base;
}

/**
 * Tema yang dipaksa untuk preset tertentu (mis. Space = selalu gelap). Dipakai root layout (next-themes forcedTheme)
 * dan pratinjau Settings. undefined = ikuti pilihan user (terang/gelap/sistem).
 */
export function forcedThemeFor(a: Pick<AppearanceSettings, "preset"> | null | undefined): "dark" | undefined {
  const p = THEME_PRESETS.find((x) => x.id === a?.preset);
  return p && "forceDark" in p && p.forceDark ? "dark" : undefined;
}

/** Latar swatch untuk UI pemilih (mode terang). Preset bertekstur menampilkan teksturnya. */
export function swatchCss(a: AppearanceSettings) {
  const p = THEME_PRESETS.find((x) => x.id === a.preset);
  if (p && "texture" in p) return `center / cover url(${p.texture})`;
  return fmt(baseColor(a));
}

/* ==========================================================================
   TEMA KAYU (preset "wood")
   Konsep: latar = "meja" papan kayu oak (tekstur asli + sambungan papan + cahaya dari atas + vignette),
   sidebar/header = panel kayu, card/dialog = veneer kayu terang yang TIMBUL (bevel highlight atas,
   bayangan bawah, drop shadow bertingkat), tombol utama = kayu walnut timbul yang "tertekan" saat diklik.
   Mode gelap = walnut gelap (tekstur sama dengan overlay gelap) — teks krem tetap kontras.
   Keterbacaan: tekstur selalu ditutup lapisan warna semi-opak (--wood-*) agar serat tidak mengganggu teks.
   KEAMANAN: semua string di bawah KONSTANTA (tanpa input user) — aman di-inject ke <style>.
   ========================================================================== */
const WOOD_TOKENS = {
  light: {
    "--background": "oklch(0.74 0.075 68)",
    "--foreground": "oklch(0.22 0.04 50)",
    "--card": "oklch(0.975 0.018 82 / 88%)",
    "--card-foreground": "oklch(0.22 0.04 50)",
    "--popover": "oklch(0.975 0.018 82 / 97%)",
    "--popover-foreground": "oklch(0.22 0.04 50)",
    "--secondary": "oklch(0.45 0.07 55 / 10%)",
    "--secondary-foreground": "oklch(0.25 0.04 50)",
    "--muted": "oklch(0.45 0.07 55 / 9%)",
    "--muted-foreground": "oklch(0.42 0.05 55)",
    "--accent": "oklch(0.45 0.07 55 / 13%)",
    "--accent-foreground": "oklch(0.22 0.04 50)",
    "--border": "oklch(0.42 0.07 55 / 24%)",
    "--input": "oklch(0.42 0.07 55 / 32%)",
    "--sidebar": "oklch(0.9 0.04 78 / 62%)",
    "--sidebar-foreground": "oklch(0.22 0.04 50)",
    "--sidebar-accent": "oklch(1 0.01 85 / 62%)",
    "--sidebar-accent-foreground": "oklch(0.2 0.04 50)",
    "--sidebar-border": "oklch(0.4 0.07 50 / 30%)",
    "--wood-desk": "oklch(0.97 0.02 85 / 22%)",
    "--wood-veneer": "oklch(0.975 0.018 82 / 86%)",
    "--wood-panel": "oklch(0.93 0.035 80 / 60%)",
    "--wood-edge": "oklch(0.4 0.08 50 / 38%)",
    "--wood-hi": "oklch(1 0 0 / 75%)",
    "--wood-lo": "oklch(0.35 0.08 50 / 28%)",
    "--wood-drop": "oklch(0.28 0.07 45 / 50%)",
    "--glass-blur": "0px",
  },
  dark: {
    "--background": "oklch(0.2 0.03 50)",
    "--foreground": "oklch(0.95 0.02 80)",
    // Mode gelap: tombol utama = oak madu terang + teks gelap (walnut terang di atas latar gelap kurang kontras).
    "--primary": "oklch(0.74 0.1 70)",
    "--primary-foreground": "oklch(0.2 0.03 50)",
    "--ring": "oklch(0.68 0.1 68)",
    "--chart-1": "oklch(0.74 0.1 70)",
    "--sidebar-primary": "oklch(0.74 0.1 70)",
    "--sidebar-primary-foreground": "oklch(0.2 0.03 50)",
    "--card": "oklch(0.25 0.035 52 / 90%)",
    "--card-foreground": "oklch(0.95 0.02 80)",
    "--popover": "oklch(0.24 0.035 52 / 97%)",
    "--popover-foreground": "oklch(0.95 0.02 80)",
    "--secondary": "oklch(0.9 0.05 75 / 9%)",
    "--secondary-foreground": "oklch(0.95 0.02 80)",
    "--muted": "oklch(0.9 0.05 75 / 8%)",
    "--muted-foreground": "oklch(0.78 0.04 72)",
    "--accent": "oklch(0.9 0.05 75 / 12%)",
    "--accent-foreground": "oklch(0.95 0.02 80)",
    "--border": "oklch(0.85 0.06 70 / 14%)",
    "--input": "oklch(0.85 0.06 70 / 20%)",
    "--sidebar": "oklch(0.19 0.035 48 / 84%)",
    "--sidebar-foreground": "oklch(0.95 0.02 80)",
    "--sidebar-accent": "oklch(0.9 0.06 75 / 12%)",
    "--sidebar-accent-foreground": "oklch(0.97 0.02 80)",
    "--sidebar-border": "oklch(0.85 0.06 70 / 10%)",
    "--wood-desk": "oklch(0.15 0.03 45 / 80%)",
    "--wood-veneer": "oklch(0.24 0.035 52 / 88%)",
    "--wood-panel": "oklch(0.18 0.035 48 / 82%)",
    "--wood-edge": "oklch(0.08 0.02 40 / 60%)",
    "--wood-hi": "oklch(0.95 0.05 75 / 10%)",
    "--wood-lo": "oklch(0 0 0 / 35%)",
    "--wood-drop": "oklch(0.05 0.01 40 / 75%)",
    "--glass-blur": "0px",
  },
} as const;

const W = `url(${WOOD_TEXTURE_URL})`;
const WOOD_SURFACE_CSS = [
  // Meja papan: tekstur + sambungan papan tiap 368px (garis gelap + pantulan tipis) + cahaya atas + vignette.
  `html body::before{background:` +
    `radial-gradient(120% 70% at 50% -15%,oklch(1 0 0 / 22%),transparent 60%),` +
    `radial-gradient(140% 120% at 50% 45%,transparent 55%,oklch(0.2 0.05 45 / 38%)),` +
    `linear-gradient(var(--wood-desk),var(--wood-desk)),` +
    `repeating-linear-gradient(90deg,transparent 0 366px,oklch(0.25 0.06 45 / 55%) 366px 367px,oklch(1 0 0 / 22%) 367px 368px),` +
    `${W} 0 0 / 736px auto repeat,var(--background);}`,
  // Card & permukaan "glass" → veneer kayu timbul (3D): highlight atas/kiri, bayangan bawah, drop shadow bertingkat.
  `html [data-slot="card"],html .glass{` +
    `background-image:linear-gradient(180deg,oklch(1 0 0 / 10%),transparent 40%),linear-gradient(var(--wood-veneer),var(--wood-veneer)),${W};` +
    `background-size:auto,auto,736px auto;border-color:var(--wood-edge);` +
    `-webkit-backdrop-filter:none;backdrop-filter:none;` +
    `box-shadow:inset 0 1px 0 var(--wood-hi),inset 1px 0 0 color-mix(in oklch,var(--wood-hi) 50%,transparent),inset 0 -2px 0 var(--wood-lo),` +
    `0 1px 1px var(--wood-lo),0 4px 8px -3px var(--wood-drop),0 16px 30px -14px var(--wood-drop);}`,
  // Sidebar & sheet menu → panel kayu dengan tepi kanan timbul.
  `html .bg-sidebar{background-image:linear-gradient(var(--wood-panel),var(--wood-panel)),${W};background-size:auto,736px auto;` +
    `box-shadow:inset -1px 0 0 var(--wood-hi),inset -3px 0 0 var(--wood-lo),6px 0 18px -10px var(--wood-drop);}`,
  // Header → bilah kayu dengan bayangan bawah.
  `html header.sticky{background-image:linear-gradient(var(--wood-panel),var(--wood-panel)),${W};background-size:auto,736px auto;` +
    `box-shadow:inset 0 -1px 0 var(--wood-hi),0 6px 14px -10px var(--wood-drop);}`,
  // Menu sidebar aktif → tombol kayu "tertekan".
  `html .bg-sidebar a.bg-sidebar-accent{box-shadow:inset 0 2px 3px var(--wood-lo),inset 0 -1px 0 var(--wood-hi);}`,
  // Dialog / popover / dropdown → veneer kayu padat.
  `html [data-slot="dialog-content"],html [data-slot="popover-content"],html [data-slot="dropdown-menu-content"],html [data-slot="select-content"],html .swal2-popup{` +
    `background-image:linear-gradient(var(--popover),var(--popover)),${W};background-size:auto,736px auto;` +
    `box-shadow:inset 0 1px 0 var(--wood-hi),0 18px 40px -16px var(--wood-drop);}`,
  // Tombol utama → walnut timbul; hover sedikit terang, aktif = tertekan 1px.
  `html [data-slot="button"][data-variant="default"]{` +
    `background-image:linear-gradient(180deg,oklch(1 0 0 / 22%),transparent 45%,oklch(0 0 0 / 14%)),linear-gradient(color-mix(in oklch,var(--primary) 78%,transparent),color-mix(in oklch,var(--primary) 78%,transparent)),${W};` +
    `background-size:auto,auto,368px auto;` +
    `box-shadow:inset 0 1px 0 oklch(1 0 0 / 35%),inset 0 -2px 0 oklch(0 0 0 / 22%),0 2px 4px -1px var(--wood-drop);` +
    `transition:transform .08s,box-shadow .08s,filter .15s;}`,
  `html [data-slot="button"][data-variant="default"]:hover:not(:disabled){filter:brightness(1.08);}`,
  `html [data-slot="button"][data-variant="default"]:active:not(:disabled){transform:translateY(1px);box-shadow:inset 0 2px 4px oklch(0 0 0 / 30%);}`,
  // Tombol outline → papan kecil timbul.
  `html [data-slot="button"][data-variant="outline"]{box-shadow:inset 0 1px 0 var(--wood-hi),0 1px 2px var(--wood-lo);}`,
  `html [data-slot="button"][data-variant="outline"]:active:not(:disabled){transform:translateY(1px);box-shadow:inset 0 2px 3px var(--wood-lo);}`,
  // Aksesibilitas: "kurangi transparansi" → tetap kayu namun lapisan penutup lebih padat.
  `@media (prefers-reduced-transparency: reduce){html:root{--wood-veneer:oklch(0.975 0.018 82 / 96%)}html.dark{--wood-veneer:oklch(0.24 0.035 52 / 97%)}}`,
  `@media (prefers-reduced-motion: reduce){html [data-slot="button"]{transition:none}}`,
].join("");

/* ==========================================================================
   TEMA SPACE (preset "space")
   Konsep: latar = foto nebula (cover, fixed) + 2 lapis bintang CSS berkelip pelan (body::after),
   card/panel = kaca kokpit gelap (blur) dengan garis cahaya di tepi atas & glow ungu-cyan,
   sidebar = panel kokpit, menu aktif menyala, tombol utama = gradasi cyan→ungu bercahaya.
   Mode: SELALU GELAP (preset forceDark → next-themes forcedTheme="dark", tombol terang/gelap disembunyikan).
   Aksesibilitas: kelip dimatikan untuk "kurangi gerakan"; bintang disembunyikan untuk "kurangi transparansi".
   KEAMANAN: semua string KONSTANTA (tanpa input user) — aman di-inject ke <style>.
   ========================================================================== */
const SPACE_DARK = {
    "--background": "oklch(0.12 0.03 285)",
    "--foreground": "oklch(0.96 0.01 270)",
    "--card": "oklch(0.17 0.04 285 / 62%)",
    "--card-foreground": "oklch(0.96 0.01 270)",
    "--popover": "oklch(0.17 0.04 285 / 92%)",
    "--popover-foreground": "oklch(0.96 0.01 270)",
    "--secondary": "oklch(1 0 0 / 8%)",
    "--muted": "oklch(1 0 0 / 7%)",
    "--muted-foreground": "oklch(0.77 0.03 280)",
    "--accent": "oklch(0.75 0.12 270 / 14%)",
    "--border": "oklch(0.8 0.1 265 / 15%)",
    "--input": "oklch(0.8 0.1 265 / 22%)",
    "--primary": "oklch(0.74 0.15 285)",
    "--primary-foreground": "oklch(0.15 0.03 285)",
    "--ring": "oklch(0.7 0.14 240)",
    "--chart-1": "oklch(0.74 0.15 285)",
    "--sidebar": "oklch(0.1 0.03 285 / 66%)",
    "--sidebar-foreground": "oklch(0.96 0.01 270)",
    "--sidebar-primary": "oklch(0.74 0.15 285)",
    "--sidebar-primary-foreground": "oklch(0.15 0.03 285)",
    "--sidebar-accent": "oklch(0.7 0.15 265 / 16%)",
    "--sidebar-border": "oklch(0.8 0.1 265 / 12%)",
    "--space-veil": "oklch(0.1 0.03 285 / 22%)",
    "--space-star": "oklch(1 0 0 / 85%)",
    "--space-edge": "oklch(0.78 0.12 260 / 20%)",
    "--space-line": "oklch(0.82 0.13 220 / 70%)",
    "--space-hi": "oklch(1 0 0 / 9%)",
    "--space-glow": "oklch(0.62 0.22 295 / 32%)",
    "--space-drop": "oklch(0 0 0 / 60%)",
} as const;
// Space SELALU gelap (lihat forcedThemeFor): token terang = token gelap, jaga-jaga bila class .dark belum terpasang.
const SPACE_TOKENS = { light: SPACE_DARK, dark: SPACE_DARK } as const;

const N = `url(${SPACE_TEXTURE_URL})`;
// Bintang: titik radial di petak berulang (dua ukuran petak berbeda → pola tidak terlihat berulang).
const STARS_A = [[23, 41], [97, 13], [151, 88], [61, 142], [181, 171], [129, 199], [11, 113]].map(([x, y]) => `radial-gradient(1px 1px at ${x}px ${y}px,var(--space-star),transparent)`).join(",");
const STARS_B = [[47, 77], [233, 31], [171, 263], [289, 211], [83, 301]].map(([x, y]) => `radial-gradient(1.5px 1.5px at ${x}px ${y}px,var(--space-star),transparent)`).join(",");
const SPACE_SURFACE_CSS = [
  // Latar nebula: tirai (terang/gelap) + vignette tepi + foto cover.
  `html body::before{background:` +
    `radial-gradient(140% 110% at 50% 45%,transparent 50%,oklch(0.05 0.02 285 / 45%)),` +
    `linear-gradient(var(--space-veil),var(--space-veil)),` +
    `${N} center / cover no-repeat,var(--background);}`,
  // Lapisan bintang berkelip (di atas nebula, di bawah konten).
  `html body::after{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;` +
    `background-image:${STARS_A},${STARS_B};background-size:${"211px 223px,".repeat(7)}${"331px 347px,".repeat(4)}331px 347px;` +
    `animation:space-twinkle 7s ease-in-out infinite alternate;}`,
  `@keyframes space-twinkle{0%{opacity:.35}50%{opacity:.9}100%{opacity:.55}}`,
  // Card & glass → kaca kokpit: garis cahaya di tepi atas, glow lembut, bayangan dalam.
  `html [data-slot="card"],html .glass{border-color:var(--space-edge);` +
    `background-image:linear-gradient(90deg,transparent 8%,var(--space-line) 50%,transparent 92%);background-size:100% 1px;background-repeat:no-repeat;` +
    `box-shadow:inset 0 1px 0 var(--space-hi),inset 0 0 24px -12px var(--space-glow),0 0 30px -12px var(--space-glow),0 20px 40px -22px var(--space-drop);}`,
  // Sidebar & header → panel kokpit dengan tepi bercahaya.
  `html .bg-sidebar{box-shadow:inset -1px 0 0 var(--space-edge),10px 0 36px -22px var(--space-glow);}`,
  `html header.sticky{box-shadow:inset 0 -1px 0 var(--space-edge),0 10px 30px -22px var(--space-glow);}`,
  // Menu aktif menyala seperti tombol instrumen.
  `html .bg-sidebar a.bg-sidebar-accent{box-shadow:inset 2px 0 0 var(--space-line),0 0 18px -6px var(--space-glow);}`,
  // Dialog / popover / dropdown / alert → glow.
  `html [data-slot="dialog-content"],html [data-slot="popover-content"],html [data-slot="dropdown-menu-content"],html [data-slot="select-content"],html .swal2-popup{` +
    `border-color:var(--space-edge);box-shadow:inset 0 1px 0 var(--space-hi),0 0 40px -12px var(--space-glow),0 24px 50px -20px var(--space-drop);}`,
  // Tombol utama → gradasi cyan→ungu bercahaya (teks putih di kedua mode).
  `html [data-slot="button"][data-variant="default"]{color:oklch(0.99 0 0);` +
    `background-image:linear-gradient(135deg,oklch(0.56 0.15 235),oklch(0.5 0.24 300));` +
    `box-shadow:inset 0 1px 0 oklch(1 0 0 / 28%),0 0 18px -4px oklch(0.6 0.22 290 / 55%);` +
    `transition:transform .08s,box-shadow .2s,filter .2s;}`,
  `html [data-slot="button"][data-variant="default"]:hover:not(:disabled){filter:brightness(1.1);box-shadow:inset 0 1px 0 oklch(1 0 0 / 30%),0 0 26px -2px oklch(0.65 0.22 290 / 70%);}`,
  `html [data-slot="button"][data-variant="default"]:active:not(:disabled){transform:translateY(1px);}`,
  `html [data-slot="button"][data-variant="outline"]{border-color:var(--space-edge);box-shadow:0 0 14px -8px var(--space-glow);}`,
  `@media (prefers-reduced-motion: reduce){html body::after{animation:none;opacity:.6}html [data-slot="button"]{transition:none}}`,
  `@media (prefers-reduced-transparency: reduce){html body::after{display:none}html:root{--card:oklch(0.17 0.04 285)}html.dark{--card:oklch(0.17 0.04 285)}}`,
].join("");

/* ==========================================================================
   TEMA NEON (preset "neon") — orisinal, suasana kota pantai tropis ala retro-80an. DUA MODE:
     • Terang "Siang tropis": langit aqua→peach, laut toska; card putih padat bertepi pink dengan
       BAYANGAN KERAS bergeser (gaya stiker/arcade retro), tombol hot-pink padat yang "ditekan" saat diklik.
     • Gelap "Malam neon": kota biru-tua; card navy padat berbingkai TABUNG NEON cyan yang berpendar,
       tombol berupa tabung neon pink (teks menyala), hover = kedip neon singkat.
   Pembeda dari Space: palet teal/pink/oranye (bukan ungu), permukaan PADAT tanpa blur, bayangan keras retro,
   judul halaman bergradasi/berpendar, strip retro 3 warna di bawah header.
   Latar = ilustrasi SVG milik aplikasi (public/textures/neon-day.svg & neon-night.svg) — bukan aset game/merek mana pun.
   Aksesibilitas: kedip & animasi dimatikan untuk "kurangi gerakan".
   KEAMANAN: semua string KONSTANTA — aman di-inject ke <style>.
   ========================================================================== */
const NEON_TOKENS = {
  light: {
    "--background": "oklch(0.92 0.06 200)",
    "--foreground": "oklch(0.25 0.07 255)",
    "--card": "oklch(0.995 0.006 200 / 94%)",
    "--card-foreground": "oklch(0.25 0.07 255)",
    "--popover": "oklch(0.995 0.006 200 / 98%)",
    "--popover-foreground": "oklch(0.25 0.07 255)",
    "--primary": "oklch(0.62 0.24 355)",
    "--primary-foreground": "oklch(0.99 0 0)",
    "--secondary": "oklch(0.6 0.12 200 / 11%)",
    "--secondary-foreground": "oklch(0.25 0.07 255)",
    "--muted": "oklch(0.6 0.12 200 / 9%)",
    "--muted-foreground": "oklch(0.42 0.07 245)",
    "--accent": "oklch(0.62 0.24 355 / 10%)",
    "--accent-foreground": "oklch(0.25 0.07 255)",
    "--border": "oklch(0.5 0.12 210 / 28%)",
    "--input": "oklch(0.5 0.12 210 / 38%)",
    "--ring": "oklch(0.66 0.13 195)",
    "--chart-1": "oklch(0.62 0.24 355)",
    "--chart-2": "oklch(0.66 0.13 195)",
    "--chart-3": "oklch(0.76 0.17 60)",
    "--chart-4": "oklch(0.6 0.22 25)",
    "--chart-5": "oklch(0.58 0.2 295)",
    "--sidebar": "oklch(0.995 0.006 200 / 86%)",
    "--sidebar-foreground": "oklch(0.25 0.07 255)",
    "--sidebar-primary": "oklch(0.62 0.24 355)",
    "--sidebar-primary-foreground": "oklch(0.99 0 0)",
    "--sidebar-accent": "oklch(0.62 0.24 355 / 12%)",
    "--sidebar-accent-foreground": "oklch(0.3 0.1 355)",
    "--sidebar-border": "oklch(0.5 0.12 210 / 22%)",
    "--glass-blur": "0px",
    "--neon-bg": "url(/textures/neon-day.svg)",
    "--neon-veil": "oklch(1 0 0 / 14%)",
    "--neon-pink": "oklch(0.62 0.24 355)",
    "--neon-cyan": "oklch(0.66 0.13 195)",
    "--neon-orange": "oklch(0.76 0.17 60)",
    "--neon-ring": "oklch(0.62 0.24 355 / 55%)",
    "--neon-offset": "oklch(0.62 0.13 200 / 70%)",
  },
  dark: {
    "--background": "oklch(0.14 0.04 235)",
    "--foreground": "oklch(0.96 0.02 200)",
    "--card": "oklch(0.17 0.045 235 / 93%)",
    "--card-foreground": "oklch(0.96 0.02 200)",
    "--popover": "oklch(0.17 0.045 235 / 98%)",
    "--popover-foreground": "oklch(0.96 0.02 200)",
    "--primary": "oklch(0.78 0.17 350)",
    "--primary-foreground": "oklch(0.15 0.04 235)",
    "--secondary": "oklch(0.85 0.14 195 / 9%)",
    "--secondary-foreground": "oklch(0.96 0.02 200)",
    "--muted": "oklch(0.85 0.14 195 / 7%)",
    "--muted-foreground": "oklch(0.78 0.05 210)",
    "--accent": "oklch(0.85 0.14 195 / 12%)",
    "--accent-foreground": "oklch(0.96 0.02 200)",
    "--border": "oklch(0.85 0.14 195 / 20%)",
    "--input": "oklch(0.85 0.14 195 / 26%)",
    "--ring": "oklch(0.86 0.15 195)",
    "--chart-1": "oklch(0.74 0.22 355)",
    "--chart-2": "oklch(0.86 0.15 195)",
    "--chart-3": "oklch(0.88 0.16 95)",
    "--chart-4": "oklch(0.7 0.22 20)",
    "--chart-5": "oklch(0.78 0.16 55)",
    "--sidebar": "oklch(0.11 0.04 235 / 92%)",
    "--sidebar-foreground": "oklch(0.96 0.02 200)",
    "--sidebar-primary": "oklch(0.78 0.17 350)",
    "--sidebar-primary-foreground": "oklch(0.15 0.04 235)",
    "--sidebar-accent": "oklch(0.85 0.14 195 / 13%)",
    "--sidebar-accent-foreground": "oklch(0.98 0.02 200)",
    "--sidebar-border": "oklch(0.85 0.14 195 / 14%)",
    "--glass-blur": "0px",
    "--neon-bg": "url(/textures/neon-night.svg)",
    "--neon-veil": "oklch(0.08 0.04 235 / 30%)",
    "--neon-pink": "oklch(0.74 0.24 355)",
    "--neon-cyan": "oklch(0.86 0.15 195)",
    "--neon-orange": "oklch(0.78 0.16 55)",
    "--neon-ring": "oklch(0.86 0.15 195 / 70%)",
    "--neon-offset": "oklch(0.86 0.15 195 / 30%)",
  },
} as const;

const L = "html:not(.dark)";
const D = "html.dark";
const SURF = (p: string) => `${p} [data-slot="card"],${p} .glass`;
const POP = (p: string) => ["dialog-content", "popover-content", "dropdown-menu-content", "select-content"].map((s) => `${p} [data-slot="${s}"]`).join(",") + `,${p} .swal2-popup`;
const BTN = (p: string, v = "default") => `${p} [data-slot="button"][data-variant="${v}"]`;
const NEON_SURFACE_CSS = [
  // Latar (kedua mode): ilustrasi sesuai mode + tirai tipis; ilustrasi menempel di bawah agar matahari & palem tampak.
  `html body::before{background:linear-gradient(180deg,var(--neon-veil),transparent 50%),linear-gradient(var(--neon-veil),var(--neon-veil)),var(--neon-bg) center bottom / cover no-repeat,var(--background);}`,
  // Permukaan padat (tanpa blur) — pembeda utama dari Space.
  `${SURF("html")}{-webkit-backdrop-filter:none;backdrop-filter:none;}`,
  // Header: strip retro 3 warna (pink → oranye → cyan) di tepi bawah.
  `html header.sticky{background-image:linear-gradient(90deg,var(--neon-pink),var(--neon-orange),var(--neon-cyan));background-size:100% 3px;background-position:bottom;background-repeat:no-repeat;}`,

  // ---------- TERANG "Siang tropis": stiker retro, bayangan keras bergeser ----------
  `${SURF(L)}{border:1.5px solid var(--neon-ring);box-shadow:5px 5px 0 0 var(--neon-offset);}`,
  `${POP(L)}{border:1.5px solid var(--neon-ring);box-shadow:6px 6px 0 0 var(--neon-offset);}`,
  `${L} .bg-sidebar{box-shadow:inset -3px 0 0 var(--neon-pink);}`,
  `${L} .bg-sidebar a.bg-sidebar-accent{box-shadow:inset 4px 0 0 var(--neon-pink);font-weight:600;}`,
  `${L} main h1{background:linear-gradient(90deg,var(--neon-pink),var(--neon-orange));-webkit-background-clip:text;background-clip:text;color:transparent;font-style:italic;letter-spacing:-.01em;}`,
  `${BTN(L)}{border:1.5px solid oklch(0.3 0.08 255);box-shadow:3px 3px 0 0 oklch(0.3 0.08 255);transition:transform .08s,box-shadow .08s;}`,
  `${BTN(L)}:hover:not(:disabled){transform:translate(-1px,-1px);box-shadow:4px 4px 0 0 oklch(0.3 0.08 255);}`,
  `${BTN(L)}:active:not(:disabled){transform:translate(2px,2px);box-shadow:1px 1px 0 0 oklch(0.3 0.08 255);}`,
  `${BTN(L, "outline")}{border-color:var(--neon-cyan);box-shadow:2px 2px 0 0 var(--neon-offset);}`,
  `${BTN(L, "outline")}:active:not(:disabled){transform:translate(2px,2px);box-shadow:none;}`,

  // ---------- GELAP "Malam neon": bingkai tabung neon berpendar ----------
  `${SURF(D)}{border-color:var(--neon-ring);box-shadow:0 0 0 1px oklch(0.86 0.15 195 / 25%),0 0 14px -2px oklch(0.86 0.15 195 / 45%),inset 0 0 18px -8px oklch(0.86 0.15 195 / 45%),0 20px 40px -24px oklch(0 0 0 / 70%);}`,
  `${POP(D)}{border-color:var(--neon-ring);box-shadow:0 0 0 1px oklch(0.86 0.15 195 / 25%),0 0 22px -4px oklch(0.86 0.15 195 / 45%),0 24px 50px -20px oklch(0 0 0 / 75%);}`,
  `${D} .bg-sidebar{box-shadow:inset -1px 0 0 var(--neon-ring),6px 0 22px -14px oklch(0.86 0.15 195 / 60%);}`,
  `${D} .bg-sidebar a.bg-sidebar-accent{box-shadow:inset 3px 0 0 var(--neon-pink);color:oklch(0.98 0.02 200);text-shadow:0 0 8px oklch(0.86 0.15 195 / 80%);}`,
  `${D} main h1{color:oklch(0.97 0.05 350);text-shadow:0 0 6px oklch(0.74 0.24 355 / 90%),0 0 18px oklch(0.74 0.24 355 / 60%),0 0 36px oklch(0.74 0.24 355 / 35%);}`,
  `${D} header.sticky{box-shadow:0 6px 18px -10px oklch(0.74 0.24 355 / 70%);}`,
  `${BTN(D)}{color:oklch(0.97 0.06 350);background-color:oklch(0.25 0.08 330);border:1.5px solid var(--neon-pink);` +
    `text-shadow:0 0 8px oklch(0.74 0.24 355 / 90%);box-shadow:0 0 12px -1px oklch(0.74 0.24 355 / 70%),inset 0 0 10px -2px oklch(0.74 0.24 355 / 70%);transition:transform .08s,box-shadow .2s,background-color .2s;}`,
  `${BTN(D)}:hover:not(:disabled){background-color:oklch(0.31 0.11 335);box-shadow:0 0 20px 0 oklch(0.74 0.24 355 / 80%),inset 0 0 14px -2px oklch(0.74 0.24 355 / 80%);animation:neon-flicker .5s steps(1,end) 1;}`,
  `${BTN(D)}:active:not(:disabled){transform:translateY(1px);}`,
  `${BTN(D, "outline")}{border-color:var(--neon-ring);box-shadow:0 0 10px -4px oklch(0.86 0.15 195 / 70%);}`,
  `@keyframes neon-flicker{0%{opacity:1}15%{opacity:.55}30%{opacity:1}45%{opacity:.7}60%,100%{opacity:1}}`,

  `@media (prefers-reduced-motion: reduce){html [data-slot="button"]{transition:none;animation:none !important}}`,
  `@media (prefers-reduced-transparency: reduce){html:root{--card:oklch(0.995 0.006 200)}html.dark{--card:oklch(0.17 0.045 235)}}`,
].join("");

/* ==========================================================================
   TEMA KORAN (preset "news") — orisinal, gaya editorial cetak (koran/majalah). DUA MODE:
     • Terang "Kertas koran": kertas krem berbintik serat + garis kolom samar, tinta hitam, aksen merah editorial.
     • Gelap "Edisi malam": kertas tinta gelap, teks krem, garis krem tipis, aksen merah terang.
   Ciri: judul halaman serif besar dengan garis ganda di bawahnya, judul card serif, card bersudut tegas
   dengan "garis rubrik" tebal di atas (tanpa bayangan/blur), label tabel & menu huruf kapital berjarak,
   tombol utama blok tinta persegi, header bergaris ganda seperti kepala halaman koran.
   Font serif = font sistem (Georgia/Times) — tanpa dependency/unduhan font baru.
   Latar = /textures/paper-grain.svg (bintik kertas orisinal). Tidak memakai nama/masthead media mana pun.
   KEAMANAN: semua string KONSTANTA — aman di-inject ke <style>.
   ========================================================================== */
const NEWS_SERIF = `Georgia,"Times New Roman",Times,"Liberation Serif",serif`;
const NEWS_TOKENS = {
  light: {
    "--radius": "0.2rem",
    "--background": "oklch(0.95 0.022 85)",
    "--foreground": "oklch(0.2 0.01 60)",
    "--card": "oklch(0.975 0.016 88 / 96%)",
    "--card-foreground": "oklch(0.2 0.01 60)",
    "--popover": "oklch(0.98 0.014 88)",
    "--popover-foreground": "oklch(0.2 0.01 60)",
    "--primary": "oklch(0.22 0.01 60)",
    "--primary-foreground": "oklch(0.97 0.016 88)",
    "--secondary": "oklch(0.3 0.02 60 / 7%)",
    "--secondary-foreground": "oklch(0.2 0.01 60)",
    "--muted": "oklch(0.3 0.02 60 / 6%)",
    "--muted-foreground": "oklch(0.43 0.015 60)",
    "--accent": "oklch(0.3 0.02 60 / 8%)",
    "--accent-foreground": "oklch(0.2 0.01 60)",
    "--border": "oklch(0.25 0.01 60 / 28%)",
    "--input": "oklch(0.25 0.01 60 / 40%)",
    "--ring": "oklch(0.5 0.19 27)",
    "--chart-1": "oklch(0.5 0.19 27)",
    "--chart-2": "oklch(0.38 0.03 250)",
    "--chart-3": "oklch(0.68 0.12 75)",
    "--chart-4": "oklch(0.55 0.2 25)",
    "--chart-5": "oklch(0.52 0.08 140)",
    "--sidebar": "oklch(0.955 0.02 86 / 92%)",
    "--sidebar-foreground": "oklch(0.2 0.01 60)",
    "--sidebar-primary": "oklch(0.5 0.19 27)",
    "--sidebar-primary-foreground": "oklch(0.98 0.01 88)",
    "--sidebar-accent": "oklch(0.3 0.02 60 / 9%)",
    "--sidebar-accent-foreground": "oklch(0.18 0.01 60)",
    "--sidebar-border": "oklch(0.25 0.01 60 / 30%)",
    "--glass-blur": "0px",
    "--news-ink": "oklch(0.2 0.01 60)",
    "--news-rule": "oklch(0.2 0.01 60 / 85%)",
    "--news-hair": "oklch(0.2 0.01 60 / 22%)",
    "--news-col": "oklch(0.2 0.01 60 / 4.5%)",
    "--news-red": "oklch(0.5 0.19 27)",
  },
  dark: {
    "--radius": "0.2rem",
    "--background": "oklch(0.17 0.006 60)",
    "--foreground": "oklch(0.92 0.02 85)",
    "--card": "oklch(0.2 0.007 60 / 96%)",
    "--card-foreground": "oklch(0.92 0.02 85)",
    "--popover": "oklch(0.21 0.007 60)",
    "--popover-foreground": "oklch(0.92 0.02 85)",
    "--primary": "oklch(0.9 0.025 85)",
    "--primary-foreground": "oklch(0.17 0.006 60)",
    "--secondary": "oklch(0.92 0.02 85 / 8%)",
    "--secondary-foreground": "oklch(0.92 0.02 85)",
    "--muted": "oklch(0.92 0.02 85 / 6%)",
    "--muted-foreground": "oklch(0.74 0.02 80)",
    "--accent": "oklch(0.92 0.02 85 / 9%)",
    "--accent-foreground": "oklch(0.92 0.02 85)",
    "--border": "oklch(0.92 0.02 85 / 20%)",
    "--input": "oklch(0.92 0.02 85 / 28%)",
    "--ring": "oklch(0.66 0.18 27)",
    "--chart-1": "oklch(0.66 0.18 27)",
    "--chart-2": "oklch(0.75 0.04 240)",
    "--chart-3": "oklch(0.8 0.12 80)",
    "--chart-4": "oklch(0.68 0.2 25)",
    "--chart-5": "oklch(0.72 0.09 140)",
    "--sidebar": "oklch(0.15 0.006 60 / 94%)",
    "--sidebar-foreground": "oklch(0.92 0.02 85)",
    "--sidebar-primary": "oklch(0.66 0.18 27)",
    "--sidebar-primary-foreground": "oklch(0.15 0.006 60)",
    "--sidebar-accent": "oklch(0.92 0.02 85 / 9%)",
    "--sidebar-accent-foreground": "oklch(0.95 0.02 85)",
    "--sidebar-border": "oklch(0.92 0.02 85 / 18%)",
    "--glass-blur": "0px",
    "--news-ink": "oklch(0.92 0.02 85)",
    "--news-rule": "oklch(0.92 0.02 85 / 70%)",
    "--news-hair": "oklch(0.92 0.02 85 / 18%)",
    "--news-col": "oklch(0.92 0.02 85 / 3.5%)",
    "--news-red": "oklch(0.66 0.18 27)",
  },
} as const;

const NEWS_SURFACE_CSS = [
  // Kertas: bintik serat + garis kolom samar tiap 240px (kesan tata letak koran) di atas warna kertas.
  `html body::before{background:` +
    `repeating-linear-gradient(90deg,transparent 0 239px,var(--news-col) 239px 240px),` +
    `url(/textures/paper-grain.svg) 0 0 / 240px 240px repeat,var(--background);opacity:1;}`,
  // Bintik lebih tipis di mode gelap (kertas tinta) — lapisan tirai warna latar di atas bintik.
  `html.dark body::before{background:` +
    `repeating-linear-gradient(90deg,transparent 0 239px,var(--news-col) 239px 240px),` +
    `linear-gradient(oklch(0.17 0.006 60 / 55%),oklch(0.17 0.006 60 / 55%)),` +
    `url(/textures/paper-grain.svg) 0 0 / 240px 240px repeat,var(--background);}`,
  // Card: sudut tegas, garis rubrik tebal di atas, tanpa bayangan/blur.
  `html [data-slot="card"],html .glass{-webkit-backdrop-filter:none;backdrop-filter:none;box-shadow:none;` +
    `border:1px solid var(--news-hair);border-top:3px solid var(--news-rule);}`,
  `html [data-slot="dialog-content"],html [data-slot="popover-content"],html [data-slot="dropdown-menu-content"],html [data-slot="select-content"],html .swal2-popup{` +
    `-webkit-backdrop-filter:none;backdrop-filter:none;border:1px solid var(--news-rule);box-shadow:6px 6px 0 -1px var(--news-hair);}`,
  // Tipografi editorial: judul halaman serif besar + garis ganda; judul card & dialog serif.
  `html main h1{font-family:${NEWS_SERIF};font-weight:700;letter-spacing:-.015em;font-size:clamp(1.6rem,1.2rem + 1.4vw,2.35rem);line-height:1.1;` +
    `padding-bottom:.35rem;border-bottom:4px double var(--news-rule);}`,
  `html [data-slot="card-title"],html [data-slot="dialog-title"],html [data-slot="sheet-title"],html .swal2-title{font-family:${NEWS_SERIF};font-weight:700;letter-spacing:-.01em;}`,
  `html [data-slot="card-title"]{font-size:1.08em;}`,
  `html [data-slot="card-description"]{font-style:italic;}`,
  // Label: kepala tabel & grup menu huruf kapital berjarak (gaya rubrik).
  `html [data-slot="table-head"]{text-transform:uppercase;letter-spacing:.08em;font-size:.7rem;color:var(--news-ink);border-bottom:2px solid var(--news-rule);}`,
  `html .bg-sidebar nav div.uppercase{letter-spacing:.16em;color:var(--news-red);border-bottom:1px solid var(--news-hair);margin:0 .5rem .35rem;padding-left:0;}`,
  // Header: garis ganda seperti kepala halaman koran; sidebar: garis kolom ganda di kanan.
  `html header.sticky{box-shadow:none;border-bottom:4px double var(--news-rule);}`,
  `html .bg-sidebar{box-shadow:inset -1px 0 0 var(--news-rule),inset -4px 0 0 transparent,inset -5px 0 0 var(--news-hair);}`,
  // Menu aktif: penanda merah tebal di kiri + teks tebal.
  `html .bg-sidebar a.bg-sidebar-accent{box-shadow:inset 3px 0 0 var(--news-red);font-weight:600;border-radius:0;}`,
  // Tombol: blok tinta persegi, label kapital berjarak; outline = bingkai tinta.
  `html [data-slot="button"]{border-radius:2px;}`,
  `html [data-slot="button"][data-variant="default"]{text-transform:uppercase;letter-spacing:.07em;font-size:.75rem;font-weight:700;box-shadow:3px 3px 0 -1px var(--news-red);transition:transform .08s,box-shadow .08s;}`,
  `html [data-slot="button"][data-variant="default"]:active:not(:disabled){transform:translate(2px,2px);box-shadow:none;}`,
  `html [data-slot="button"][data-variant="outline"]{border-color:var(--news-rule);}`,
  // Badge: label rubrik persegi.
  `html [data-slot="badge"]{border-radius:2px;letter-spacing:.03em;}`,
  `@media (prefers-reduced-motion: reduce){html [data-slot="button"]{transition:none}}`,
].join("");

/** Preset bertekstur: token tambahan (menimpa hasil themeTokens) + CSS permukaan. */
const TEXTURED = {
  wood: { tokens: WOOD_TOKENS, css: WOOD_SURFACE_CSS },
  space: { tokens: SPACE_TOKENS, css: SPACE_SURFACE_CSS },
  neon: { tokens: NEON_TOKENS, css: NEON_SURFACE_CSS },
  news: { tokens: NEWS_TOKENS, css: NEWS_SURFACE_CSS },
} as const;
