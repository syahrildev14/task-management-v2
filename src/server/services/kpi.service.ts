/**
 * ==========================================================
 * MODUL       : src/server/services/kpi.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Konfigurasi KPI (versioned), leaderboard, KPI per member/tim/project, performa pribadi.
 * DIPANGGIL   : halaman /kpi /leaderboard /my-performance, dashboard
 * MEMANGGIL   : db, domain/kpi, audit
 * RISIKO      : Hasil KPI dibaca dari task_kpi_results (beku saat approve) — ubah formula TIDAK mengubah
 *               nilai lama. Ranking memakai formula versi aktif saat ditampilkan (dilabeli dapat dikalibrasi).
 * ==========================================================
 */
import { z } from "zod";
import { db, Prisma } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { DEFAULT_KPI_CONFIG, parseKpiConfig, rankingValue, type KpiConfig } from "@/server/domain/kpi";

export const kpiConfigSchema = z.object({
  basePoints: z.number().min(0).max(1000),
  priorityMultiplier: z.object({ LOW: z.number().min(0).max(10), NORMAL: z.number().min(0).max(10), HIGH: z.number().min(0).max(10), URGENT: z.number().min(0).max(10) }),
  weights: z.object({ onTime: z.number().min(0).max(1), efficiency: z.number().min(0).max(1), quality: z.number().min(0).max(1), revision: z.number().min(0).max(1) }),
  defaultQualityRating: z.number().min(1).max(5),
  rejectionPenalty: z.number().min(0).max(100),
  rankingScoreExponent: z.number().min(0).max(5),
});

export async function getActiveKpiConfig(orgId: string) {
  const row = await db.kpiConfiguration.findFirst({ where: { organizationId: orgId, isActive: true }, orderBy: { version: "desc" } });
  return { row, config: row ? parseKpiConfig(row.config) : DEFAULT_KPI_CONFIG };
}

export async function listKpiConfigs(ctx: AuthContext) {
  requirePermission(ctx, "kpi.manage");
  return db.kpiConfiguration.findMany({ where: { organizationId: ctx.orgId }, orderBy: { version: "desc" }, include: { _count: { select: { results: true } } } });
}

/** ATURAN: simpan konfigurasi = versi baru (versi lama tetap utuh untuk hasil yang sudah dihitung). */
export async function saveKpiConfig(ctx: AuthContext, raw: KpiConfig, note?: string) {
  requirePermission(ctx, "kpi.manage");
  const config = kpiConfigSchema.parse(raw);
  return db.$transaction(async (tx) => {
    const last = await tx.kpiConfiguration.findFirst({ where: { organizationId: ctx.orgId }, orderBy: { version: "desc" } });
    await tx.kpiConfiguration.updateMany({ where: { organizationId: ctx.orgId, isActive: true }, data: { isActive: false } });
    const row = await tx.kpiConfiguration.create({ data: { organizationId: ctx.orgId, version: (last?.version ?? 0) + 1, isActive: true, config, note: note?.slice(0, 255) ?? null, createdById: ctx.userId } });
    await writeAudit(tx, ctx, { action: "kpi.config_saved", entityType: "kpi_configuration", entityId: row.id, oldValue: last?.config ?? null, newValue: config });
    return row;
  });
}

export type Period = { from: Date; to: Date };

export function periodFromPreset(preset: string | undefined, now = new Date()): Period {
  const to = now;
  const d = (days: number) => new Date(now.getTime() - days * 86400000);
  switch (preset) {
    case "7d": return { from: d(7), to };
    case "90d": return { from: d(90), to };
    case "year": return { from: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)), to };
    case "all": return { from: new Date("2000-01-01T00:00:00Z"), to };
    case "month": return { from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), to };
    default: return { from: d(30), to };
  }
}

type Agg = { userId: string; tasks: number; onTime: number; efficient: number; points: number; avgScore: number; avgQuality: number | null; rejections: number; actual: number; estimated: number };

async function aggregate(where: Prisma.TaskKpiResultWhereInput): Promise<Agg[]> {
  const rows = await db.taskKpiResult.findMany({ where, select: { userId: true, onTime: true, efficient: true, points: true, score: true, qualityRating: true, rejectionCount: true, actualMinutes: true, estimatedMinutes: true } });
  const map = new Map<string, Agg & { scoreSum: number; qSum: number; qN: number }>();
  for (const r of rows) {
    const a = map.get(r.userId) ?? { userId: r.userId, tasks: 0, onTime: 0, efficient: 0, points: 0, avgScore: 0, avgQuality: null, rejections: 0, actual: 0, estimated: 0, scoreSum: 0, qSum: 0, qN: 0 };
    a.tasks++; a.onTime += +r.onTime; a.efficient += +r.efficient; a.points += r.points; a.scoreSum += r.score; a.rejections += r.rejectionCount;
    a.actual += r.actualMinutes; a.estimated += r.estimatedMinutes;
    if (r.qualityRating != null) { a.qSum += r.qualityRating; a.qN++; }
    map.set(r.userId, a);
  }
  return [...map.values()].map(({ scoreSum, qSum, qN, ...a }) => ({ ...a, points: Math.round(a.points * 10) / 10, avgScore: a.tasks ? Math.round((scoreSum / a.tasks) * 10) / 10 : 0, avgQuality: qN ? Math.round((qSum / qN) * 10) / 10 : null }));
}

