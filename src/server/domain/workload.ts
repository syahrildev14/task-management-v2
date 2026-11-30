/**
 * ==========================================================
 * MODUL       : src/server/domain/workload.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Kalkulator beban kerja & kapasitas berbasis ESTIMASI MENIT (bukan jumlah task),
 *               serta skoring rekomendasi assignee.
 * DIPANGGIL   : workload.service.ts, recommendation (AI tool & halaman rekomendasi), test workload
 * MEMANGGIL   : business-hours.ts
 * DATA MASUK  : assignment terbuka member + kalkulator jam kerja member
 * DATA KELUAR : profil harian (kapasitas, beban), ringkasan utilisasi, skor rekomendasi + alasan
 * RISIKO      : Salah distribusi = rekomendasi menumpuk ke orang yang sama / warning palsu.
 * ==========================================================
 */
import type { Priority, TaskStatus } from "@/generated/prisma/enums";
import { BusinessHoursCalculator, localDateKey } from "@/server/domain/business-hours";

export type OpenAssignment = {
  taskId: string;
  code: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  estimatedMinutes: number;
  /** Jumlah assignee aktif. ATURAN multi-assignee: estimasi dibagi rata sebagai dasar perencanaan. */
  assigneeCount: number;
  /** Realisasi menit (jam kerja) milik member ini sejauh ini. */
  actualMinutesByUser: number;
  startDate: Date | null;
  dueDate: Date | null;
  lastActivityAt: Date | null;
};

export type DayLoad = { date: string; capacity: number; load: number };

export type MemberWorkload = {
  days: DayLoad[];
  totalCapacity: number;
  totalLoad: number;
  /** Sisa estimasi seluruh task terbuka (termasuk di luar horizon). */
  backlogMinutes: number;
  remainingCapacity: number;
  utilization: number; // 0..n (1 = 100%)
  activeCount: number;
  todoCount: number;
  overdueCount: number;
  staleCount: number;
};

export type WorkloadOptions = {
  now: Date;
  horizonDays: number;
  /** Persentase kapasitas user (users.capacityPercent). */
  capacityPercent?: number;
  /** Task tanpa deadline disebar ke N hari kerja ke depan. */
  undatedSpreadWorkdays?: number;
  /** Task tanpa aktivitas selama N jam kerja dianggap tidak ada progres. */
  staleHours?: number;
};

/** Sisa estimasi milik member untuk satu task (tidak pernah negatif). */
export function remainingShare(a: OpenAssignment): number {
  if (a.status === "REVIEW" || a.status === "SELESAI") return 0; // menunggu review: bukan beban kerja aktif
  const share = a.estimatedMinutes / Math.max(1, a.assigneeCount);
  return Math.max(0, Math.round(share - a.actualMinutesByUser));
}

/**
 * Hitung profil beban kerja member pada horizon [hari ini, +horizonDays).
 * ATURAN distribusi:
 *  - Sisa estimasi disebar rata ke hari kerja antara max(hari ini, startDate) s/d dueDate.
 *  - Task overdue: seluruh sisa dibebankan ke hari ini (harus segera diselesaikan).
 *  - Task tanpa deadline: disebar ke `undatedSpreadWorkdays` hari kerja pertama.
 */
