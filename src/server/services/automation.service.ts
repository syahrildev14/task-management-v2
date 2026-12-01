/**
 * ==========================================================
 * MODUL       : src/server/services/automation.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Template task berulang + mesin automation (TIME_BASED, COMPLETION_BASED, CALENDAR_ANCHORED).
 * DIPANGGIL   : /api/cron/automation, scripts/worker.ts, src/actions/automation.ts (run manual), test automation
 * MEMANGGIL   : db, domain/recurrence, schedule.service, task.service (createTaskInTx), notification, audit
 * RISIKO      : Task ganda bila scheduler jalan 2x / retry. Dicegah berlapis:
 *               UNIQUE(templateId, periodKey) di tabel tasks + pengecekan sebelum insert + tangkap P2002.
 *               Task lama yang belum selesai TIDAK pernah dihapus otomatis.
 * ==========================================================
 */
import { z } from "zod";
import { db } from "@/server/db";
import { likeSafe } from "@/server/search";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { systemActor, writeAudit } from "@/server/audit";
import { notFound, validation } from "@/server/errors";
import { addDaysKey, dateOnlyKey, localDateKey, localTimeToUtc, type BusinessHoursCalculator } from "@/server/domain/business-hours";
import { completionPeriodKey, occurrencesBetween, type RecurrenceRule } from "@/server/domain/recurrence";
import { getOrgCalculator } from "@/server/services/schedule.service";
import { getSettings } from "@/server/services/settings.service";
import { createTaskInTx } from "@/server/services/task.service";
import { taskInputSchema, priorityEnum, MAX_ESTIMATE_MINUTES } from "@/lib/validation/task";
import { notify } from "@/server/services/notification.service";
import { usersWithPermission } from "@/server/services/access";
import type { TaskTemplate } from "@/generated/prisma/client";

export const templateSchema = z
  .object({
    name: z.string().trim().min(3).max(150),
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(10_000).optional().nullable(),
    projectId: z.string().optional().nullable().transform((v) => v || null),
    categoryId: z.string().optional().nullable().transform((v) => v || null),
    priority: priorityEnum.default("NORMAL"),
    estimatedMinutes: z.coerce.number().int().min(0).max(MAX_ESTIMATE_MINUTES).default(60),
    strategy: z.enum(["TIME_BASED", "COMPLETION_BASED", "CALENDAR_ANCHORED"]),
    frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY", "CUSTOM_INTERVAL"]).default("DAILY"),
    intervalDays: z.coerce.number().int().min(1).max(365).optional().nullable(),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional().nullable(),
    monthDays: z.array(z.number().int().min(1).max(31)).max(31).optional().nullable(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal("").transform(() => null)),
    dueOffsetDays: z.coerce.number().int().min(0).max(60).default(0),
    maxActiveTasks: z.coerce.number().int().min(1).max(50).default(1),
    holidayPolicy: z.enum(["NONE", "SKIP", "SHIFT_NEXT_WORKDAY"]).default("SHIFT_NEXT_WORKDAY"),
    isActive: z.boolean().default(true),
    assigneeIds: z.array(z.string()).max(10).default([]),
    checklist: z.array(z.string().trim().min(1).max(255)).max(100).default([]),
  })
  .refine((v) => v.strategy !== "CALENDAR_ANCHORED" || v.weekdays?.length || v.monthDays?.length, { message: "Pilih hari atau tanggal kalender", path: ["weekdays"] })
  .refine((v) => v.frequency !== "CUSTOM_INTERVAL" || v.intervalDays, { message: "Isi interval hari", path: ["intervalDays"] })
  .refine((v) => !v.endDate || v.endDate >= v.startDate, { message: "Tanggal berakhir harus setelah tanggal mulai", path: ["endDate"] });
export type TemplateInput = z.input<typeof templateSchema>;

function toRule(t: TaskTemplate): RecurrenceRule {
  return {
    strategy: t.strategy, frequency: t.frequency, intervalDays: t.intervalDays,
    weekdays: (t.weekdays as number[] | null) ?? null, monthDays: (t.monthDays as number[] | null) ?? null,
    startDate: dateOnlyKey(t.startDate), endDate: t.endDate ? dateOnlyKey(t.endDate) : null, holidayPolicy: t.holidayPolicy,
  };
}

