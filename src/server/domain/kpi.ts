/**
 * ==========================================================
 * MODUL       : src/server/domain/kpi.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Formula KPI per task per assignee (pure). Dipanggil SEKALI saat APPROVE, hasil dibekukan.
 * DIPANGGIL   : task-transition.service.ts (approve), kpi.service.ts (leaderboard), test
 * DATA MASUK  : KpiConfig aktif (kpi_configurations.config) + fakta task
 * DATA KELUAR : {onTime, efficient, points, score}
 * RISIKO      : Formula diubah = hanya berlaku untuk approval BERIKUTNYA (hasil lama menyimpan configId).
 * CATATAN     : Bobot awal adalah titik awal dan DAPAT DIKALIBRASI di menu Konfigurasi KPI.
 * ==========================================================
 */
import type { Priority } from "@/generated/prisma/enums";

export type KpiConfig = {
  /** Poin dasar per task selesai (sebelum pengali prioritas). */
  basePoints: number;
  priorityMultiplier: Record<Priority, number>;
  /** Bobot komponen skor kualitas kerja (dinormalisasi otomatis bila jumlah != 1). */
  weights: { onTime: number; efficiency: number; quality: number; revision: number };
  /** Rating dipakai bila approver tidak memberi rating. */
  defaultQualityRating: number;
  /** Pengurangan skor revisi per penolakan (poin persen). */
  rejectionPenalty: number;
  /** Ranking leaderboard = totalPoints * (avgScore/100)^rankingScoreExponent. */
  rankingScoreExponent: number;
};

export const DEFAULT_KPI_CONFIG: KpiConfig = {
  basePoints: 10,
  priorityMultiplier: { LOW: 0.8, NORMAL: 1, HIGH: 1.25, URGENT: 1.5 },
  weights: { onTime: 0.35, efficiency: 0.25, quality: 0.25, revision: 0.15 },
  defaultQualityRating: 3,
  rejectionPenalty: 25,
  rankingScoreExponent: 1,
};

export type KpiFacts = {
  priority: Priority;
  submittedAt: Date | null;
  approvedAt: Date;
  dueDate: Date | null;
  originalDueDate: Date | null;
  /** Estimasi bagian assignee (estimasi task / jumlah assignee). */
  estimatedMinutes: number;
  /** Realisasi assignee ini (jam kerja). */
  actualMinutes: number;
  qualityRating: number | null;
  rejectionCount: number;
};

/**
 * ATURAN on-time (spesifikasi §18): (submitted_at ?? approved_at) <= (original_due_date ?? due_date).
 * Memakai original_due_date: perpanjangan deadline TIDAK menghapus catatan keterlambatan terhadap rencana awal.
 * Task tanpa deadline dianggap tepat waktu.
 */
export function isOnTime(f: Pick<KpiFacts, "submittedAt" | "approvedAt" | "dueDate" | "originalDueDate">): boolean {
  const done = f.submittedAt ?? f.approvedAt;
  const due = f.originalDueDate ?? f.dueDate;
  if (!due) return true;
  return done.getTime() <= due.getTime();
}

/** ATURAN efisiensi (spesifikasi §18): actual_minutes <= estimated_minutes. */
export function isEfficient(f: Pick<KpiFacts, "actualMinutes" | "estimatedMinutes">): boolean {
  return f.actualMinutes <= f.estimatedMinutes;
}

export function computeTaskKpi(f: KpiFacts, cfg: KpiConfig = DEFAULT_KPI_CONFIG) {
  const onTime = isOnTime(f);
  const efficient = isEfficient(f);
  // Efisiensi bertingkat: 100 bila <= estimasi, turun linear sesuai % kelebihan, minimum 0.
  const effScore = f.estimatedMinutes <= 0
    ? 100
    : efficient ? 100 : Math.max(0, 100 - ((f.actualMinutes - f.estimatedMinutes) / f.estimatedMinutes) * 100);
  const rating = f.qualityRating ?? cfg.defaultQualityRating;
  const qualityScore = (Math.min(Math.max(rating, 1), 5) / 5) * 100;
  const revisionScore = Math.max(0, 100 - f.rejectionCount * cfg.rejectionPenalty);
  const w = cfg.weights;
  const wSum = w.onTime + w.efficiency + w.quality + w.revision || 1;
  const score = ((onTime ? 100 : 0) * w.onTime + effScore * w.efficiency + qualityScore * w.quality + revisionScore * w.revision) / wSum;
  // ATURAN multi-assignee: setiap assignee mendapat poin task SECARA UTUH (tidak dibagi).
  const points = cfg.basePoints * (cfg.priorityMultiplier[f.priority] ?? 1);
  return { onTime, efficient, score: round1(score), points: round1(points) };
}

export function rankingValue(totalPoints: number, avgScore: number, cfg: KpiConfig = DEFAULT_KPI_CONFIG) {
  return round1(totalPoints * Math.pow(Math.max(avgScore, 0) / 100, cfg.rankingScoreExponent));
}

const round1 = (x: number) => Math.round(x * 10) / 10;

export function parseKpiConfig(raw: unknown): KpiConfig {
  const r = (raw ?? {}) as Partial<KpiConfig>;
  return {
    ...DEFAULT_KPI_CONFIG,
    ...r,
    priorityMultiplier: { ...DEFAULT_KPI_CONFIG.priorityMultiplier, ...(r.priorityMultiplier ?? {}) },
    weights: { ...DEFAULT_KPI_CONFIG.weights, ...(r.weights ?? {}) },
  };
}
