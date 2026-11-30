/**
 * ==========================================================
 * MODUL       : src/lib/validation/task.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Skema Zod task — dipakai form (client) DAN service (server). Server selalu validasi ulang.
 * DIPANGGIL   : task.service.ts, AI tools, komponen form task
 * RISIKO      : Batas longgar = data sampah / estimasi negatif merusak perhitungan workload.
 * ==========================================================
 */
import { z } from "zod";

export const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export const priorityEnum = z.enum(PRIORITIES);

// Estimasi maksimal 10.000 menit (~20 hari kerja). Task lebih besar harus dipecah (task breakdown).
export const MAX_ESTIMATE_MINUTES = 10_000;

const optionalDate = z
  .union([z.string(), z.date(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    const d = v instanceof Date ? v : new Date(v);
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({ code: "custom", message: "Tanggal tidak valid" });
      return z.NEVER;
    }
    return d;
  });

const optionalId = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));

export const taskInputSchema = z
  .object({
    title: z.string().trim().min(3, "Judul minimal 3 karakter").max(200),
    description: z.string().trim().max(20_000).optional().nullable(),
    projectId: optionalId,
    categoryId: optionalId,
    priority: priorityEnum.default("NORMAL"),
    estimatedMinutes: z.coerce.number().int().min(0).max(MAX_ESTIMATE_MINUTES).default(0),
    startDate: optionalDate,
    dueDate: optionalDate,
    assigneeIds: z.array(z.string().min(1)).max(10).default([]),
    checklist: z.array(z.string().trim().min(1).max(255)).max(100).default([]),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
  })
  .refine((v) => !v.startDate || !v.dueDate || v.startDate <= v.dueDate, {
    message: "Tanggal mulai harus sebelum deadline",
    path: ["dueDate"],
  });

export type TaskInput = z.input<typeof taskInputSchema>;
export type TaskInputParsed = z.output<typeof taskInputSchema>;

export const taskUpdateSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().max(20_000).optional().nullable(),
    projectId: optionalId,
    categoryId: optionalId,
    priority: priorityEnum.optional(),
    estimatedMinutes: z.coerce.number().int().min(0).max(MAX_ESTIMATE_MINUTES).optional(),
    startDate: optionalDate,
    dueDate: optionalDate,
    tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  })
  .refine((v) => !v.startDate || !v.dueDate || v.startDate <= v.dueDate, {
    message: "Tanggal mulai harus sebelum deadline",
    path: ["dueDate"],
  });
export type TaskUpdateInput = z.input<typeof taskUpdateSchema>;

export const taskListFilterSchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.array(z.enum(["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA", "REVIEW", "SELESAI"])).optional(),
  priority: z.array(priorityEnum).optional(),
  projectId: z.string().optional(),
  categoryId: z.string().optional(),
  assigneeId: z.string().optional(),
  overdue: z.boolean().optional(),
  dueFrom: z.coerce.date().optional(),
  dueTo: z.coerce.date().optional(),
  noDueDate: z.boolean().optional(),
  mine: z.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  sort: z.enum(["dueDate", "createdAt", "priority", "updatedAt"]).default("dueDate"),
});
export type TaskListFilter = z.input<typeof taskListFilterSchema>;