export async function leaderboard(ctx: AuthContext, period: Period, opts: { projectId?: string } = {}) {
  requirePermission(ctx, "leaderboard.view");
  const { config, row } = await getActiveKpiConfig(ctx.orgId);
  const agg = await aggregate({ organizationId: ctx.orgId, approvedAt: { gte: period.from, lte: period.to }, ...(opts.projectId ? { task: { projectId: opts.projectId } } : {}) });
  const users = new Map((await db.user.findMany({ where: { organizationId: ctx.orgId, id: { in: agg.map((a) => a.userId) } }, select: { id: true, name: true, position: true } })).map((u) => [u.id, u]));
  const ranked = agg
    .map((a) => ({ ...a, name: users.get(a.userId)?.name ?? "?", position: users.get(a.userId)?.position ?? null, onTimeRate: a.tasks ? a.onTime / a.tasks : 0, efficiencyRate: a.tasks ? a.efficient / a.tasks : 0, ranking: rankingValue(a.points, a.avgScore, config) }))
    .sort((x, y) => y.ranking - x.ranking);
  return { ranked, configVersion: row?.version ?? null };
}

/** KPI per project (agregat seluruh assignee) untuk halaman KPI. */
export async function kpiByProject(ctx: AuthContext, period: Period) {
  requirePermission(ctx, "kpi.view");
  const rows = await db.taskKpiResult.findMany({
    where: { organizationId: ctx.orgId, approvedAt: { gte: period.from, lte: period.to } },
    select: { onTime: true, score: true, points: true, task: { select: { project: { select: { id: true, name: true, color: true } } } } },
  });
  const map = new Map<string, { id: string; name: string; color: string; results: number; onTime: number; scoreSum: number; points: number }>();
  for (const r of rows) {
    const p = r.task.project ?? { id: "none", name: "Tanpa project", color: "#94a3b8" };
    const a = map.get(p.id) ?? { ...p, results: 0, onTime: 0, scoreSum: 0, points: 0 };
    a.results++; a.onTime += +r.onTime; a.scoreSum += r.score; a.points += r.points;
    map.set(p.id, a);
  }
  return [...map.values()].map((a) => ({ ...a, onTimeRate: a.onTime / a.results, avgScore: Math.round((a.scoreSum / a.results) * 10) / 10 }));
}

/** Ringkasan tim (seluruh organisasi) untuk halaman KPI. */
export async function teamKpi(ctx: AuthContext, period: Period) {
  requirePermission(ctx, "kpi.view");
  const agg = await aggregate({ organizationId: ctx.orgId, approvedAt: { gte: period.from, lte: period.to } });
  const tot = agg.reduce((s, a) => ({ tasks: s.tasks + a.tasks, onTime: s.onTime + a.onTime, efficient: s.efficient + a.efficient, points: s.points + a.points, scoreW: s.scoreW + a.avgScore * a.tasks }), { tasks: 0, onTime: 0, efficient: 0, points: 0, scoreW: 0 });
  return { members: agg.length, ...tot, onTimeRate: tot.tasks ? tot.onTime / tot.tasks : 0, efficiencyRate: tot.tasks ? tot.efficient / tot.tasks : 0, avgScore: tot.tasks ? tot.scoreW / tot.tasks : 0 };
}

/** Performa pribadi (My Performance). Selalu boleh untuk diri sendiri. */
export async function myPerformance(ctx: AuthContext, period: Period) {
  const [agg] = await aggregate({ organizationId: ctx.orgId, userId: ctx.userId, approvedAt: { gte: period.from, lte: period.to } });
  const [late, revised, rejectedEvents, trend] = await Promise.all([
    db.taskKpiResult.count({ where: { userId: ctx.userId, approvedAt: { gte: period.from, lte: period.to }, onTime: false } }),
    db.taskKpiResult.count({ where: { userId: ctx.userId, approvedAt: { gte: period.from, lte: period.to }, rejectionCount: { gt: 0 } } }),
    db.taskApproval.count({ where: { action: "REJECTED", createdAt: { gte: period.from, lte: period.to }, task: { assignees: { some: { userId: ctx.userId } } } } }),
    db.taskKpiResult.findMany({ where: { userId: ctx.userId, approvedAt: { gte: period.from, lte: period.to } }, select: { approvedAt: true, score: true, points: true, onTime: true }, orderBy: { approvedAt: "asc" } }),
  ]);
  return {
    summary: agg ?? { userId: ctx.userId, tasks: 0, onTime: 0, efficient: 0, points: 0, avgScore: 0, avgQuality: null, rejections: 0, actual: 0, estimated: 0 },
    late, revised, rejectedEvents, trend,
    avgActualPerTask: agg?.tasks ? Math.round(agg.actual / agg.tasks) : 0,
  };
}
