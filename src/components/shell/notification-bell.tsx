"use client";
/**
 * ==========================================================
 * MODUL       : src/components/shell/notification-bell.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Dropdown notifikasi di topbar dengan badge belum-dibaca (polling 30 detik).
 * DIPANGGIL   : app-shell.tsx
 * MEMANGGIL   : actions/management.ts (listNotificationsAction, markNotificationReadAction, markAll...)
 * CATATAN     : Polling 30 detik = kompromi beban server vs kesegaran data untuk tim kecil.
 * ==========================================================
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { listNotificationsAction, markAllNotificationsReadAction, markNotificationReadAction } from "@/actions/management";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type N = { id: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string };

export function NotificationBell() {
  const router = useRouter();
  const [items, setItems] = useState<N[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const r = await listNotificationsAction(false).catch(() => null);
    if (r?.ok) {
      setItems(r.data.items as unknown as N[]);
      setUnread(r.data.unread);
    }
  }, []);

  useEffect(() => {
    // Muat awal ditunda ke microtask agar tidak memicu setState sinkron di dalam effect.
    const first = setTimeout(load, 0);
    const t = setInterval(load, 30_000);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => { clearTimeout(first); clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [load]);

  async function openItem(n: N) {
    setOpen(false);
    if (!n.readAt) await markNotificationReadAction(n.id);
    if (n.link) router.push(n.link);
    load();
  }

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) load(); }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label="Notifikasi">
          <Bell className="size-4" />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-semibold">Notifikasi</span>
          <Button variant="ghost" size="xs" disabled={!unread} onClick={async () => { await markAllNotificationsReadAction(); load(); }}>
            <CheckCheck className="size-3.5" /> Tandai semua
          </Button>
        </div>
        <div className="thin-scroll max-h-96 overflow-y-auto">
          {items.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Belum ada notifikasi.</p>}
          {items.map((n) => (
            <button key={n.id} onClick={() => openItem(n)} className={cn("flex w-full gap-2 border-b px-3 py-2.5 text-left last:border-0 hover:bg-muted/60", !n.readAt && "bg-primary/5")}>
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} />
              <span className="min-w-0">
                <span className="line-clamp-1 text-sm font-medium">{n.title}</span>
                {n.body && <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span>}
                <span className="text-[11px] text-muted-foreground">{relativeTime(n.createdAt)}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="border-t p-2 text-center">
          <Link href="/notifications" onClick={() => setOpen(false)} className="text-xs font-medium text-primary hover:underline">Buka pusat notifikasi</Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
