/**
 * MODUL       : src/app/(app)/settings/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : System Settings — logo sistem, warna tema organisasi, threshold workload, catch-up automation, pengingat deadline, batas AI, kategori task,
 *               status integrasi (Firebase/AI/cron) tanpa menampilkan secret.
 */
import Link from "next/link";
import { Bot } from "lucide-react";
import { requirePageAnyAuth } from "@/server/auth/session";
import { getSettings, getAppearance } from "@/server/services/settings.service";
import { aiStatus } from "@/server/ai/config.service";
import { isFirebaseAdminConfigured } from "@/server/services/push.service";
import { db } from "@/server/db";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/common";
import { SettingsForm, CategoryManager } from "./client";
import { ThemeColorCard } from "./theme-color";
import { LogoCard } from "./logo-card";
import { getBranding } from "@/server/services/branding.service";

export const metadata = { title: "Pengaturan Sistem" };

function Status({ ok, label, hint }: { ok: boolean; label: string; hint: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 text-sm">
      <div><div className="font-medium">{label}</div><div className="text-xs text-muted-foreground">{hint}</div></div>
      <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${ok ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"}`}>{ok ? "Terkonfigurasi" : "Belum"}</span>
    </div>
  );
}

export default async function SettingsPage() {
  const ctx = await requirePageAnyAuth(["settings.manage", "aiassistant.manage"]);
  const [settings, appearance, branding, ai, categories] = await Promise.all([getSettings(ctx.orgId), getAppearance(ctx.orgId), getBranding(ctx.orgId), aiStatus(ctx.orgId), db.taskCategory.findMany({ where: { organizationId: ctx.orgId }, orderBy: { name: "asc" } })]);
  const fbWeb = !!(process.env.NEXT_PUBLIC_FIREBASE_API_KEY && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID && process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY);
  return (
    <>
      <PageHeader title="Pengaturan Sistem" actions={ctx.permissions.has("aiassistant.manage") && <Button variant="outline" asChild><Link href="/settings/ai"><Bot className="size-4" /> AI Provider</Link></Button>} />
      <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
        {ctx.permissions.has("settings.manage") ? <div className="flex flex-col gap-5"><LogoCard logoUrl={branding.logoUrl} appName={branding.appName} /><ThemeColorCard initial={appearance} /><SettingsForm initial={settings} /></div> : <Card><CardContent className="text-sm text-muted-foreground">Anda hanya memiliki akses pengaturan AI.</CardContent></Card>}
        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader><CardTitle>Status Integrasi</CardTitle><CardDescription>Nilai secret tidak pernah ditampilkan.</CardDescription></CardHeader>
            <CardContent className="divide-y">
              <Status ok={ai.configured} label="AI Provider" hint={ai.configured ? `${ai.provider} · ${ai.model} (${ai.source})` : "Atur di menu AI Provider atau variabel AI_*"} />
              <Status ok={isFirebaseAdminConfigured()} label="Firebase Admin (server)" hint="FIREBASE_PROJECT_ID / CLIENT_EMAIL / PRIVATE_KEY" />
              <Status ok={fbWeb} label="Firebase Web (browser)" hint="NEXT_PUBLIC_FIREBASE_* + VAPID key" />
              <Status ok={!!process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 16} label="Scheduler (cron)" hint="CRON_SECRET untuk /api/cron/*" />
              <Status ok={!!process.env.APP_ENCRYPTION_KEY} label="Enkripsi secret" hint="APP_ENCRYPTION_KEY (AES-256)" />
            </CardContent>
          </Card>
          {ctx.permissions.has("settings.manage") && (
            <Card>
              <CardHeader><CardTitle>Kategori Task</CardTitle><CardDescription>Dipakai sebagai skill member & rekomendasi assignee.</CardDescription></CardHeader>
              <CardContent><CategoryManager categories={categories.map((c) => ({ id: c.id, name: c.name, color: c.color }))} /></CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
