import { describe, expect, it } from "vitest";
import { appearanceSchema, buildThemeCss, hexToOklch, themeTokens, THEME_PRESETS } from "@/lib/theme-colors";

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

  it("menolak input berbahaya / tidak dikenal (tidak bisa menyisipkan CSS)", () => {
    expect(appearanceSchema.safeParse({ preset: "custom", customColor: "red;}body{display:none" }).success).toBe(false);
    expect(appearanceSchema.safeParse({ preset: "custom", customColor: "#12345" }).success).toBe(false);
    expect(appearanceSchema.safeParse({ preset: "hacker", customColor: "#123456" }).success).toBe(false);
  });
});
