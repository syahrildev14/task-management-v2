/**
 * ==========================================================
 * MODUL       : src/server/ai/drafts.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Draft mutasi dari AI + eksekusi SETELAH konfirmasi eksplisit user.
 *               Alur: tool AI -> createDraft (PENDING) -> UI tampilkan ringkasan buatan SERVER ->
 *               user klik KONFIRMASI (idempotency key) -> validasi ulang + permission ulang -> transaksi DB.
 * DIPANGGIL   : ai/tools.ts (createDraft), src/actions/ai.ts (confirm/cancel), test AI
 * MEMANGGIL   : db, task.service, schedule.service, automation.service (draft template berulang), audit
 * RISIKO      : Draft dieksekusi 2x (double click/retry) -> UNIQUE idempotencyKey + klaim status PENDING.
 *               Model mengaku "sudah disetujui" -> tidak berpengaruh; satu-satunya jalur eksekusi adalah
 *               confirmDraft() yang dipanggil dari aksi user terautentikasi.
 * ==========================================================
 */
import { z } from "zod";
import { db } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { conflict, forbidden, notFound, validation, AppError } from "@/server/errors";
import { assertCategoryInOrg, assertProjectInOrg, assertUsersInOrg, getVisibleTaskOrThrow } from "@/server/services/access";
import { addChecklistItems, createTaskInTx, setAssignees, updateTask } from "@/server/services/task.service";
import { getOrgCalculator } from "@/server/services/schedule.service";
import { getSettings } from "@/server/services/settings.service";
import { taskInputSchema, MAX_ESTIMATE_MINUTES, PRIORITIES } from "@/lib/validation/task";
import { localDateKey, localTimeToUtc } from "@/server/domain/business-hours";
import { saveTemplate, templateSchema } from "@/server/services/automation.service";
import { fmtH } from "@/server/domain/workload";

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, "Format tanggal YYYY-MM-DD atau YYYY-MM-DDTHH:mm");

export const draftTaskSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(10_000).optional().nullable(),
  projectId: z.string().optional().nullable(),
  categoryId: z.string().optional().nullable(),
  priority: z.enum(PRIORITIES).default("NORMAL"),
  estimatedMinutes: z.number().int().min(0).max(MAX_ESTIMATE_MINUTES).default(0),
  startDate: dateStr.optional().nullable(),
  dueDate: dateStr.optional().nullable(),
  assigneeIds: z.array(z.string()).max(10).default([]),
  checklist: z.array(z.string().trim().min(1).max(255)).max(50).default([]),
  tags: z.array(z.string().trim().min(1).max(50)).max(10).default([]),
  /** Indeks task lain dalam draft yang sama yang harus selesai dulu (task breakdown). */
  dependsOn: z.array(z.number().int().min(0)).max(20).default([]),
});
export type DraftTask = z.infer<typeof draftTaskSchema>;

export const createTasksPayload = z.object({ tasks: z.array(draftTaskSchema).min(1).max(30) });
export const updateTaskPayload = z.object({
  taskId: z.string().min(1),
  changes: z
    .object({
      title: z.string().trim().min(3).max(200).optional(),
      description: z.string().trim().max(10_000).optional().nullable(),
      priority: z.enum(PRIORITIES).optional(),
      estimatedMinutes: z.number().int().min(0).max(MAX_ESTIMATE_MINUTES).optional(),
      dueDate: dateStr.optional().nullable(),
    })
    .default({}),
  /** Daftar assignee BARU (lengkap). Tidak diisi = assignee tidak diubah. */
  assigneeIds: z.array(z.string()).max(10).optional(),
  addChecklist: z.array(z.string().trim().min(1).max(255)).max(50).default([]),
});

const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal YYYY-MM-DD");

/**
 * Template Automation (task berulang) versi AI. Field sama dengan templateSchema di automation.service
 * (yang tetap dipakai saat simpan → aturan bisnis tidak diduplikasi), tetapi tanpa transform/coerce agar
 * JSON Schema untuk model bersih. Nama field sengaja BUKAN kata kunci schema (lihat catatan "items" di tools.ts).
 */
