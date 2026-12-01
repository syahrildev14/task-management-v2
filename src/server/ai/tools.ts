/**
 * ==========================================================
 * MODUL       : src/server/ai/tools.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Registry tool/function yang BOLEH dipanggil AI. AI tidak punya akses SQL — hanya fungsi ini.
 *               Setiap tool: cek permission user login, validasi input Zod, scope organisasi (via service),
 *               log eksekusi (ai_tool_execution_logs), hasil terstruktur JSON.
 *               Tool mutasi HANYA membuat draft (lihat drafts.ts); eksekusi menunggu konfirmasi user.
 * DIPANGGIL   : ai/assistant.service.ts
 * MEMANGGIL   : user/project/task/workload services, drafts.ts
 * RISIKO      : Tool yang lupa cek permission = AI menjadi jalan pintas melewati RBAC.
 * ==========================================================
 */
import { z } from "zod";
import { db } from "@/server/db";
import { likeSafe } from "@/server/search";
import { hasAny, type AuthContext } from "@/server/auth/context";
import { forbidden } from "@/server/errors";
import type { PermissionKey } from "@/lib/permissions";
import type { ToolDef } from "@/server/ai/provider";
import { listTasks, getTaskDetail } from "@/server/services/task.service";
import { listProjects } from "@/server/services/project.service";
import { computeWorkloads, recommendAssignees, rebalanceSuggestions } from "@/server/services/workload.service";
import { createDraft, draftTaskSchema, draftTemplateSchema, resolveAiDate, updateTaskPayload } from "@/server/ai/drafts";
import { fmtH } from "@/server/domain/workload";

export type ToolContext = { ctx: AuthContext; conversationId: string };
type Tool<S extends z.ZodType> = {
  name: string;
  description: string;
  /** User minimal harus punya SALAH SATU permission ini. */
  anyOf: PermissionKey[];
  schema: S;
  mutating?: boolean;
  run: (tc: ToolContext, args: z.infer<S>) => Promise<unknown>;
};
const tool = <S extends z.ZodType>(t: Tool<S>) => t;

const pct = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) : 999);

// ATURAN (keputusan Boss 30 Nov 2026): AI hanya MENYARANKAN karyawan ber-role Member sebagai penerima task.
// Admin/supervisor tidak muncul di daftar kapasitas/rekomendasi AI. Mereka tetap bisa dicari (search_employees)
// dan di-assign bila user menyebut namanya secara eksplisit. SUMBER role: roles.key = "member" (lib/permissions SYSTEM_ROLES).
const ASSIGNABLE_ROLE_KEY = "member";
async function memberIds(orgId: string): Promise<string[]> {
  const rows = await db.user.findMany({ where: { organizationId: orgId, isActive: true, deletedAt: null, roles: { some: { role: { key: ASSIGNABLE_ROLE_KEY } } } }, select: { id: true } });
  return rows.map((r) => r.id);
}