/**
 * Filter daftar template (halaman /automation, dari URL → TIDAK dipercaya: divalidasi zod, nilai liar dibuang).
 * q = cari di nama template, judul task, deskripsi (collation MySQL case-insensitive; wildcard di-escape).
 */
const idRe = /^[a-z0-9]{10,40}$/i;
const templateFilterSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(["active", "inactive"]).optional().catch(undefined),
  strategy: z.enum(["TIME_BASED", "COMPLETION_BASED", "CALENDAR_ANCHORED"]).optional().catch(undefined),
  frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY", "CUSTOM_INTERVAL"]).optional().catch(undefined),
  priority: priorityEnum.optional().catch(undefined),
  projectId: z.string().regex(idRe).optional().catch(undefined),
  assigneeId: z.string().regex(idRe).optional().catch(undefined),
});
export type TemplateFilter = z.input<typeof templateFilterSchema>;

function templateWhere(ctx: AuthContext, rawFilter: TemplateFilter) {
  const f = templateFilterSchema.parse(rawFilter);
  return {
    organizationId: ctx.orgId,
    ...(f.q && { OR: [{ name: { contains: likeSafe(f.q) } }, { title: { contains: likeSafe(f.q) } }, { description: { contains: likeSafe(f.q) } }] }),
    ...(f.status && { isActive: f.status === "active" }),
    ...(f.strategy && { strategy: f.strategy }),
    ...(f.frequency && { frequency: f.frequency }),
    ...(f.priority && { priority: f.priority }),
    ...(f.projectId && { projectId: f.projectId }),
    ...(f.assigneeId && { assignees: { some: { userId: f.assigneeId } } }),
  };
}

const templateInclude = { project: { select: { name: true, color: true } }, checklist: { orderBy: { position: "asc" as const } }, assignees: true, _count: { select: { tasks: true } } };

/** Semua template yang cocok filter (tanpa paginasi) — dipakai test & pemanggil internal. */
export async function listTemplates(ctx: AuthContext, rawFilter: TemplateFilter = {}) {
  requirePermission(ctx, "tasktemplate.manage");
  return db.taskTemplate.findMany({ where: templateWhere(ctx, rawFilter), include: templateInclude, orderBy: { createdAt: "desc" } });
}

export const TEMPLATE_SORTS = { newest: "Terbaru", name: "Nama (A–Z)", lastRun: "Run terakhir", tasks: "Task terbanyak" } as const;
export const TEMPLATE_PAGE_SIZES = [25, 50, 100] as const;
const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).catch(1),
  pageSize: z.coerce.number().refine((n) => (TEMPLATE_PAGE_SIZES as readonly number[]).includes(n)).catch(25),
  sort: z.enum(Object.keys(TEMPLATE_SORTS) as [keyof typeof TEMPLATE_SORTS]).catch("newest"),
});