export const draftTemplateSchema = z.object({
  name: z.string().trim().min(3).max(150).describe("Nama template, mis. 'Memberi makan ayam'"),
  title: z.string().trim().min(3).max(200).describe("Judul task yang dibuat tiap periode (tanggal periode ditambahkan otomatis)"),
  description: z.string().trim().max(10_000).optional().nullable(),
  projectId: z.string().optional().nullable(),
  categoryId: z.string().optional().nullable(),
  priority: z.enum(PRIORITIES).default("NORMAL"),
  estimatedMinutes: z.number().int().min(0).max(MAX_ESTIMATE_MINUTES).default(60),
  strategy: z.enum(["TIME_BASED", "COMPLETION_BASED", "CALENDAR_ANCHORED"]).default("TIME_BASED").describe("TIME_BASED = interval tetap; COMPLETION_BASED = siklus berikut setelah task sebelumnya SELESAI; CALENDAR_ANCHORED = hari/tanggal tertentu"),
  frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY", "CUSTOM_INTERVAL"]).default("DAILY").describe("CUSTOM_INTERVAL + intervalDays untuk 'setiap N hari'"),
  intervalDays: z.number().int().min(1).max(365).optional().nullable().describe("Wajib bila frequency=CUSTOM_INTERVAL, mis. 2 untuk 'setiap 2 hari'"),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional().nullable().describe("0=Minggu ... 6=Sabtu (WEEKLY/CALENDAR_ANCHORED)"),
  monthDays: z.array(z.number().int().min(1).max(31)).max(31).optional().nullable().describe("Tanggal dalam bulan; 31 = akhir bulan"),
  startDate: dayKey.describe("Tanggal mulai berlaku (YYYY-MM-DD), tidak boleh sebelum hari ini"),
  endDate: dayKey.optional().nullable(),
  dueOffsetDays: z.number().int().min(0).max(60).default(0).describe("Deadline = tanggal periode + N hari kerja"),
  maxActiveTasks: z.number().int().min(1).max(50).default(1).describe("Batas task aktif dari template ini; bila tercapai periode berikut ditunda"),
  holidayPolicy: z.enum(["NONE", "SKIP", "SHIFT_NEXT_WORKDAY"]).default("SHIFT_NEXT_WORKDAY").describe("Bila periode jatuh di hari libur/akhir pekan: NONE = tetap dibuat (mis. tugas yang harus jalan setiap hari), SKIP = dilewati, SHIFT_NEXT_WORKDAY = digeser"),
  assigneeIds: z.array(z.string()).max(10).default([]),
  checklist: z.array(z.string().trim().min(1).max(255)).max(100).default([]),
});
export const createTemplatePayload = z.object({ template: draftTemplateSchema });

export const DRAFT_SCHEMAS = { CREATE_TASKS: createTasksPayload, UPDATE_TASK: updateTaskPayload, CREATE_TEMPLATE: createTemplatePayload } as const;
export type DraftActionType = keyof typeof DRAFT_SCHEMAS;

/** Tanggal dari AI: "YYYY-MM-DD" = akhir jam kerja hari itu; "YYYY-MM-DDTHH:mm" = jam lokal organisasi. */
export async function resolveAiDate(orgId: string, s: string | null | undefined, kind: "start" | "due"): Promise<Date | null> {
  if (!s) return null;
  const calc = await getOrgCalculator(orgId);
  const [d, t] = s.split("T");
  if (t) return localTimeToUtc(d, t, calc.timezone);
  return kind === "due" ? calc.endOfWorkday(d) : localTimeToUtc(d, "08:00", calc.timezone);
}

/** Validasi referensi & permission draft. Dipanggil saat draft dibuat DAN saat konfirmasi (validasi ulang). */
async function validatePayload(ctx: AuthContext, type: DraftActionType, payload: unknown) {
  if (type === "CREATE_TEMPLATE") {
    requirePermission(ctx, "tasktemplate.manage");
    const p = createTemplatePayload.parse(payload);
    const t = p.template;
    if (t.assigneeIds.length) requirePermission(ctx, "task.assign");
    await assertProjectInOrg(ctx, t.projectId);
    await assertCategoryInOrg(ctx, t.categoryId);
    await assertUsersInOrg(ctx, t.assigneeIds);
    // Aturan bisnis template (interval wajib, hari kalender wajib, endDate >= startDate) — satu sumber: templateSchema.
    templateSchema.parse(t);
    // GUARD: tanggal mulai di masa lalu membuat mesin automation "mengejar" periode terlewat (catch-up) →
    // banyak task langsung tercipta sekaligus saat konfirmasi. Untuk draft AI, mulai paling cepat hari ini.
    const calc = await getOrgCalculator(ctx.orgId);
    const today = localDateKey(new Date(), calc.timezone);
    if (t.startDate < today) throw validation(`Tanggal mulai template (${t.startDate}) tidak boleh sebelum hari ini (${today}).`);
    return p;
  }
  if (type === "CREATE_TASKS") {
    requirePermission(ctx, "task.manage");
    const p = createTasksPayload.parse(payload);
    for (const [i, t] of p.tasks.entries()) {
      if (t.assigneeIds.length) requirePermission(ctx, "task.assign");
      await assertProjectInOrg(ctx, t.projectId);
      await assertCategoryInOrg(ctx, t.categoryId);
      await assertUsersInOrg(ctx, t.assigneeIds);
      if (t.dependsOn.some((d) => d >= p.tasks.length || d === i)) throw validation(`Dependency task #${i + 1} tidak valid.`);
    }
    return p;
  }
  const p = updateTaskPayload.parse(payload);
  requirePermission(ctx, "task.manage");
  const task = await getVisibleTaskOrThrow(ctx, p.taskId);
  if (task.status === "SELESAI") throw forbidden("Task SELESAI tidak dapat diubah.");
  if (p.assigneeIds) {
    if (!ctx.permissions.has("task.assign") && !ctx.permissions.has("task.reassign")) throw forbidden("Anda tidak memiliki izin mengubah assignee.");
    await assertUsersInOrg(ctx, p.assigneeIds);
  }
  return p;
}

