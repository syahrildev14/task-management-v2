import { describe, expect, it } from "vitest";
import { appearanceSchema, buildThemeCss, forcedThemeFor, hexToOklch, swatchCss, themeTokens, THEME_PRESETS } from "@/lib/theme-colors";

describe("Warna tema dinamis", () => {
  it("hex → OKLCH sesuai nilai referensi (#ff0000 ≈ oklch(0.628 0.258 29.2))", () => {
    const o = hexToOklch("#ff0000");
    expect(o.l).toBeCloseTo(0.628, 2);
    expect(o.c).toBeCloseTo(0.258, 2);
    expect(o.h).toBeCloseTo(29.23, 0);
    expect(hexToOklch("#ffffff").l).toBeCloseTo(1, 3);
    expect(hexToOklch("#808080").c).toBeLessThan(0.001);
  });

  it("preset indigo menghasilkan warna bawaan globals.css (tampilan lama tidak berubah)", () => {
    const t = themeTokens({ preset: "indigo", customColor: "#000000" });
    expect(t.light["--primary"]).toBe("oklch(0.511 0.262 276.966)");
    expect(t.light["--ring"]).toBe("oklch(0.671 0.183 276.966)");
    expect(t.dark["--primary"]).toBe("oklch(0.673 0.183 276.966)");
    expect(t.light["--primary-foreground"]).toBe("oklch(0.985 0 0)");
  });

  it("warna terang (Kuning) memakai teks tombol gelap agar terbaca", () => {
    expect(themeTokens({ preset: "amber", customColor: "#000000" }).light["--primary-foreground"]).toBe("oklch(0.205 0 0)");
  });

  it("warna kustom ekstrem dibatasi agar tetap terlihat (putih/hitam)", () => {
    const white = themeTokens({ preset: "custom", customColor: "#ffffff" });
    const black = themeTokens({ preset: "custom", customColor: "#000000" });
    expect(white.light["--primary"].startsWith("oklch(0.800")).toBe(true);
    expect(black.light["--primary"].startsWith("oklch(0.300")).toBe(true);
  });

  it("semua preset valid & CSS berisi blok terang dan gelap", () => {
    for (const p of THEME_PRESETS) {
      const css = buildThemeCss(appearanceSchema.parse({ preset: p.id, customColor: "#4f46e5" }));
      expect(css).toMatch(/^html:root\{.*\}html\.dark\{.*\}$/);
      expect(css).not.toContain("NaN");
    }
  });

  it("preset kayu: tekstur + permukaan 3D hanya untuk preset wood, swatch bertekstur", () => {
    const wood = buildThemeCss({ preset: "wood", customColor: "#4f46e5" });
    expect(wood).toContain("url(/textures/wood-oak.jpg)");
    expect(wood).toContain('[data-slot="card"]');
    expect(wood).toMatch(/html\.dark\{[^}]*--primary-foreground:oklch\(0\.2 /); // teks gelap di tombol oak terang (mode gelap)
    expect(buildThemeCss({ preset: "indigo", customColor: "#4f46e5" })).not.toContain("wood");
    expect(swatchCss({ preset: "wood", customColor: "#4f46e5" })).toContain("url(");
  });

  it("preset space: nebula + bintang, aksesibilitas gerak, swatch bertekstur", () => {
    const space = buildThemeCss({ preset: "space", customColor: "#4f46e5" });
    expect(space).toContain("url(/textures/space-nebula.jpg)");
    expect(space).toContain("@keyframes space-twinkle");
    expect(space).toContain("prefers-reduced-motion");
    expect(space).not.toContain("wood-oak");
    expect(buildThemeCss({ preset: "wood", customColor: "#4f46e5" })).not.toContain("space-nebula");
    expect(swatchCss({ preset: "space", customColor: "#4f46e5" })).toContain("space-nebula");
  });

  it("preset neon: 2 mode (ilustrasi siang & malam), gaya terang ≠ gelap, kedip mati untuk kurangi gerakan", () => {
    const neon = buildThemeCss({ preset: "neon", customColor: "#4f46e5" });
    expect(neon).toContain("url(/textures/neon-day.svg)");
    expect(neon).toContain("url(/textures/neon-night.svg)");
    expect(neon).toContain('html:not(.dark) [data-slot="card"]'); // bayangan keras retro (terang)
    expect(neon).toContain('html.dark [data-slot="card"]'); // tabung neon (gelap)
    expect(neon).toContain("@keyframes neon-flicker");
    expect(neon).toMatch(/prefers-reduced-motion[^}]*animation:none/);
    expect(neon).not.toContain("neon-sunset");
    expect(swatchCss({ preset: "neon", customColor: "#4f46e5" })).toContain("neon-night.svg");
  });

  it("preset koran: 2 mode, kertas bertekstur, tipografi serif & garis ganda, swatch halaman cetak", () => {
    const news = buildThemeCss({ preset: "news", customColor: "#4f46e5" });
    expect(forcedThemeFor({ preset: "news" })).toBeUndefined();
    expect(news).toContain("url(/textures/paper-grain.svg)");
    expect(news).toContain("html.dark body::before");
    expect(news).toMatch(/main h1\{font-family:Georgia/);
    expect(news).toContain("double");
    expect(news).not.toMatch(/NaN|undefined/);
    expect(swatchCss({ preset: "news", customColor: "#4f46e5" })).toContain("news-swatch.svg");
  });

  it("preset space selalu gelap: forcedTheme dark & token terang = token gelap; preset lain bebas", () => {
    expect(forcedThemeFor({ preset: "space" })).toBe("dark");
    expect(forcedThemeFor({ preset: "neon" })).toBeUndefined(); // Neon punya 2 mode
    expect(forcedThemeFor({ preset: "wood" })).toBeUndefined();
    expect(forcedThemeFor({ preset: "custom" })).toBeUndefined();
    expect(forcedThemeFor(null)).toBeUndefined();
    const css = buildThemeCss({ preset: "space", customColor: "#4f46e5" });
    const blocks = [...css.matchAll(/html:root{([^}]*)}html.dark{([^}]*)}/g)].at(-1)!;
    expect(blocks[1]).toBe(blocks[2]);
  });

  it("menolak input berbahaya / tidak dikenal (tidak bisa menyisipkan CSS)", () => {
    expect(appearanceSchema.safeParse({ preset: "custom", customColor: "red;}body{display:none" }).success).toBe(false);
    expect(appearanceSchema.safeParse({ preset: "custom", customColor: "#12345" }).success).toBe(false);
    expect(appearanceSchema.safeParse({ preset: "hacker", customColor: "#123456" }).success).toBe(false);
  });
});

