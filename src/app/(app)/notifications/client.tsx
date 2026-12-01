"use client";
/** MODUL : src/app/(app)/notifications/client.tsx — daftar notifikasi, preferensi, toggle push (UI). */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BellRing, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/common";
import { markAllNotificationsReadAction, markNotificationReadAction, updateNotificationPrefsAction } from "@/actions/management";
import { runWithFeedback, alertInfo } from "@/lib/swal";
import { enablePush, isFirebaseWebConfigured } from "@/lib/firebase-client";
import { formatDateTime, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type N = { id: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string; type: string };

export function NotificationList({ items, unreadOnly }: { items: N[]; unreadOnly: boolean }) {
  const router = useRouter();
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex gap-1">
            <Button size="sm" variant={!unreadOnly ? "secondary" : "ghost"} asChild><Link href="/notifications">Semua</Link></Button>
            <Button size="sm" variant={unreadOnly ? "secondary" : "ghost"} asChild><Link href="/notifications?filter=unread">Belum dibaca</Link></Button>
          </div>
          <Button size="sm" variant="outline" onClick={() => runWithFeedback(() => markAllNotificationsReadAction())}><CheckCheck className="size-3.5" /> Tandai semua dibaca</Button>
        </div>
        {items.length === 0 && <EmptyState title="Tidak ada notifikasi" />}
        <div className="divide-y">
          {items.map((n) => (
            <div key={n.id} className={cn("flex gap-3 py-3", !n.readAt && "bg-primary/5 -mx-2 rounded px-2")}>
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-muted" : "bg-primary")} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{n.title}</div>
                {n.body && <p className="text-xs text-muted-foreground">{n.body}</p>}
                <div className="mt-0.5 text-[11px] text-muted-foreground" title={formatDateTime(n.createdAt)}>{relativeTime(n.createdAt)}</div>
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                {n.link && <Button size="xs" variant="outline" onClick={async () => { if (!n.readAt) await markNotificationReadAction(n.id); router.push(n.link!); }}>Buka</Button>}
                {!n.readAt && <Button size="xs" variant="ghost" onClick={() => runWithFeedback(() => markNotificationReadAction(n.id))}>Dibaca</Button>}
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export function PreferencesForm({ prefs }: { prefs: { type: string; label: string; inApp: boolean; push: boolean }[] }) {
  const [state, setState] = useState(prefs);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-[1fr_56px_56px] text-[11px] font-medium text-muted-foreground"><span /> <span className="text-center">In-app</span><span className="text-center">Push</span></div>
      {state.map((p, i) => (
        <div key={p.type} className="grid grid-cols-[1fr_56px_56px] items-center py-1 text-sm">
          <span>{p.label}</span>
          <span className="flex justify-center"><Switch checked={p.inApp} onCheckedChange={(c) => setState((s) => s.map((x, j) => (j === i ? { ...x, inApp: c } : x)))} /></span>
          <span className="flex justify-center"><Switch checked={p.push} onCheckedChange={(c) => setState((s) => s.map((x, j) => (j === i ? { ...x, push: c } : x)))} /></span>
        </div>
      ))}
      <Button className="mt-3" disabled={busy} onClick={async () => { setBusy(true); await runWithFeedback(() => updateNotificationPrefsAction(state.map(({ type, inApp, push }) => ({ type, inApp, push })))); setBusy(false); }}>Simpan Preferensi</Button>
    </div>
  );
}

export function PushToggle({ serverReady }: { serverReady: boolean }) {
  const [status, setStatus] = useState<string | null>(null);
  if (!isFirebaseWebConfigured() || !serverReady) {
    return <p className="text-xs text-muted-foreground">Push notification belum dikonfigurasi administrator (variabel FIREBASE_* dan NEXT_PUBLIC_FIREBASE_*). Notifikasi tetap tersedia di aplikasi.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <Button
        onClick={async () => {
          const r = await enablePush({ requestPermission: true }).catch(() => "error");
          setStatus(r);
          if (r === "enabled") alertInfo("Push aktif", "Perangkat ini akan menerima push notification.", "success");
          else if (r === "denied") alertInfo("Izin ditolak", "Aktifkan izin notifikasi untuk situs ini di pengaturan browser.", "warning");
          else if (r === "unsupported" && /iPhone|iPad|iPod/.test(navigator.userAgent))
            alertInfo("Pasang aplikasi dulu", "Di iPhone/iPad (iOS 16.4+): buka situs ini di Safari → tombol Bagikan → \"Tambahkan ke Layar Utama\", lalu buka aplikasi dari ikon tersebut dan tekan tombol ini lagi.", "info");
          else if (r === "unsupported") alertInfo("Tidak didukung", "Browser ini tidak mendukung push notification.", "warning");
          else alertInfo("Gagal", "Push notification gagal diaktifkan. Coba muat ulang halaman lalu ulangi.", "error");
        }}
      >
        <BellRing className="size-4" /> Aktifkan push di perangkat ini
      </Button>
      {status && <p className="text-xs text-muted-foreground">Status: {status}</p>}
    </div>
  );
}