export const TOOLS = [
  tool({
    name: "search_employees",
    description: "Cari karyawan aktif berdasarkan nama/jabatan/email. Mengembalikan id (WAJIB dipakai untuk assignee), nama, jabatan, kapasitas & beban hari ini. Jika hasil > 1 untuk satu nama, minta klarifikasi user.",
    anyOf: ["user.view", "task.assign", "workload.view", "task.manage"],
    schema: z.object({ query: z.string().max(100).optional().describe("Nama/jabatan/email; kosong = semua"), limit: z.number().int().min(1).max(50).optional() }),
    run: async ({ ctx }, a) => {
      const users = await db.user.findMany({
        where: { organizationId: ctx.orgId, isActive: true, deletedAt: null, ...(a.query ? { OR: [{ name: { contains: likeSafe(a.query) } }, { position: { contains: likeSafe(a.query) } }, { email: { contains: likeSafe(a.query) } }] } : {}) },
        select: { id: true, name: true, position: true, email: true, roles: { select: { role: { select: { key: true, name: true } } } }, skills: { select: { level: true, category: { select: { name: true } } } } },
        take: a.limit ?? 20,
        orderBy: { name: "asc" },
      });
      const wl = await computeWorkloads(ctx.orgId, { userIds: users.map((u) => u.id), horizonDays: 5 });
      return users.map((u) => {
        const w = wl.find((x) => x.userId === u.id);
        // isMember: dipakai AI untuk aturan "hanya sarankan Member" (lihat ASSIGNABLE_ROLE_KEY & prompt sistem).
        return { id: u.id, name: u.name, position: u.position, email: u.email, roles: u.roles.map((r) => r.role.name), isMember: u.roles.some((r) => r.role.key === ASSIGNABLE_ROLE_KEY), skills: u.skills.map((s) => `${s.category.name}:${s.level}`), todayCapacityMin: w?.todayCapacity ?? 0, todayLoadMin: w?.todayLoad ?? 0, utilization5dPct: w ? pct(w.workload.utilization) : null, activeTasks: w?.workload.activeCount ?? 0 };
      });
    },
  }),
  tool({
    name: "search_projects",
    description: "Cari project (aktif) yang dapat diakses user. Mengembalikan id, kode, nama, status, progres.",
    anyOf: ["project.view"],
    schema: z.object({ query: z.string().max(100).optional() }),
    run: async ({ ctx }, a) => (await listProjects(ctx, { q: a.query })).slice(0, 30).map((p) => ({ id: p.id, code: p.code, name: p.name, status: p.status, taskTotal: p.taskTotal, progressPct: Math.round(p.progress * 100), overdue: p.overdue })),
  }),
  tool({
    name: "search_tasks",
    description: "Cari task yang dapat diakses user (judul/kode), opsional filter status, assignee, overdue.",
    anyOf: ["task.view"],
    schema: z.object({
      query: z.string().max(100).optional(),
      status: z.array(z.enum(["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA", "REVIEW", "SELESAI"])).optional(),
      assigneeId: z.string().optional(),
      overdue: z.boolean().optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    run: async ({ ctx }, a) => {
      const r = await listTasks(ctx, { q: a.query, status: a.status, assigneeId: a.assigneeId, overdue: a.overdue, pageSize: a.limit ?? 20 });
      return { total: r.total, items: r.items.map((t) => ({ id: t.id, code: t.code, title: t.title, status: t.status, priority: t.priority, estimatedMinutes: t.estimatedMinutes, dueDate: t.dueDate, overdue: t.isOverdue, project: t.project?.name ?? null, assignees: t.assignees.map((x) => ({ id: x.user.id, name: x.user.name })) })) };
    },
  }),
  tool({
    name: "get_task_detail",
    description: "Detail satu task: deskripsi, checklist, assignee, realisasi waktu, link laporan.",
    anyOf: ["task.view"],
    schema: z.object({ taskId: z.string() }),
    run: async ({ ctx }, a) => {
      const d = await getTaskDetail(ctx, a.taskId);
      return { id: d.task.id, code: d.task.code, title: d.task.title, description: d.task.description, status: d.task.status, priority: d.task.priority, estimatedMinutes: d.task.estimatedMinutes, dueDate: d.task.dueDate, project: d.task.project?.name, assignees: d.task.assignees.filter((x) => x.isActive).map((x) => ({ id: x.userId, name: x.user.name })), checklist: d.task.checklist.map((c) => ({ title: c.title, done: c.isDone })), reportLinks: d.task.links.map((l) => ({ title: l.title, url: l.url })), actualMinutes: d.totalMinutes };
    },
  }),
  tool({
    name: "get_employee_workload",
    description: "Analisis beban kerja satu karyawan: kapasitas & beban per hari (menit), utilisasi, task terbuka, warning.",
    anyOf: ["workload.view"],
    schema: z.object({ userId: z.string(), horizonDays: z.number().int().min(1).max(30).optional() }),
    run: async ({ ctx }, a) => {
      const [w] = await computeWorkloads(ctx.orgId, { userIds: [a.userId], horizonDays: a.horizonDays ?? 10 });
      if (!w) return { error: "Karyawan tidak ditemukan atau nonaktif." };
      return { name: w.name, utilizationPct: pct(w.workload.utilization), capacityMin: w.workload.totalCapacity, loadMin: w.workload.totalLoad, backlogMin: w.workload.backlogMinutes, overdue: w.workload.overdueCount, days: w.workload.days, warnings: w.warnings.map((x) => x.message), openTasks: w.assignments.map((t) => ({ id: t.taskId, code: t.code, title: t.title, status: t.status, dueDate: t.dueDate, remainingEstimateMin: Math.max(0, Math.round(t.estimatedMinutes / t.assigneeCount - t.actualMinutesByUser)) })) };
    },
  }),
  tool({
    name: "get_available_capacity",
    description: "Daftar karyawan (role Member) dengan sisa kapasitas pada tanggal tertentu (default hari ini), diurutkan dari yang paling longgar.",
    anyOf: ["workload.view"],
    schema: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), minFreeMinutes: z.number().int().min(0).optional() }),
    run: async ({ ctx }, a) => {
      const rows = await computeWorkloads(ctx.orgId, { horizonDays: 30, userIds: await memberIds(ctx.orgId) });
      const key = a.date;
      return rows
        .map((r) => {
          const d = key ? r.workload.days.find((x) => x.date === key) : r.workload.days[0];
          return { id: r.userId, name: r.name, date: d?.date, capacityMin: d?.capacity ?? 0, loadMin: d?.load ?? 0, freeMin: Math.max(0, (d?.capacity ?? 0) - (d?.load ?? 0)) };
        })
        .filter((r) => r.freeMin >= (a.minFreeMinutes ?? 1))
        .sort((x, y) => y.freeMin - x.freeMin);
    },
  }),
  tool({
    name: "analyze_team_workload",
    description: "Analisis beban seluruh tim (role Member): siapa overload/longgar, warning, dan usulan rebalancing.",
    anyOf: ["workload.view"],
    schema: z.object({ horizonDays: z.number().int().min(1).max(30).optional() }),
    run: async ({ ctx }, a) => {
      const rows = await computeWorkloads(ctx.orgId, { horizonDays: a.horizonDays ?? 5, userIds: await memberIds(ctx.orgId) });
      const rebalance = ctx.permissions.has("workload.manage") ? (await rebalanceSuggestions(ctx)).suggestions.slice(0, 10) : [];
      return { members: rows.map((r) => ({ id: r.userId, name: r.name, utilizationPct: pct(r.workload.utilization), loadMin: r.workload.totalLoad, capacityMin: r.workload.totalCapacity, overdue: r.workload.overdueCount, active: r.workload.activeCount, warnings: r.warnings.map((w) => w.message) })), rebalanceSuggestions: rebalance };
    },
  }),
  tool({
    name: "recommend_assignee",
    description: "Rekomendasi kandidat assignee untuk task berdasarkan kapasitas sebelum deadline, beban, skill kategori, dan riwayat (pendukung). Sertakan alasan ke user. Keputusan tetap di tangan user.",
    anyOf: ["workload.recommend", "task.assign"],
    schema: z.object({ estimatedMinutes: z.number().int().min(1).max(10000), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/).optional(), categoryId: z.string().optional() }),
    run: async ({ ctx }, a) => {
      const due = await resolveAiDate(ctx.orgId, a.dueDate, "due");
      const r = await recommendAssignees(ctx, { estimatedMinutes: a.estimatedMinutes, dueDate: due, categoryId: a.categoryId, candidateUserIds: await memberIds(ctx.orgId) }, { limit: 5 });
      return r.map((x) => ({ id: x.userId, name: x.name, score: x.score, fits: x.fits, freeBeforeDue: fmtH(x.freeMinutes), utilizationPct: pct(x.utilization), activeTasks: x.activeCount, reasons: x.reasons }));
    },
  }),
  tool({
    name: "list_categories",
    description: "Daftar kategori task (id & nama) untuk mengisi categoryId.",
    anyOf: ["task.view"],
    schema: z.object({}),
    run: async ({ ctx }) => db.taskCategory.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true } }),
  }),
  tool({
    name: "create_task_draft",
    description: "Buat DRAFT satu task baru (belum disimpan). User harus menekan KONFIRMASI. assigneeIds/projectId/categoryId WAJIB id dari tool pencarian. dueDate format YYYY-MM-DD (akhir jam kerja) atau YYYY-MM-DDTHH:mm.",
    anyOf: ["task.manage"],
    mutating: true,
    schema: z.object({ task: draftTaskSchema }),
    run: async ({ ctx, conversationId }, a) => {
      const d = await createDraft(ctx, conversationId, "CREATE_TASKS", { tasks: [a.task] });
      return { draftId: d.id, status: "PENDING_USER_CONFIRMATION", summary: d.summary };
    },
  }),
  tool({
    name: "create_bulk_task_drafts",
    description: "Buat DRAFT beberapa task sekaligus (bulk / hasil task breakdown). Gunakan dependsOn (indeks 0-based) untuk urutan. User wajib meninjau & KONFIRMASI.",
    anyOf: ["task.manage"],
    mutating: true,
    schema: z.object({ tasks: z.array(draftTaskSchema).min(1).max(30) }),
    run: async ({ ctx, conversationId }, a) => {
      const d = await createDraft(ctx, conversationId, "CREATE_TASKS", { tasks: a.tasks });
      return { draftId: d.id, status: "PENDING_USER_CONFIRMATION", summary: d.summary };
    },
  }),
  tool({
    name: "update_task_draft",
    description: "Buat DRAFT perubahan task: judul, deskripsi, prioritas, estimasi, deadline, assignee (daftar lengkap baru), tambah checklist. Tidak dieksekusi sampai user KONFIRMASI.",
    anyOf: ["task.manage"],
    mutating: true,
    schema: updateTaskPayload,
    run: async ({ ctx, conversationId }, a) => {
      const d = await createDraft(ctx, conversationId, "UPDATE_TASK", a);
      return { draftId: d.id, status: "PENDING_USER_CONFIRMATION", summary: d.summary };
    },
  }),
  tool({
    name: "add_task_checklist_draft",
    description: "Buat DRAFT penambahan item checklist pada task. Menunggu KONFIRMASI user.",
    anyOf: ["task.manage"],
    mutating: true,
    // NAMA FIELD: "checklistItems", BUKAN "items". "items" adalah kata kunci JSON Schema; penerjemah OpenAI→Gemini
    // (mis. lewat 9router) membuang field bernama "items" tetapi tetap menyisakannya di "required" → Gemini menolak 400
    // "required[1]: property is not defined" (kasus nyata 30 Nov 2026). Jangan memakai nama kata kunci schema untuk field tool.
    schema: z.object({ taskId: z.string(), checklistItems: z.array(z.string().min(1).max(255)).min(1).max(50).describe("Daftar item checklist yang akan ditambahkan") }),
    run: async ({ ctx, conversationId }, a) => {
      const d = await createDraft(ctx, conversationId, "UPDATE_TASK", { taskId: a.taskId, changes: {}, addChecklist: a.checklistItems });
      return { draftId: d.id, status: "PENDING_USER_CONFIRMATION", summary: d.summary };
    },
  }),
  tool({
    name: "create_automation_template_draft",
    description:
      "Buat DRAFT template Automation untuk TASK BERULANG (harian/mingguan/bulanan/setiap N hari/hari tertentu). " +
      "Setelah user KONFIRMASI, sistem membuat task otomatis tiap periode. Contoh 'setiap 2 hari': strategy=TIME_BASED, frequency=CUSTOM_INTERVAL, intervalDays=2. " +
      "Untuk tugas yang tetap harus dikerjakan di akhir pekan/libur (mis. memberi makan ternak) pakai holidayPolicy=NONE. " +
      "startDate tidak boleh sebelum hari ini. Gunakan ID dari search_employees/list_categories. Menunggu KONFIRMASI user.",
    // Izin sama dengan form /automation (saveTemplate). task.assign dicek tambahan di drafts.ts bila ada assignee.
    anyOf: ["tasktemplate.manage"],
    mutating: true,
    schema: z.object({ template: draftTemplateSchema }),
    run: async ({ ctx, conversationId }, a) => {
      const d = await createDraft(ctx, conversationId, "CREATE_TEMPLATE", a);
      return { draftId: d.id, status: "PENDING_USER_CONFIRMATION", summary: d.summary };
    },
  }),
];