describe("Cahaya latar mengikuti warna tema (--glow-*)", () => {
  const hueOf = (v: string) => Number(v.match(/oklch\([\d.]+ [\d.]+ ([\d.]+)\)/)![1]);
  it("glow = hue tema, ±40°, +70° — berubah saat tema diganti, ada di mode terang & gelap", () => {
    for (const preset of ["indigo", "emerald", "rose", "amber"] as const) {
      const t = themeTokens({ preset, customColor: "#000000" });
      const h = THEME_PRESETS.find((p) => p.id === preset)!.h;
      for (const mode of [t.light, t.dark]) {
        expect(hueOf(mode["--glow-1"])).toBeCloseTo(h, 2);
        expect(hueOf(mode["--glow-2"])).toBeCloseTo((h + 40) % 360, 2);
        expect(hueOf(mode["--glow-3"])).toBeCloseTo((h - 40 + 360) % 360, 2);
        expect(hueOf(mode["--glow-mid"])).toBeCloseTo((h + 70) % 360, 2);
      }
    }
    expect(buildThemeCss({ preset: "emerald", customColor: "#000000" })).toMatch(/html\.dark\{[^}]*--glow-1:/);
  });
  it("hue tetap 0–360 (tidak negatif) & chroma dibatasi ≤ 0.2", () => {
    const t = themeTokens({ preset: "rose", customColor: "#000000" }); // h 16 → −40 = 336
    expect(hueOf(t.light["--glow-3"])).toBeCloseTo(336.439, 2);
    const c = Number(themeTokens({ preset: "violet", customColor: "#000000" }).light["--glow-1"].split(" ")[1]);
    expect(c).toBeLessThanOrEqual(0.2);
  });
});
