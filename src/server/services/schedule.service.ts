/**
 * ==========================================================
 * MODUL       : src/server/services/schedule.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Jadwal kerja (organisasi & khusus user) yang VERSIONED + hari libur,
 *               serta pembuat BusinessHoursCalculator per user.
 * DIPANGGIL   : task-transition (actual minutes), workload, automation, halaman /schedule
 * MEMANGGIL   : db, business-hours.ts, audit
 * RISIKO      : UPDATE versi lama (bukan INSERT baru) = actual_minutes task lama berubah diam-diam.
 * ==========================================================
 */
import { z } from "zod";
import { db, type DbOrTx } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { conflict, notFound, validation } from "@/server/errors";
import {
  BusinessHoursCalculator,
  dateOnlyKey,
  DEFAULT_WEEK,
  type DayRule,
  type ScheduleVersionData,
} from "@/server/domain/business-hours";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format jam HH:mm");
export const dayRuleSchema = z
  .object({ weekday: z.number().int().min(0).max(6), start: hm, end: hm, breaks: z.array(z.object({ start: hm, end: hm })).default([]) })
  .refine((d) => d.start < d.end, "Jam selesai harus setelah jam mulai")
  .refine((d) => d.breaks.every((b) => b.start < b.end && b.start >= d.start && b.end <= d.end), "Istirahat harus di dalam jam kerja");

export const scheduleVersionSchema = z.object({
  scheduleId: z.string().min(1),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timezone: z.string().min(1).default("Asia/Jakarta"),
  days: z.array(dayRuleSchema).max(7),
});

function toVersionData(v: { effectiveFrom: Date; timezone: string; days: unknown }): ScheduleVersionData {
  return { effectiveFrom: dateOnlyKey(v.effectiveFrom), timezone: v.timezone, days: (v.days as DayRule[]) ?? [] };
}

/**
 * Kalkulator jam kerja untuk banyak user sekaligus (1x query, menghindari N+1).
 * ATURAN: jadwal khusus user (work_schedules.userId) menang atas jadwal default organisasi.
 */
export async function getCalculators(orgId: string, userIds: string[], client: DbOrTx = db): Promise<Map<string, BusinessHoursCalculator>> {
  const [org, schedules, holidays] = await Promise.all([
    client.organization.findUniqueOrThrow({ where: { id: orgId }, select: { timezone: true } }),
    client.workSchedule.findMany({
      where: { organizationId: orgId, OR: [{ isDefault: true, userId: null }, { userId: { in: userIds } }] },
      include: { versions: true },
    }),
    client.holiday.findMany({ where: { organizationId: orgId }, select: { date: true } }),
  ]);
  const holidayKeys = holidays.map((h) => dateOnlyKey(h.date));
  const def = schedules.find((s) => s.isDefault && !s.userId);
  // Fallback bila organisasi belum punya jadwal: default spesifikasi (Sen–Jum 08–17).
  const defVersions = def?.versions.length ? def.versions.map(toVersionData) : [{ effectiveFrom: "2000-01-01", timezone: org.timezone, days: DEFAULT_WEEK }];
  const result = new Map<string, BusinessHoursCalculator>();
  for (const uid of userIds) {
    const own = schedules.find((s) => s.userId === uid);
    const versions = own?.versions.length ? own.versions.map(toVersionData) : defVersions;
    result.set(uid, new BusinessHoursCalculator(versions, holidayKeys, org.timezone));
  }
  return result;
}

export async function getOrgCalculator(orgId: string, client: DbOrTx = db) {
  const m = await getCalculators(orgId, ["__org__"], client);
  return m.get("__org__")!;
}

export async function getCalculator(orgId: string, userId: string, client: DbOrTx = db) {
  return (await getCalculators(orgId, [userId], client)).get(userId)!;
}

export async function listSchedules(ctx: AuthContext) {
  requirePermission(ctx, "workschedule.view");
  return db.workSchedule.findMany({
    where: { organizationId: ctx.orgId },
    include: { user: { select: { id: true, name: true } }, versions: { orderBy: { version: "desc" } } },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });
}

/** Buat jadwal khusus user (versi pertama menyalin hari dari input). */
export async function createUserSchedule(ctx: AuthContext, input: { userId: string; name: string; effectiveFrom: string; days: DayRule[] }) {
  requirePermission(ctx, "workschedule.manage");
  const user = await db.user.findFirst({ where: { id: input.userId, organizationId: ctx.orgId, deletedAt: null } });
  if (!user) throw notFound("User tidak ditemukan.");
  const exists = await db.workSchedule.findFirst({ where: { organizationId: ctx.orgId, userId: input.userId } });
  if (exists) throw conflict("User ini sudah memiliki jadwal khusus. Tambahkan versi baru pada jadwal tersebut.");
  const days = z.array(dayRuleSchema).parse(input.days);
  return db.$transaction(async (tx) => {
    const s = await tx.workSchedule.create({
      data: {
        organizationId: ctx.orgId,
        name: input.name.trim() || `Jadwal ${user.name}`,
        userId: input.userId,
        versions: { create: { version: 1, effectiveFrom: new Date(input.effectiveFrom + "T00:00:00Z"), days, createdById: ctx.userId } },
      },
    });
    await writeAudit(tx, ctx, { action: "schedule.created", entityType: "work_schedule", entityId: s.id, newValue: { userId: input.userId, days } });
    return s;
  });
}