/** Definisi tool yang diberikan ke model = HANYA tool yang diizinkan untuk user ini. */
export function toolDefsFor(ctx: AuthContext): ToolDef[] {
  return TOOLS.filter((t) => hasAny(ctx, t.anyOf)).map((t) => ({
    name: t.name,
    description: t.description,
    parameters: z.toJSONSchema(t.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>,
  }));
}

/**
 * Eksekusi tool atas nama user. GUARD berlapis: permission dicek ulang di sini (bukan hanya saat
 * daftar tool dibuat) dan sekali lagi di dalam service yang dipanggil.
 */
export async function executeTool(tc: ToolContext, name: string, rawArgs: unknown, meta: { provider: string; model: string }) {
  const started = Date.now();
  const t = TOOLS.find((x) => x.name === name);
  let output: unknown;
  let error: string | null = null;
  try {
    if (!t) throw new Error(`Tool "${name}" tidak tersedia.`);
    if (!hasAny(tc.ctx, t.anyOf)) throw forbidden(`Anda tidak memiliki izin untuk ${name}.`);
    const parsed = t.schema.safeParse(rawArgs);
    if (!parsed.success) throw new Error("Argumen tidak valid: " + parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    output = await (t.run as (tc: ToolContext, a: unknown) => Promise<unknown>)(tc, parsed.data);
  } catch (e) {
    error = (e as Error).message;
    output = { error };
  }
  await db.aiToolExecutionLog.create({
    data: {
      organizationId: tc.ctx.orgId, userId: tc.ctx.userId, conversationId: tc.conversationId, provider: meta.provider, model: meta.model,
      toolName: name.slice(0, 60), input: (rawArgs ?? {}) as object, outputSummary: JSON.stringify(output).slice(0, 2000), success: !error, error, durationMs: Date.now() - started,
    },
  });
  return { output, error, mutating: !!t?.mutating };
}