export function computeMemberWorkload(assignments: OpenAssignment[], calc: BusinessHoursCalculator, opt: WorkloadOptions): MemberWorkload {
  const tz = calc.timezone;
  const today = localDateKey(opt.now, tz);
  const pct = (opt.capacityPercent ?? 100) / 100;
  const horizonEnd = addDaysLocal(today, opt.horizonDays - 1);
  const dayKeys = enumerate(today, horizonEnd);
  const days: DayLoad[] = dayKeys.map((d) => ({ date: d, capacity: Math.round(calc.capacityMinutes(d) * pct), load: 0 }));
  const idx = new Map(days.map((d, i) => [d.date, i]));
  const undatedSpread = opt.undatedSpreadWorkdays ?? 5;
  const staleMs = (opt.staleHours ?? 16) * 3600_000;

  let backlog = 0, overdue = 0, active = 0, todo = 0, stale = 0;

  for (const a of assignments) {
    const rem = remainingShare(a);
    backlog += rem;
    if (a.status === "DIKERJAKAN_AKTIF" || a.status === "DIKERJAKAN_JEDA") active++;
    if (a.status === "TODO") todo++;
    const isOverdue = !!a.dueDate && a.dueDate < opt.now && a.status !== "REVIEW";
    if (isOverdue) overdue++;
    if (a.status !== "REVIEW" && a.lastActivityAt && calc.overlapMs(a.lastActivityAt, opt.now) > staleMs) stale++;
    if (rem <= 0) continue;

    let targets: string[];
    if (isOverdue) targets = [today];
    else if (a.dueDate) {
      const from = a.startDate && localDateKey(a.startDate, tz) > today ? localDateKey(a.startDate, tz) : today;
      const to = localDateKey(a.dueDate, tz);
      targets = calc.workdaysBetween(from, to);
      if (targets.length === 0) targets = [to < today ? today : to];
    } else {
      targets = calc.workdaysBetween(today, addDaysLocal(today, 60)).slice(0, undatedSpread);
      if (targets.length === 0) targets = [today];
    }
    const per = rem / targets.length;
    for (const t of targets) {
      const i = idx.get(t);
      if (i !== undefined) days[i].load += per;
    }
  }

  for (const d of days) d.load = Math.round(d.load);
  const totalCapacity = days.reduce((s, d) => s + d.capacity, 0);
  const totalLoad = days.reduce((s, d) => s + d.load, 0);
  return {
    days,
    totalCapacity,
    totalLoad,
    backlogMinutes: backlog,
    remainingCapacity: Math.max(0, totalCapacity - totalLoad),
    utilization: totalCapacity > 0 ? totalLoad / totalCapacity : totalLoad > 0 ? Infinity : 0,
    activeCount: active,
    todoCount: todo,
    overdueCount: overdue,
    staleCount: stale,
  };
}

export type WorkloadThresholds = {
  /** Utilisasi di atas nilai ini = overload. Default 1.0 (100%). */
  overloadUtilization: number;
  /** Utilisasi di atas nilai ini = mendekati penuh. Default 0.85. */
  warningUtilization: number;
  /** Jumlah deadline dalam 1 hari kerja yang dianggap menumpuk. Default 3. */
  deadlineClusterCount: number;
  /** Overdue >= nilai ini memicu warning. Default 2. */
  overdueCount: number;
  /** Selisih utilisasi terhadap rata-rata tim yang dianggap tidak seimbang. Default 0.4 (40 poin). */
  imbalanceDelta: number;
  /** Jam kerja tanpa aktivitas yang dianggap macet. Default 16 (2 hari kerja). */
  staleHours: number;
};

export const DEFAULT_THRESHOLDS: WorkloadThresholds = {
  overloadUtilization: 1.0,
  warningUtilization: 0.85,
  deadlineClusterCount: 3,
  overdueCount: 2,
  imbalanceDelta: 0.4,
  staleHours: 16,
};

export type WorkloadWarning = { code: string; severity: "warning" | "critical"; message: string };

export function workloadWarnings(
  w: MemberWorkload,
  deadlinesPerDay: Map<string, number>,
  teamAvgUtilization: number,
  t: WorkloadThresholds,
): WorkloadWarning[] {
  const out: WorkloadWarning[] = [];
  const util = Number.isFinite(w.utilization) ? w.utilization : 9.99;
  if (util > t.overloadUtilization)
    out.push({ code: "OVERLOAD", severity: "critical", message: `Beban ${pct(util)} melebihi kapasitas.` });
  else if (util > t.warningUtilization)
    out.push({ code: "NEAR_CAPACITY", severity: "warning", message: `Beban ${pct(util)} mendekati kapasitas.` });
  const overDays = w.days.filter((d) => d.load > d.capacity && d.load > 0);
  if (overDays.length) out.push({ code: "DAILY_OVERLOAD", severity: "warning", message: `${overDays.length} hari dengan beban melebihi kapasitas harian.` });
  for (const [day, n] of deadlinesPerDay)
    if (n >= t.deadlineClusterCount) out.push({ code: "DEADLINE_CLUSTER", severity: "warning", message: `${n} deadline menumpuk pada ${day}.` });
  if (w.overdueCount >= t.overdueCount) out.push({ code: "OVERDUE", severity: "critical", message: `${w.overdueCount} task overdue.` });
  if (w.staleCount > 0) out.push({ code: "STALE", severity: "warning", message: `${w.staleCount} task tanpa progres > ${t.staleHours} jam kerja.` });
  if (w.backlogMinutes > w.totalCapacity && w.totalCapacity > 0)
    out.push({ code: "BACKLOG_EXCEEDS", severity: "warning", message: `Total sisa estimasi (${fmtH(w.backlogMinutes)}) melebihi kapasitas horizon (${fmtH(w.totalCapacity)}).` });
  if (teamAvgUtilization > 0 && util - teamAvgUtilization > t.imbalanceDelta)
    out.push({ code: "IMBALANCE", severity: "warning", message: `Beban jauh di atas rata-rata tim (${pct(teamAvgUtilization)}).` });
  return out;
}

