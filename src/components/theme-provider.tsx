"use client";
/**
 * MODUL       : src/components/theme-provider.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Pembungkus next-themes (light/dark/system) + tombol toggle tema.
 *               Toggle disembunyikan bila tema dipaksa organisasi (forcedTheme, mis. preset Space = selalu gelap).
 */
import * as React from "react";
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ThemeProvider(props: React.ComponentProps<typeof NextThemesProvider>) {
  return <NextThemesProvider {...props} />;
}

export function ThemeToggle() {
  const { resolvedTheme, setTheme, forcedTheme } = useTheme();
  if (forcedTheme) return null;
  return (
    <Button variant="ghost" size="icon" aria-label="Ganti tema" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
      <Sun className="size-4 dark:hidden" />
      <Moon className="hidden size-4 dark:block" />
    </Button>
  );
}