const DOW_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const HOLIDAY_LABEL = { NONE: "tetap dibuat", SKIP: "periode dilewati", SHIFT_NEXT_WORKDAY: "digeser ke hari kerja berikutnya" } as const;

/** Jadwal template dalam kalimat (untuk ringkasan draft yang dibaca user sebelum KONFIRMASI). */
export function describeSchedule(t: z.infer<typeof draftTemplateSchema>): string {
  const days = (t.weekdays ?? []).map((d) => DOW_ID[d]).join(", ");
  const dates = (t.monthDays ?? []).join(", ");
  const every =
    t.frequency === "CUSTOM_INTERVAL" ? `setiap ${t.intervalDays} hari`
    : t.frequency === "WEEKLY" ? `setiap minggu${days ? ` (${days})` : ""}`
    : t.frequency === "MONTHLY" ? `setiap bulan${dates ? ` (tanggal ${dates})` : ""}`
    : "setiap hari";
  const base =
    t.strategy === "CALENDAR_ANCHORED" ? `Pada ${[days && `hari ${days}`, dates && `tanggal ${dates}`].filter(Boolean).join(" dan ")}`
    : t.strategy === "COMPLETION_BASED" ? `Siklus berikutnya dibuat setelah task sebelumnya SELESAI (jarak ${every})`
    : every.charAt(0).toUpperCase() + every.slice(1);
  return `${base}, mulai ${t.startDate}${t.endDate ? ` s/d ${t.endDate}` : " (tanpa tanggal akhir)"}`;
}

