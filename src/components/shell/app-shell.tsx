"use client";
/**
 * ==========================================================
 * MODUL       : src/components/shell/app-shell.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Kerangka aplikasi: sidebar (desktop) / sheet (mobile), topbar dengan breadcrumb,
 *               notifikasi, tema, menu profil, serta Floating AI Assistant.
 * TAMPILAN    : glassmorphism — root TANPA background agar gradasi body::before (globals.css) terlihat;
 *               sidebar & header semi-transparan + backdrop-blur. Animasi brand (Lottie) di bagian bawah sidebar.
 * DIPANGGIL   : app/(app)/layout.tsx
 * DATA MASUK  : user ringkas + daftar permission (hanya untuk menampilkan menu)
 * ==========================================================
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, useState } from "react";
import { ChevronRight, LogOut, Menu, UserCog } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ThemeToggle } from "@/components/theme-provider";
import { visibleNav, SEGMENT_LABEL, type NavGroup } from "@/components/shell/nav-config";
import { NotificationBell } from "@/components/shell/notification-bell";
import { FloatingAssistant } from "@/components/ai/floating-assistant";
import { logoutAction } from "@/actions/auth";
import { initials } from "@/lib/format";
import { PushRegistrar } from "@/components/shell/push-registrar";
import { LottieAnimation } from "@/components/lottie-animation";
import { BrandMark } from "@/components/brand-mark";
import { PwaInstallButton } from "@/components/pwa-install-button";
// import type saja: branding.service server-only, tipe dihapus saat kompilasi.
import type { BrandingView } from "@/server/services/branding.service";

export type ShellUser = { id: string; name: string; email: string; roles: string[] };

function NavList({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  // Item aktif = prefix terpanjang yang cocok (agar /workload/recommend tidak ikut menyalakan /workload).
  const active = useMemo(() => {
    const all = groups.flatMap((g) => g.items.map((i) => i.href));
    return all.filter((h) => pathname === h || pathname.startsWith(h + "/")).sort((a, b) => b.length - a.length)[0];
  }, [groups, pathname]);
  return (
    <nav className="flex flex-col gap-5 px-3 py-4">
      {groups.map((g) => (
        <div key={g.label}>
          <div className="px-2 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{g.label}</div>
          <ul className="flex flex-col gap-0.5">
            {g.items.map((i) => (
              <li key={i.href}>
                <Link
                  href={i.href}
                  onClick={onNavigate}
                  className={cn(
                    "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    active === i.href && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                  )}
                >
                  <i.icon className={cn("size-4 shrink-0", active === i.href ? "text-primary" : "text-muted-foreground")} />
                  {i.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Animasi brand di dasar sidebar. shrink-0: menu di atasnya yang menggulir, animasi tetap terlihat. */
function SidebarAnimation() {
  return (
    <div className="shrink-0 border-t border-sidebar-border p-3">
      <div className="rounded-xl bg-white/85 p-1.5 shadow-sm ring-1 ring-black/5">
        <LottieAnimation />
      </div>
    </div>
  );
}

/**
 * Logo + nama sistem — keduanya dinamis dari Pengaturan Sistem → Identitas Sistem (branding.service).
 * Logo 40 px (dulu 28 px: logo detail seperti lambang + tulisan tampak terlalu kecil). Nama panjang dibatasi 2 baris.
 */
function Brand({ branding }: { branding: BrandingView }) {
  return (
    <Link href="/my-day" className="flex items-center gap-2.5 px-4 py-3.5">
      <BrandMark logoUrl={branding.logoUrl} className="size-10 rounded-xl" />
      <span className="line-clamp-2 min-w-0 leading-tight font-semibold tracking-tight">{branding.appName}</span>
    </Link>
  );
}

function Breadcrumbs() {
  const pathname = usePathname();
  const parts = pathname.split("/").filter(Boolean);
  const crumbs = parts.map((_, i) => "/" + parts.slice(0, i + 1).join("/"));
  return (
    <div className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
      {crumbs.map((c, i) => {
        const label = SEGMENT_LABEL[c] ?? (i === crumbs.length - 1 && c.split("/").pop()!.length > 15 ? "Detail" : decodeURIComponent(c.split("/").pop()!).replace(/-/g, " "));
        const last = i === crumbs.length - 1;
        return (
          <span key={c} className="flex min-w-0 items-center gap-1">
            {i > 0 && <ChevronRight className="size-3.5 shrink-0" />}
            {last ? <span className="truncate font-medium text-foreground capitalize">{label}</span> : <Link href={c} className="truncate capitalize hover:text-foreground">{label}</Link>}
          </span>
        );
      })}
    </div>
  );
}

export function AppShell({ user, permissions, aiEnabled, branding, children }: { user: ShellUser; permissions: string[]; aiEnabled: boolean; branding: BrandingView; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const groups = useMemo(() => visibleNav(new Set(permissions)), [permissions]);
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar backdrop-blur-xl backdrop-saturate-150 lg:flex">
        <Brand branding={branding} />
        <div className="thin-scroll flex-1 overflow-y-auto">
          <NavList groups={groups} />
        </div>
        <SidebarAnimation />
      </aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="flex w-64 flex-col gap-0 bg-sidebar p-0">
          <SheetHeader className="p-0">
            <SheetTitle className="sr-only">Navigasi</SheetTitle>
            <Brand branding={branding} />
          </SheetHeader>
          <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
            <NavList groups={groups} onNavigate={() => setOpen(false)} />
          </div>
          <SidebarAnimation />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/40 px-3 backdrop-blur-xl backdrop-saturate-150 md:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Buka menu">
            <Menu className="size-5" />
          </Button>
          <Breadcrumbs />
          <div className="ml-auto flex items-center gap-1">
            <PwaInstallButton />
            <NotificationBell />
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-9 gap-2 px-1.5">
                  <Avatar className="size-7">
                    <AvatarFallback className="bg-primary/10 text-xs text-primary">{initials(user.name)}</AvatarFallback>
                  </Avatar>
                  <span className="hidden max-w-32 truncate text-sm md:inline">{user.name}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>
                  <div className="font-medium">{user.name}</div>
                  <div className="truncate text-xs font-normal text-muted-foreground">{user.email}</div>
                  <div className="mt-1 text-xs font-normal text-muted-foreground">{user.roles.join(", ")}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/profile"><UserCog className="size-4" /> Profil & Password</Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <form action={logoutAction}>
                  <DropdownMenuItem asChild>
                    <button type="submit" className="w-full text-destructive"><LogOut className="size-4" /> Keluar</button>
                  </DropdownMenuItem>
                </form>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 md:p-6">{children}</main>
      </div>
      {aiEnabled && <FloatingAssistant />}
      <PushRegistrar />
    </div>
  );
}