/** Halaman /automation: daftar berpaginasi + urutan + ringkasan jumlah (total org / aktif / nonaktif). */
export async function pageTemplates(ctx: AuthContext, raw: TemplateFilter & { page?: unknown; pageSize?: unknown; sort?: unknown }) {
  requirePermission(ctx, "tasktemplate.manage");
  const p = pageSchema.parse({ page: raw.page ?? undefined, pageSize: raw.pageSize ?? undefined, sort: raw.sort ?? undefined });
  const where = templateWhere(ctx, raw);
  const orderBy =
    p.sort === "name" ? [{ name: "asc" as const }] :
    p.sort === "lastRun" ? [{ lastRunAt: { sort: "desc" as const, nulls: "last" as const } }, { createdAt: "desc" as const }] :
    p.sort === "tasks" ? [{ tasks: { _count: "desc" as const } }, { createdAt: "desc" as const }] :
    [{ createdAt: "desc" as const }];
  const [total, orgTotal, orgActive] = await Promise.all([
    db.taskTemplate.count({ where }),
    db.taskTemplate.count({ where: { organizationId: ctx.orgId } }),
    db.taskTemplate.count({ where: { organizationId: ctx.orgId, isActive: true } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / p.pageSize));
  const page = Math.min(p.page, pages); // halaman di luar jangkauan (mis. setelah hapus massal) → halaman terakhir
  const items = await db.taskTemplate.findMany({ where, include: templateInclude, orderBy, skip: (page - 1) * p.pageSize, take: p.pageSize });
  return { items, total, page, pages, pageSize: p.pageSize, sort: p.sort, summary: { total: orgTotal, active: orgActive, inactive: orgTotal - orgActive } };
}

/** Target aksi massal: daftar id ATAU "semua hasil filter" (maks. BULK_MAX). */
export const BULK_MAX = 500;
const bulkTargetSchema = z.union([
  z.object({ ids: z.array(z.string().regex(idRe)).min(1, "Pilih minimal satu template.").max(BULK_MAX) }),
  z.object({ filter: z.record(z.string(), z.unknown()) }),
]);
export type BulkTarget = z.input<typeof bulkTargetSchema>;

async function resolveBulkIds(ctx: AuthContext, raw: BulkTarget) {
  const t = bulkTargetSchema.parse(raw);
  const where = "ids" in t ? { organizationId: ctx.orgId, id: { in: [...new Set(t.ids)] } } : templateWhere(ctx, t.filter as TemplateFilter);
  const rows = await db.taskTemplate.findMany({ where, select: { id: true, isActive: true }, take: BULK_MAX + 1 });
  if (rows.length > BULK_MAX) throw validation(`Maksimal ${BULK_MAX} template per aksi massal. Persempit filter terlebih dahulu.`);
  return rows;
}

/**
 * Aktifkan / nonaktifkan template (satuan dari switch baris, atau massal).
 * Hanya template milik organisasi; hanya yang statusnya BERUBAH yang diaudit.
 */
export async function setTemplatesActive(ctx: AuthContext, target: BulkTarget, active: boolean) {
  requirePermission(ctx, "tasktemplate.manage");
  const rows = await resolveBulkIds(ctx, target);
  const changed = rows.filter((r) => r.isActive !== active).map((r) => r.id);
  if (changed.length) {
    await db.$transaction(async (tx) => {
      await tx.taskTemplate.updateMany({ where: { organizationId: ctx.orgId, id: { in: changed } }, data: { isActive: active } });
      for (const id of changed) await writeAudit(tx, ctx, { action: active ? "template.activated" : "template.deactivated", entityType: "task_template", entityId: id });
    });
  }
  return { matched: rows.length, changed: changed.length };
}

/** Hapus massal — aturan sama dengan deleteTemplate (yang sudah menghasilkan task hanya dinonaktifkan). */
export async function deleteTemplates(ctx: AuthContext, target: BulkTarget) {
  requirePermission(ctx, "tasktemplate.manage");
  const rows = await resolveBulkIds(ctx, target);
  let deleted = 0, deactivated = 0;
  for (const r of rows) {
    const res = await deleteTemplate(ctx, r.id);
    if (res === "deactivated") deactivated++; else deleted++;
  }
  return { deleted, deactivated };
}

export async function saveTemplate(ctx: AuthContext, id: string | null, raw: TemplateInput) {
  requirePermission(ctx, "tasktemplate.manage");
  const input = templateSchema.parse(raw);
  if (input.projectId && !(await db.project.findFirst({ where: { id: input.projectId, organizationId: ctx.orgId } }))) throw notFound("Project tidak ditemukan.");
  if (input.assigneeIds.length) {
    const n = await db.user.count({ where: { id: { in: input.assigneeIds }, organizationId: ctx.orgId, isActive: true } });
    if (n !== new Set(input.assigneeIds).size) throw notFound("Assignee tidak ditemukan.");
  }
  const data = {
    name: input.name, title: input.title, description: input.description ?? null, projectId: input.projectId, categoryId: input.categoryId,
    priority: input.priority, estimatedMinutes: input.estimatedMinutes, strategy: input.strategy, frequency: input.frequency,
    intervalDays: input.intervalDays ?? null, weekdays: input.weekdays ?? undefined, monthDays: input.monthDays ?? undefined,
    startDate: new Date(input.startDate + "T00:00:00Z"), endDate: input.endDate ? new Date(input.endDate + "T00:00:00Z") : null,
    dueOffsetDays: input.dueOffsetDays, maxActiveTasks: input.maxActiveTasks, holidayPolicy: input.holidayPolicy, isActive: input.isActive,
  };
  return db.$transaction(async (tx) => {
    let templateId = id;
    if (id) {
      const t = await tx.taskTemplate.findFirst({ where: { id, organizationId: ctx.orgId } });
      if (!t) throw notFound();
      await tx.taskTemplate.update({ where: { id }, data });
      await tx.taskTemplateChecklist.deleteMany({ where: { templateId: id } });
      await tx.taskTemplateAssignee.deleteMany({ where: { templateId: id } });
    } else {
      templateId = (await tx.taskTemplate.create({ data: { ...data, organizationId: ctx.orgId, createdById: ctx.userId } })).id;
    }
    if (input.checklist.length) await tx.taskTemplateChecklist.createMany({ data: input.checklist.map((title, position) => ({ templateId: templateId!, title, position })) });
    if (input.assigneeIds.length) await tx.taskTemplateAssignee.createMany({ data: [...new Set(input.assigneeIds)].map((userId) => ({ templateId: templateId!, userId })) });
    await writeAudit(tx, ctx, { action: id ? "template.updated" : "template.created", entityType: "task_template", entityId: templateId!, newValue: input });
    return templateId!;
  });
}

export async function deleteTemplate(ctx: AuthContext, id: string) {
  requirePermission(ctx, "tasktemplate.manage");
  const t = await db.taskTemplate.findFirst({ where: { id, organizationId: ctx.orgId }, include: { _count: { select: { tasks: true } } } });
  if (!t) throw notFound();
  // Template yang sudah menghasilkan task hanya dinonaktifkan (task tetap menunjuk template untuk dedupe & riwayat).
  if (t._count.tasks > 0) {
    await db.$transaction(async (tx) => {
      await tx.taskTemplate.update({ where: { id }, data: { isActive: false } });
      await writeAudit(tx, ctx, { action: "template.deactivated", entityType: "task_template", entityId: id });
    });
    return "deactivated" as const;
  }
  await db.$transaction(async (tx) => {
    await tx.taskTemplate.delete({ where: { id } });
    await writeAudit(tx, ctx, { action: "template.deleted", entityType: "task_template", entityId: id, oldValue: { name: t.name } });
  });
  return "deleted" as const;
}

export async function listRunLogs(ctx: AuthContext, opts: { templateId?: string; take?: number } = {}) {
  requirePermission(ctx, "automation.manage");
  return db.automationRunLog.findMany({
    where: { organizationId: ctx.orgId, ...(opts.templateId ? { templateId: opts.templateId } : {}) },
    include: { template: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: Math.min(opts.take ?? 200, 500),
  });
}

// ----------------------------------------------------------------------------------
// Mesin automation
// ----------------------------------------------------------------------------------

type RunStats = { created: number; skipped: number; deferred: number; failed: number };

/** Log sekali per (template, periodKey, status) agar run berulang tidak membanjiri log. */
async function logOnce(orgId: string, templateId: string, periodKey: string, status: "SKIPPED" | "DEFERRED" | "FAILED", message: string) {
  const exists = await db.automationRunLog.findFirst({ where: { templateId, periodKey, status } });
  if (exists) return false;
  await db.automationRunLog.create({ data: { organizationId: orgId, templateId, periodKey, status, message } });
  return true;
}

function dueFor(calc: BusinessHoursCalculator, scheduledDate: string, offset: number) {
  let k = scheduledDate;
  // Offset dihitung dalam HARI KERJA agar deadline tidak jatuh di akhir pekan/libur.
  for (let i = 0; i < offset; i++) k = calc.nextWorkdayOnOrAfter(addDaysKey(k, 1));
  return calc.endOfWorkday(calc.nextWorkdayOnOrAfter(k));
}

async function createFromTemplate(t: TaskTemplate & { checklist: { title: string }[]; assignees: { userId: string }[] }, periodKey: string, scheduledDate: string, calc: BusinessHoursCalculator, stats: RunStats) {
  const activeAssignees = (await db.user.findMany({ where: { id: { in: t.assignees.map((a) => a.userId) }, organizationId: t.organizationId, isActive: true, deletedAt: null }, select: { id: true } })).map((u) => u.id);
  const input = taskInputSchema.parse({
    title: `${t.title} — ${scheduledDate}`.slice(0, 200), description: t.description, projectId: t.projectId, categoryId: t.categoryId,
    priority: t.priority, estimatedMinutes: t.estimatedMinutes, startDate: localTimeToUtc(scheduledDate, "00:00", calc.timezone),
    dueDate: dueFor(calc, scheduledDate, t.dueOffsetDays), assigneeIds: activeAssignees, checklist: t.checklist.map((c) => c.title),
  });
  try {
    const task = await db.$transaction(async (tx) => {
      // Cek ulang di dalam transaksi (guard tambahan selain UNIQUE constraint).
      const dup = await tx.task.findFirst({ where: { templateId: t.id, periodKey }, select: { id: true } });
      if (dup) return null;
      const created = await createTaskInTx(tx, { ...systemActor(t.organizationId), createdById: t.createdById }, input, { source: "AUTOMATION", templateId: t.id, periodKey });
      await tx.automationRunLog.create({ data: { organizationId: t.organizationId, templateId: t.id, periodKey, status: "CREATED", taskId: created.id, message: `Task ${created.code} dibuat untuk ${scheduledDate}` } });
      return created;
    });
    if (task) stats.created++;
    else stats.skipped++;
  } catch (e) {
    // P2002 = scheduler lain sudah membuat task periode ini (race) -> bukan kegagalan.
    if ((e as { code?: string }).code === "P2002") { stats.skipped++; return; }
    stats.failed++;
    const first = await logOnce(t.organizationId, t.id, periodKey, "FAILED", String((e as Error).message).slice(0, 2000));
    if (first) await notifyAdmins(t.organizationId, t.id, `Automation "${t.name}" gagal untuk periode ${periodKey}`, String((e as Error).message).slice(0, 200), `automation-failed:${t.id}:${periodKey}`);
  }
}

async function notifyAdmins(orgId: string, templateId: string, title: string, body: string, dedupeKey: string) {
  await db.$transaction(async (tx) => {
    await notify(tx, { orgId, recipientIds: await usersWithPermission(orgId, "automation.manage", tx), type: "AUTOMATION_FAILURE", title, body, link: "/automation/logs", entityType: "task_template", entityId: templateId, dedupeKey });
  });
}

async function openTaskCount(templateId: string) {
  return db.task.count({ where: { templateId, deletedAt: null, status: { not: "SELESAI" } } });
}

function nextCompletionDate(t: TaskTemplate, lastDoneKey: string) {
  switch (t.frequency) {
    case "DAILY": return addDaysKey(lastDoneKey, 1);
    case "WEEKLY": return addDaysKey(lastDoneKey, 7);
    case "MONTHLY": {
      const [y, m, d] = lastDoneKey.split("-").map(Number);
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      return dateOnlyKey(new Date(Date.UTC(y, m, Math.min(d, last))));
    }
    case "CUSTOM_INTERVAL": return addDaysKey(lastDoneKey, t.intervalDays ?? 1);
  }
}

/**
 * Jalankan satu template. Aman dijalankan berulang (idempotent).
 * @param now waktu acuan (dapat diinjeksi oleh test)
 */
export async function runTemplate(templateId: string, now = new Date()): Promise<RunStats> {
  const stats: RunStats = { created: 0, skipped: 0, deferred: 0, failed: 0 };
  const t = await db.taskTemplate.findUnique({ where: { id: templateId }, include: { checklist: { orderBy: { position: "asc" } }, assignees: true } });
  if (!t || !t.isActive) return stats;
  const calc = await getOrgCalculator(t.organizationId);
  const settings = await getSettings(t.organizationId);
  const today = localDateKey(now, calc.timezone);
  const rule = toRule(t);
  if (today < rule.startDate) return stats;

  if (t.strategy === "COMPLETION_BASED") {
    const tasks = await db.task.findMany({ where: { templateId: t.id }, orderBy: { createdAt: "desc" }, select: { status: true, approvedAt: true, periodKey: true, deletedAt: true } });
    const seq = tasks.length + 1;
    const periodKey = completionPeriodKey(seq);
    const last = tasks.find((x) => !x.deletedAt) ?? tasks[0];
    if (rule.endDate && today > rule.endDate) return stats;
    if (!last) {
      await createFromTemplate(t, periodKey, calc.nextWorkdayOnOrAfter(today), calc, stats);
    } else if (last.status !== "SELESAI" && !last.deletedAt) {
      // Task sebelumnya belum selesai -> tunda; beri tahu admin sekali per siklus.
      stats.deferred++;
      const first = await logOnce(t.organizationId, t.id, periodKey, "DEFERRED", "Task periode sebelumnya belum selesai; pembuatan berikutnya ditunda.");
      if (first) await notifyAdmins(t.organizationId, t.id, `Automation "${t.name}" ditunda`, "Task periode sebelumnya belum selesai.", `automation-deferred:${t.id}:${periodKey}`);
    } else {
      const doneKey = last.approvedAt ? localDateKey(last.approvedAt, calc.timezone) : today;
      const nextKey = nextCompletionDate(t, doneKey);
      if (today >= nextKey) await createFromTemplate(t, periodKey, calc.nextWorkdayOnOrAfter(today), calc, stats);
    }
  } else {
    // Catch-up aman: hanya periode dalam N hari terakhir (settings.automation.catchUpDays) yang dibuat.
    const windowStart = [rule.startDate, addDaysKey(today, -settings.automation.catchUpDays)].sort().at(-1)!;
    if (t.lastRunAt) {
      const lastKey = localDateKey(t.lastRunAt, calc.timezone);
      if (lastKey < addDaysKey(windowStart, -1)) {
        stats.skipped++;
        await logOnce(t.organizationId, t.id, `GAP-${lastKey}`, "SKIPPED", `Periode ${addDaysKey(lastKey, 1)} s/d ${addDaysKey(windowStart, -1)} di luar jendela catch-up (${settings.automation.catchUpDays} hari) dan tidak dibuat.`);
      }
    }
    const occ = occurrencesBetween(rule, windowStart, today, calc).filter((o) => o.scheduledDate <= today);
    const existing = new Set((await db.task.findMany({ where: { templateId: t.id, periodKey: { in: occ.map((o) => o.periodKey) } }, select: { periodKey: true } })).map((x) => x.periodKey));
    for (const o of occ) {
      if (existing.has(o.periodKey)) continue;
      if ((await openTaskCount(t.id)) >= t.maxActiveTasks) {
        stats.deferred++;
        const first = await logOnce(t.organizationId, t.id, o.periodKey, "DEFERRED", `Batas task aktif (${t.maxActiveTasks}) tercapai; periode ${o.periodKey} ditunda.`);
        if (first) await notifyAdmins(t.organizationId, t.id, `Automation "${t.name}" mencapai batas task aktif`, `Periode ${o.periodKey} ditunda.`, `automation-limit:${t.id}:${o.periodKey}`);
        continue;
      }
      await createFromTemplate(t, o.periodKey, o.scheduledDate, calc, stats);
    }
  }
  await db.taskTemplate.update({ where: { id: t.id }, data: { lastRunAt: now } });
  return stats;
}

/** Jalankan semua template aktif (seluruh organisasi). Dipanggil cron/worker. */
export async function runAllAutomation(now = new Date()) {
  const templates = await db.taskTemplate.findMany({ where: { isActive: true }, select: { id: true } });
  const total: RunStats = { created: 0, skipped: 0, deferred: 0, failed: 0 };
  for (const { id } of templates) {
    try {
      const s = await runTemplate(id, now);
      for (const k of Object.keys(total) as (keyof RunStats)[]) total[k] += s[k];
    } catch (e) {
      total.failed++;
      console.error("[automation] template", id, e);
    }
  }
  return { templates: templates.length, ...total };
}

/** Jalankan manual dari UI (admin). */
export async function runTemplateManually(ctx: AuthContext, templateId: string) {
  requirePermission(ctx, "automation.manage");
  const t = await db.taskTemplate.findFirst({ where: { id: templateId, organizationId: ctx.orgId } });
  if (!t) throw notFound();
  if (!t.isActive) throw validation("Template tidak aktif.");
  const stats = await runTemplate(templateId);
  await writeAudit(db, ctx, { action: "automation.manual_run", entityType: "task_template", entityId: templateId, newValue: stats });
  return stats;
}

/** Hook setelah task di-approve: strategi COMPLETION_BASED dapat langsung membuat siklus berikutnya. */
export async function onTaskCompleted(templateId: string | null) {
  if (!templateId) return;
  const t = await db.taskTemplate.findUnique({ where: { id: templateId }, select: { strategy: true, isActive: true } });
  if (t?.isActive && t.strategy === "COMPLETION_BASED") await runTemplate(templateId).catch((e) => console.error("[automation] completion hook", e));
}