/**
 * ATURAN versioning: perubahan jadwal = INSERT versi baru. Versi lama tidak pernah di-UPDATE,
 * sehingga perhitungan segmen sebelum effectiveFrom tetap memakai aturan lama.
 * GUARD: effectiveFrom versi baru tidak boleh sebelum versi terakhir (riwayat tidak boleh ditulis ulang).
 */
export async function addScheduleVersion(ctx: AuthContext, raw: z.input<typeof scheduleVersionSchema>) {
  requirePermission(ctx, "workschedule.manage");
  const input = scheduleVersionSchema.parse(raw);
  const schedule = await db.workSchedule.findFirst({
    where: { id: input.scheduleId, organizationId: ctx.orgId },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  if (!schedule) throw notFound("Jadwal tidak ditemukan.");
  const last = schedule.versions[0];
  if (last && input.effectiveFrom < dateOnlyKey(last.effectiveFrom))
    throw validation("Tanggal berlaku tidak boleh sebelum versi terakhir (" + dateOnlyKey(last.effectiveFrom) + ").");
  const weekdays = input.days.map((d) => d.weekday);
  if (new Set(weekdays).size !== weekdays.length) throw validation("Setiap hari hanya boleh muncul satu kali.");

  return db.$transaction(async (tx) => {
    const v = await tx.workScheduleVersion.create({
      data: {
        scheduleId: schedule.id,
        version: (last?.version ?? 0) + 1,
        effectiveFrom: new Date(input.effectiveFrom + "T00:00:00Z"),
        timezone: input.timezone,
        days: input.days,
        createdById: ctx.userId,
      },
    });
    await writeAudit(tx, ctx, {
      action: "schedule.version_added",
      entityType: "work_schedule",
      entityId: schedule.id,
      oldValue: last ? { version: last.version, days: last.days } : null,
      newValue: { version: v.version, effectiveFrom: input.effectiveFrom, days: input.days },
    });
    return v;
  });
}

export async function deleteUserSchedule(ctx: AuthContext, scheduleId: string) {
  requirePermission(ctx, "workschedule.manage");
  const s = await db.workSchedule.findFirst({ where: { id: scheduleId, organizationId: ctx.orgId } });
  if (!s) throw notFound();
  if (s.isDefault) throw validation("Jadwal default organisasi tidak dapat dihapus.");
  // CATATAN: menghapus jadwal khusus membuat user kembali memakai jadwal organisasi,
  // TERMASUK untuk perhitungan ulang segmen yang belum di-approve. Task yang sudah SELESAI tidak terpengaruh (dibekukan).
  await db.$transaction(async (tx) => {
    await tx.workSchedule.delete({ where: { id: s.id } });
    await writeAudit(tx, ctx, { action: "schedule.deleted", entityType: "work_schedule", entityId: s.id, oldValue: { userId: s.userId, name: s.name } });
  });
}

// ------------------------- Hari libur -------------------------

export const holidaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal tidak valid"),
  name: z.string().trim().min(2).max(120),
  type: z.enum(["NATIONAL", "COMPANY"]),
});

export async function listHolidays(ctx: AuthContext, year?: number) {
  requirePermission(ctx, "workschedule.view");
  const where = year
    ? { organizationId: ctx.orgId, date: { gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) } }
    : { organizationId: ctx.orgId };
  return db.holiday.findMany({ where, orderBy: { date: "asc" } });
}

export async function createHoliday(ctx: AuthContext, raw: z.input<typeof holidaySchema>) {
  requirePermission(ctx, "holiday.manage");
  const input = holidaySchema.parse(raw);
  const date = new Date(input.date + "T00:00:00Z");
  const dup = await db.holiday.findUnique({ where: { organizationId_date: { organizationId: ctx.orgId, date } } });
  if (dup) throw conflict("Tanggal tersebut sudah terdaftar sebagai hari libur.");
  return db.$transaction(async (tx) => {
    const h = await tx.holiday.create({ data: { organizationId: ctx.orgId, date, name: input.name, type: input.type } });
    await writeAudit(tx, ctx, { action: "holiday.created", entityType: "holiday", entityId: h.id, newValue: input });
    return h;
  });
}

export async function deleteHoliday(ctx: AuthContext, id: string) {
  requirePermission(ctx, "holiday.manage");
  const h = await db.holiday.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!h) throw notFound();
  await db.$transaction(async (tx) => {
    await tx.holiday.delete({ where: { id } });
    await writeAudit(tx, ctx, { action: "holiday.deleted", entityType: "holiday", entityId: id, oldValue: { date: dateOnlyKey(h.date), name: h.name } });
  });
}