/** Ringkasan dibuat SERVER dari data tervalidasi (bukan teks model) agar user melihat perubahan yang sebenarnya. */
async function buildSummary(ctx: AuthContext, type: DraftActionType, payload: z.infer<typeof createTasksPayload> | z.infer<typeof updateTaskPayload> | z.infer<typeof createTemplatePayload>) {
  if (type === "CREATE_TEMPLATE") {
    const t = (payload as z.infer<typeof createTemplatePayload>).template;
    const [users, project, category] = await Promise.all([
      db.user.findMany({ where: { id: { in: t.assigneeIds }, organizationId: ctx.orgId }, select: { name: true } }),
      t.projectId ? db.project.findFirst({ where: { id: t.projectId, organizationId: ctx.orgId }, select: { name: true } }) : null,
      t.categoryId ? db.taskCategory.findFirst({ where: { id: t.categoryId, organizationId: ctx.orgId }, select: { name: true } }) : null,
    ]);
    return [
      `Buat template Automation (task berulang) "${t.name}":`,
      `- Judul task: ${t.title}`,
      `- Jadwal: ${describeSchedule(t)}`,
      `- Hari libur/akhir pekan: ${HOLIDAY_LABEL[t.holidayPolicy]}`,
      `- Assignee: ${users.map((u) => u.name).join(", ") || "-"} | Prioritas: ${t.priority} | Estimasi: ${fmtH(t.estimatedMinutes)} | Deadline: ${t.dueOffsetDays ? `+${t.dueOffsetDays} hari kerja` : "hari yang sama"}`,
      project || category ? `- ${[project && `Project: ${project.name}`, category && `Kategori: ${category.name}`].filter(Boolean).join(" | ")}` : null,
      `- Maks task aktif: ${t.maxActiveTasks}${t.checklist.length ? ` | Checklist: ${t.checklist.length} item` : ""}`,
      "Setelah dikonfirmasi, task dibuat otomatis oleh scheduler setiap periode.",
    ].filter(Boolean).join("\n");
  }
  const userIds = new Set<string>();
  const projectIds = new Set<string>();
  if (type === "CREATE_TASKS") for (const t of (payload as z.infer<typeof createTasksPayload>).tasks) { t.assigneeIds.forEach((u) => userIds.add(u)); if (t.projectId) projectIds.add(t.projectId); }
  else (payload as z.infer<typeof updateTaskPayload>).assigneeIds?.forEach((u) => userIds.add(u));
  const users = new Map((await db.user.findMany({ where: { id: { in: [...userIds] }, organizationId: ctx.orgId }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const projects = new Map((await db.project.findMany({ where: { id: { in: [...projectIds] }, organizationId: ctx.orgId }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  if (type === "CREATE_TASKS") {
    const tasks = (payload as z.infer<typeof createTasksPayload>).tasks;
    const lines = tasks.map((t, i) =>
      [
        `${i + 1}. ${t.title}`,
        `   Assignee: ${t.assigneeIds.map((u) => users.get(u)).join(", ") || "-"} | Prioritas: ${t.priority} | Estimasi: ${fmtH(t.estimatedMinutes)} | Deadline: ${t.dueDate ?? "-"}`,
        t.projectId ? `   Project: ${projects.get(t.projectId)}` : null,
        t.checklist.length ? `   Checklist: ${t.checklist.length} item` : null,
        t.dependsOn.length ? `   Setelah: ${t.dependsOn.map((d) => `#${d + 1}`).join(", ")}` : null,
      ].filter(Boolean).join("\n"),
    );
    return `Buat ${tasks.length} task baru:\n${lines.join("\n")}`;
  }
  const p = payload as z.infer<typeof updateTaskPayload>;
  const task = await db.task.findUniqueOrThrow({ where: { id: p.taskId }, select: { code: true, title: true } });
  const parts = Object.entries(p.changes).filter(([, v]) => v !== undefined).map(([k, v]) => `${k} → ${v ?? "(kosong)"}`);
  if (p.assigneeIds) parts.push(`assignee → ${p.assigneeIds.map((u) => users.get(u)).join(", ") || "(tanpa assignee)"}`);
  if (p.addChecklist.length) parts.push(`tambah checklist: ${p.addChecklist.join("; ")}`);
  return `Ubah ${task.code} "${task.title}":\n- ${parts.join("\n- ") || "(tidak ada perubahan)"}`;
}

export async function createDraft(ctx: AuthContext, conversationId: string, type: DraftActionType, rawPayload: unknown) {
  const payload = await validatePayload(ctx, type, rawPayload);
  const summary = await buildSummary(ctx, type, payload);
  const settings = await getSettings(ctx.orgId);
  return db.aiActionDraft.create({
    data: {
      organizationId: ctx.orgId, conversationId, userId: ctx.userId, actionType: type, payload, summary,
      expiresAt: new Date(Date.now() + settings.ai.draftTtlMinutes * 60000),
    },
  });
}

/**
 * Eksekusi draft setelah user menekan KONFIRMASI.
 * @param idempotencyKey dibuat di browser per klik konfirmasi; request ulang dengan key yang sama
 *        mengembalikan hasil yang sama tanpa eksekusi kedua.
 * @param editedPayload payload hasil "Edit Draft" (opsional) — divalidasi ulang penuh.
 */
export async function confirmDraft(ctx: AuthContext, draftId: string, idempotencyKey: string, editedPayload?: unknown) {
  requirePermission(ctx, "aiassistant.use");
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(idempotencyKey)) throw validation("Idempotency key tidak valid.");
  const draft = await db.aiActionDraft.findFirst({ where: { id: draftId, organizationId: ctx.orgId } });
  if (!draft) throw notFound("Draft tidak ditemukan.");
  // GUARD: hanya pembuat draft yang dapat mengonfirmasi (AI tidak boleh melebihi izin user yang login).
  if (draft.userId !== ctx.userId) throw forbidden("Draft ini milik pengguna lain.");
  if (draft.status === "EXECUTED") {
    if (draft.idempotencyKey === idempotencyKey) return { replay: true, result: draft.result };
    throw conflict("Draft ini sudah dieksekusi.");
  }
  if (draft.status !== "PENDING") throw conflict(`Draft berstatus ${draft.status} dan tidak dapat dieksekusi.`);
  if (draft.expiresAt < new Date()) {
    await db.aiActionDraft.updateMany({ where: { id: draftId, status: "PENDING" }, data: { status: "EXPIRED" } });
    throw conflict("Draft sudah kedaluwarsa. Minta AI membuat draft baru.");
  }

  const type = draft.actionType as DraftActionType;
  if (!(type in DRAFT_SCHEMAS)) throw validation("Tipe draft tidak dikenal.");
  const payload = await validatePayload(ctx, type, editedPayload ?? draft.payload);

  // Klaim atomik: status PENDING + idempotencyKey belum dipakai. Dua klik bersamaan -> satu menang.
  try {
    const claimed = await db.aiActionDraft.updateMany({ where: { id: draftId, status: "PENDING", idempotencyKey: null }, data: { idempotencyKey, payload: payload as object } });
    if (!claimed.count) throw conflict("Draft sedang/sudah diproses.");
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw conflict("Permintaan konfirmasi ganda terdeteksi.");
    throw e;
  }

  try {
    let result: unknown;
    if (type === "CREATE_TEMPLATE") {
      const p = payload as z.infer<typeof createTemplatePayload>;
      // Disimpan lewat service resmi Automation (permission, validasi, audit "template.created" — sama seperti form /automation).
      const templateId = await saveTemplate(ctx, null, { ...p.template, isActive: true });
      await writeAudit(db, ctx, { action: "ai.draft_executed", entityType: "ai_draft", entityId: draftId, newValue: { type, templateId, name: p.template.name } });
      result = { template: { id: templateId, name: p.template.name } };
    } else if (type === "CREATE_TASKS") {
      const p = payload as z.infer<typeof createTasksPayload>;
      const resolved = await Promise.all(p.tasks.map(async (t) => ({ ...t, start: await resolveAiDate(ctx.orgId, t.startDate, "start"), due: await resolveAiDate(ctx.orgId, t.dueDate, "due") })));
      // Seluruh task (bulk) dibuat dalam SATU transaksi: semua berhasil atau tidak sama sekali.
      result = await db.$transaction(async (tx) => {
        const created: { id: string; code: string; title: string }[] = [];
        for (const t of resolved) {
          const input = taskInputSchema.parse({ title: t.title, description: t.description, projectId: t.projectId, categoryId: t.categoryId, priority: t.priority, estimatedMinutes: t.estimatedMinutes, startDate: t.start, dueDate: t.due, assigneeIds: t.assigneeIds, checklist: t.checklist, tags: t.tags });
          const task = await createTaskInTx(tx, { ...ctx, createdById: ctx.userId }, input, { source: "AI" });
          created.push({ id: task.id, code: task.code, title: task.title });
        }
        for (const [i, t] of resolved.entries())
          for (const d of t.dependsOn) await tx.taskDependency.create({ data: { taskId: created[i].id, dependsOnTaskId: created[d].id } });
        await writeAudit(tx, ctx, { action: "ai.draft_executed", entityType: "ai_draft", entityId: draftId, newValue: { type, created } });
        return { created };
      }, { timeout: 30000 });
    } else {
      const p = payload as z.infer<typeof updateTaskPayload>;
      const changes = { ...p.changes, dueDate: p.changes.dueDate === undefined ? undefined : await resolveAiDate(ctx.orgId, p.changes.dueDate, "due") };
      // Update memakai service resmi (permission + optimistic lock + audit masing-masing).
      if (Object.values(changes).some((v) => v !== undefined)) await updateTask(ctx, p.taskId, changes);
      if (p.assigneeIds) await setAssignees(ctx, p.taskId, p.assigneeIds, "Perubahan melalui AI Assistant");
      if (p.addChecklist.length) await addChecklistItems(ctx, p.taskId, p.addChecklist);
      await writeAudit(db, ctx, { action: "ai.draft_executed", entityType: "ai_draft", entityId: draftId, taskId: p.taskId, newValue: { type, payload: p } });
      result = { updated: p.taskId };
    }
    await db.aiActionDraft.update({ where: { id: draftId }, data: { status: "EXECUTED", executedAt: new Date(), result: result as object } });
    return { replay: false, result };
  } catch (e) {
    await db.aiActionDraft.update({ where: { id: draftId }, data: { status: "FAILED", error: e instanceof AppError ? e.message : "Kesalahan internal" } });
    await writeAudit(db, ctx, { action: "ai.draft_failed", entityType: "ai_draft", entityId: draftId, newValue: { error: (e as Error).message } });
    throw e;
  }
}

export async function cancelDraft(ctx: AuthContext, draftId: string) {
  const r = await db.aiActionDraft.updateMany({ where: { id: draftId, userId: ctx.userId, organizationId: ctx.orgId, status: "PENDING" }, data: { status: "CANCELLED" } });
  if (!r.count) throw conflict("Draft tidak dapat dibatalkan (sudah diproses atau bukan milik Anda).");
  await writeAudit(db, ctx, { action: "ai.draft_cancelled", entityType: "ai_draft", entityId: draftId });
}