// ----------------------------------------------------------------------------------
// Rekomendasi assignee
// ----------------------------------------------------------------------------------

export type CandidateInput = {
  userId: string;
  name: string;
  workload: MemberWorkload;
  /** Kapasitas & beban dalam jendela [hari ini, deadline task kandidat]. */
  windowCapacity: number;
  windowLoad: number;
  skillLevel: number | null; // 0-5, null bila task tidak punya kategori
  onTimeRate: number | null; // 0-1, riwayat (informasi pendukung)
  isAvailableToday: boolean;
};

export type Recommendation = {
  userId: string;
  name: string;
  score: number;
  freeMinutes: number;
  utilization: number;
  activeCount: number;
  overdueCount: number;
  fits: boolean;
  reasons: string[];
};

/**
 * Bobot skor (dapat dikalibrasi). Kapasitas paling dominan sesuai prinsip "right person at right time";
 * riwayat kinerja sengaja kecil (10%) agar tidak menjadi satu-satunya dasar keputusan (spesifikasi §11).
 */
export const RECOMMENDATION_WEIGHTS = { capacity: 0.45, utilization: 0.2, skill: 0.15, overdue: 0.1, performance: 0.1 };

export function rankCandidates(cands: CandidateInput[], estimatedMinutes: number): Recommendation[] {
  const est = Math.max(1, estimatedMinutes);
  return cands
    .map((c) => {
      const free = Math.max(0, c.windowCapacity - c.windowLoad);
      const util = c.windowCapacity > 0 ? c.windowLoad / c.windowCapacity : 1;
      const capScore = Math.min(free / est, 2) / 2; // 2x estimasi tersedia = skor penuh
      const utilScore = 1 - Math.min(Math.max(util, 0), 1);
      const skillScore = c.skillLevel === null ? 0.5 : c.skillLevel / 5;
      const overdueScore = 1 / (1 + c.workload.overdueCount);
      const perfScore = c.onTimeRate ?? 0.5;
      const w = RECOMMENDATION_WEIGHTS;
      let score = w.capacity * capScore + w.utilization * utilScore + w.skill * skillScore + w.overdue * overdueScore + w.performance * perfScore;
      if (!c.isAvailableToday) score *= 0.85;
      const fits = free >= est;
      const reasons: string[] = [];
      reasons.push(fits ? `Kapasitas tersedia ${fmtH(free)} sebelum deadline (butuh ${fmtH(est)}).` : `Kapasitas sebelum deadline hanya ${fmtH(free)} dari ${fmtH(est)} yang dibutuhkan.`);
      reasons.push(`Utilisasi periode: ${pct(util)}; ${c.workload.activeCount} task aktif, ${c.workload.todoCount} belum dimulai.`);
      if (c.workload.overdueCount) reasons.push(`Memiliki ${c.workload.overdueCount} task overdue.`);
      if (c.skillLevel !== null) reasons.push(c.skillLevel > 0 ? `Skill kategori level ${c.skillLevel}/5.` : "Belum memiliki skill tercatat untuk kategori ini.");
      if (c.onTimeRate !== null) reasons.push(`Riwayat tepat waktu ${pct(c.onTimeRate)} (pendukung).`);
      if (!c.isAvailableToday) reasons.push("Tidak ada jam kerja hari ini (libur/akhir pekan).");
      return {
        userId: c.userId,
        name: c.name,
        score: Math.round(score * 1000) / 10,
        freeMinutes: free,
        utilization: util,
        activeCount: c.workload.activeCount,
        overdueCount: c.workload.overdueCount,
        fits,
        reasons,
      };
    })
    .sort((a, b) => b.score - a.score);
}

function enumerate(from: string, to: string): string[] {
  const out: string[] = [];
  for (let k = from, i = 0; k <= to && i < 400; k = addDaysLocal(k, 1), i++) out.push(k);
  return out;
}
function addDaysLocal(k: string, n: number) {
  const d = new Date(k + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const pct = (x: number) => `${Math.round(x * 100)}%`;
export const fmtH = (min: number) => {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? (m ? `${h}j ${m}m` : `${h}j`) : `${m}m`;
};
