/**
 * MODUL       : src/app/(app)/notifications/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Notification Center + preferensi notifikasi (in-app & push) + aktivasi push browser.
 */
import { requirePageAuth } from "@/server/auth/session";
import { listNotifications, getPreferences } from "@/server/services/notification.service";
import { PageHeader } from "@/components/common";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { serialize } from "@/server/action-utils";
import { NotificationList, PreferencesForm, PushToggle } from "./client";
import { isFirebaseAdminConfigured } from "@/server/services/push.service";

export const metadata = { title: "Notifikasi" };

export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const ctx = await requirePageAuth();
  const sp = await searchParams;
  const unreadOnly = sp.filter === "unread";
  const [list, prefs] = await Promise.all([listNotifications(ctx, { unreadOnly, take: 100 }), getPreferences(ctx)]);
  return (
    <>
      <PageHeader title="Notifikasi" description="Seluruh notifikasi Anda tersimpan di sini (push hanya pelengkap)" />
      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <NotificationList items={serialize(list.items) as never} unreadOnly={unreadOnly} />
        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader><CardTitle>Push Notification</CardTitle><CardDescription>Terima notifikasi di browser/perangkat walau tab tidak terbuka (Firebase Cloud Messaging).</CardDescription></CardHeader>
            <CardContent><PushToggle serverReady={isFirebaseAdminConfigured()} /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Preferensi</CardTitle><CardDescription>Pilih jenis notifikasi yang ingin diterima.</CardDescription></CardHeader>
            <CardContent><PreferencesForm prefs={prefs} /></CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
