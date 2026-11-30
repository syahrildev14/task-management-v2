/**
 * ==========================================================
 * MODUL       : src/lib/format.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Format tampilan (tanggal WIB, durasi, label & warna status/prioritas). Aman untuk client & server.
 * DIPANGGIL   : seluruh komponen UI
 * RISIKO      : Format zona waktu salah = deadline tampak bergeser 7 jam. DB menyimpan UTC; tampilan Asia/Jakarta.
 * ==========================================================
 */
export const APP_TZ = "Asia/Jakarta";

type D = Date | string | null | undefined;
const toDate = (d: D) => (d ? (d instanceof Date ? d : new Date(d)) : null);

export function formatDate(d: D, opts: Intl.DateTimeFormatOptions = {}) {
  const x = toDate(d);
  if (!x) return "-";
  return new Intl.DateTimeFormat("id-ID", { timeZone: APP_TZ, day: "2-digit", month: "short", year: "numeric", ...opts }).format(x);
}

export function formatDateTime(d: D) {
  const x = toDate(d);
  if (!x) return "-";
  return new Intl.DateTimeFormat("id-ID", { timeZone: APP_TZ, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(x);
}

export function formatTime(d: D) {
  const x = toDate(d);
  if (!x) return "-";
  return new Intl.DateTimeFormat("id-ID", { timeZone: APP_TZ, hour: "2-digit", minute: "2-digit" }).format(x);
}

/** "yyyy-MM-dd" di zona Asia/Jakarta (untuk input type=date & pengelompokan kalender). */
export function dateKeyWib(d: D) {
  const x = toDate(d);
  if (!x) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: APP_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
}

/** Nilai untuk <input type="datetime-local"> dalam WIB. */
export function datetimeLocalWib(d: D) {
  const x = toDate(d);
  if (!x) return "";
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: APP_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(x);
  const g = (t: string) => p.find((q) => q.type === t)?.value;
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}

/** Kebalikan datetimeLocalWib: string "yyyy-MM-ddTHH:mm" (WIB, UTC+7 tetap tanpa DST) -> ISO UTC. */
export function wibLocalToIso(v: string | null | undefined) {
  if (!v) return null;
  // WIB = UTC+07:00 sepanjang tahun (Indonesia tidak memakai DST), sehingga offset tetap aman.
  const d = new Date(`${v.length === 10 ? v + "T17:00" : v}:00+07:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function formatMinutes(min: number | null | undefined) {
  if (min == null) return "-";
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}j ${r}m` : `${h}j`;
}

export function formatPercent(x: number | null | undefined, digits = 0) {
  if (x == null || !Number.isFinite(x)) return x === Infinity ? "∞" : "-";
  return `${(x * 100).toFixed(digits)}%`;
}

export function relativeTime(d: D) {
  const x = toDate(d);
  if (!x) return "-";
  const diff = (Date.now() - x.getTime()) / 1000;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? "lalu" : "lagi";
  if (abs < 60) return "baru saja";
  if (abs < 3600) return `${Math.round(abs / 60)} menit ${suffix}`;
  if (abs < 86400) return `${Math.round(abs / 3600)} jam ${suffix}`;
  if (abs < 86400 * 30) return `${Math.round(abs / 86400)} hari ${suffix}`;
  return formatDate(x);
}

export const STATUS_LABEL: Record<string, string> = {
  TODO: "To Do",
  DIKERJAKAN_AKTIF: "Dikerjakan",
  DIKERJAKAN_JEDA: "Dijeda",
  REVIEW: "Review",
  SELESAI: "Selesai",
};

/** Kelas Tailwind konsisten per status (light & dark). */
export const STATUS_CLASS: Record<string, string> = {
  TODO: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  DIKERJAKAN_AKTIF: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  DIKERJAKAN_JEDA: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  REVIEW: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300",
  SELESAI: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
};

export const STATUS_COLOR: Record<string, string> = {
  TODO: "#64748b",
  DIKERJAKAN_AKTIF: "#2563eb",
  DIKERJAKAN_JEDA: "#d97706",
  REVIEW: "#7c3aed",
  SELESAI: "#16a34a",
};

export const PRIORITY_LABEL: Record<string, string> = { LOW: "Rendah", NORMAL: "Normal", HIGH: "Tinggi", URGENT: "Mendesak" };
export const PRIORITY_CLASS: Record<string, string> = {
  LOW: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
  NORMAL: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
  HIGH: "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
  URGENT: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
};

export const PROJECT_STATUS_LABEL: Record<string, string> = { PLANNING: "Perencanaan", ACTIVE: "Aktif", ON_HOLD: "Ditunda", COMPLETED: "Selesai", ARCHIVED: "Diarsipkan" };
export const REQUEST_STATUS_LABEL: Record<string, string> = { PENDING: "Menunggu", APPROVED: "Disetujui", REJECTED: "Ditolak", CANCELLED: "Dibatalkan" };
export const REQUEST_STATUS_CLASS: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  APPROVED: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  REJECTED: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
  CANCELLED: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
};

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}
