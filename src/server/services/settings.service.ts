/**
 * ==========================================================
 * MODUL       : src/server/services/settings.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Pengaturan sistem per organisasi (threshold workload, automation, AI limit, dll).
 * DIPANGGIL   : workload.service, automation.service, ai/assistant.service, halaman /settings,
 *               app/(app)/layout.tsx (warna tema)
 * MEMANGGIL   : db, audit
 * DATA KELUAR : objek setting lengkap (default + override tersimpan)
 * RISIKO      : Default hilang = fitur memakai nilai undefined -> perhitungan NaN.
 * ==========================================================
 */
import { z } from "zod";
import { db, type DbOrTx } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { DEFAULT_THRESHOLDS } from "@/server/domain/workload";
import { appearanceSchema, DEFAULT_APPEARANCE, type AppearanceSettings } from "@/lib/theme-colors";

export const settingsSchema = z.object({
  workload: z.object({
    overloadUtilization: z.number().min(0.1).max(5),
    warningUtilization: z.number().min(0.1).max(5),
    deadlineClusterCount: z.number().int().min(1).max(50),
    overdueCount: z.number().int().min(1).max(100),
    imbalanceDelta: z.number().min(0.05).max(5),
    staleHours: z.number().min(1).max(500),
    horizonDays: z.number().int().min(1).max(60),
  }),
  automation: z.object({
    // Catch-up: periode yang terlewat lebih lama dari N hari tidak dibuat (dicatat SKIPPED).
    catchUpDays: z.number().int().min(0).max(90),
  }),
  notification: z.object({
    // Pengingat deadline dikirim bila deadline <= N jam ke depan.
    deadlineReminderHours: z.number().int().min(1).max(168),
  }),
  ai: z.object({
    // Batas pesan AI per user per jam (kontrol biaya & penyalahgunaan).
    messagesPerHour: z.number().int().min(1).max(1000),
    // Draft AI kedaluwarsa setelah N menit tanpa konfirmasi.
    draftTtlMinutes: z.number().int().min(5).max(1440),
    timeoutSeconds: z.number().int().min(5).max(300),
  }),
});

export type SystemSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: SystemSettings = {
  workload: { ...DEFAULT_THRESHOLDS, horizonDays: 10 },
  automation: { catchUpDays: 7 },
  notification: { deadlineReminderHours: 24 },
  ai: { messagesPerHour: 60, draftTtlMinutes: 60, timeoutSeconds: 60 },
};

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof SystemSettings)[];

export async function getSettings(orgId: string, client: DbOrTx = db): Promise<SystemSettings> {
  const rows = await client.systemSetting.findMany({ where: { organizationId: orgId, key: { in: KEYS } } });
  const out = structuredClone(DEFAULT_SETTINGS) as Record<string, unknown>;
  for (const r of rows) {
    const k = r.key as keyof SystemSettings;
    out[k] = { ...(DEFAULT_SETTINGS[k] as object), ...(r.value as object) };
  }
  const parsed = settingsSchema.safeParse(out);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export async function updateSettings(ctx: AuthContext, input: SystemSettings) {
  requirePermission(ctx, "settings.manage");
  const data = settingsSchema.parse(input);
  const before = await getSettings(ctx.orgId);
  await db.$transaction(async (tx) => {
    for (const k of KEYS) {
      await tx.systemSetting.upsert({
        where: { organizationId_key: { organizationId: ctx.orgId, key: k } },
        create: { organizationId: ctx.orgId, key: k, value: data[k], updatedById: ctx.userId },
        update: { value: data[k], updatedById: ctx.userId },
      });
    }
    await writeAudit(tx, ctx, { action: "settings.updated", entityType: "settings", entityId: ctx.orgId, oldValue: before, newValue: data });
  });
  return data;
}

// ------------------------- Tampilan (warna tema) -------------------------
// SUMBER  : system_settings key "appearance" (tabel key-value yang sama; tidak butuh migration).
// DIPAKAI : app/(app)/layout.tsx → <style> warna tema untuk SELURUH user organisasi.
// CATATAN : disimpan terpisah dari settingsSchema agar form threshold tidak menimpa pilihan warna.
const APPEARANCE_KEY = "appearance";

export async function getAppearance(orgId: string, client: DbOrTx = db): Promise<AppearanceSettings> {
  const row = await client.systemSetting.findUnique({ where: { organizationId_key: { organizationId: orgId, key: APPEARANCE_KEY } } });
  // GUARD: nilai rusak/lama di DB tidak boleh ikut ke <style> → kembali ke default.
  const parsed = appearanceSchema.safeParse({ ...DEFAULT_APPEARANCE, ...((row?.value as object) ?? {}) });
  return parsed.success ? parsed.data : DEFAULT_APPEARANCE;
}

export async function updateAppearance(ctx: AuthContext, input: AppearanceSettings) {
  requirePermission(ctx, "settings.manage");
  const data = appearanceSchema.parse(input);
  const before = await getAppearance(ctx.orgId);
  await db.$transaction(async (tx) => {
    await tx.systemSetting.upsert({
      where: { organizationId_key: { organizationId: ctx.orgId, key: APPEARANCE_KEY } },
      create: { organizationId: ctx.orgId, key: APPEARANCE_KEY, value: data, updatedById: ctx.userId },
      update: { value: data, updatedById: ctx.userId },
    });
    await writeAudit(tx, ctx, { action: "settings.appearance_updated", entityType: "settings", entityId: ctx.orgId, oldValue: before, newValue: data });
  });
  return data;
}
