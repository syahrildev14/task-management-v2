/**
 * ==========================================================
 * MODUL       : src/lib/dashboard-filter.ts
 * KLASIFIKASI : DOMAIN (murni, tanpa DB — dipakai server & client)
 * TUJUAN      : Menerjemahkan search params Dashboard (?p=, ?from=, ?to=, ?project=, ?user=, ?priority=)
 *               menjadi rentang tanggal lokal organisasi + granularitas grafik.
 *               Preset: hari ini, kemarin, 7/30/90 hari, minggu ini/lalu, bulan ini/lalu, kuartal ini,
 *               tahun ini, 12 bulan terakhir, dan rentang custom.
 * DIPANGGIL   : app/(app)/dashboard/page.tsx, dashboard-filters.tsx, dashboard.service.ts
 * RISIKO      : Input URL tidak tepercaya → semua nilai divalidasi; rentang custom dibatasi 366 hari
 *               dan tidak boleh melewati hari ini (mencegah query berat / data kosong menyesatkan).
 * ==========================================================
 */

export const PERIOD_PRESETS = [
  ["today", "Hari ini"],
  ["yesterday", "Kemarin"],
  ["7d", "7 hari terakhir"],
  ["30d", "30 hari terakhir"],
  ["90d", "90 hari terakhir"],
  ["this_week", "Minggu ini"],
  ["last_week", "Minggu lalu"],
  ["this_month", "Bulan ini"],
  ["last_month", "Bulan lalu"],
  ["this_quarter", "Kuartal ini"],
  ["this_year", "Tahun ini"],
  ["12m", "12 bulan terakhir"],
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number][0] | "custom";
export type Granularity = "day" | "week" | "month";

export const MAX_RANGE_DAYS = 366;
export const DEFAULT_PRESET: PeriodPreset = "30d";
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type DashboardPriority = (typeof PRIORITIES)[number];

export type DashboardFilter = {
  preset: PeriodPreset;
  fromKey: string; // YYYY-MM-DD (inklusif, tanggal lokal organisasi)
  toKey: string; // YYYY-MM-DD (inklusif)
  days: number;
  granularity: Granularity;
  label: string;
  projectId: string | null;
  userId: string | null;
  priority: DashboardPriority | null;
};

// ---------- aritmetika tanggal "YYYY-MM-DD" (kalender murni, bebas zona waktu) ----------
const toUtc = (k: string) => new Date(`${k}T00:00:00Z`);
const toKey = (d: Date) => d.toISOString().slice(0, 10);
export const isDateKey = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && toKey(toUtc(v)) === v;
export const addDays = (k: string, n: number) => { const d = toUtc(k); d.setUTCDate(d.getUTCDate() + n); return toKey(d); };
export const diffDays = (a: string, b: string) => Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86400000);
/** Senin dari minggu yang memuat tanggal k (minggu kerja Indonesia dimulai Senin). */
export const mondayOf = (k: string) => addDays(k, -((toUtc(k).getUTCDay() + 6) % 7));
const monthStart = (k: string) => `${k.slice(0, 7)}-01`;
const addMonths = (k: string, n: number) => { const d = toUtc(monthStart(k)); d.setUTCMonth(d.getUTCMonth() + n); return toKey(d); };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
export function formatKey(k: string, withYear = true) {
  const [y, m, d] = k.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}${withYear ? ` ${y}` : ""}`;
}

/** Granularitas grafik: harian ≤ 62 hari, mingguan ≤ 200 hari, selebihnya bulanan. */
export function granularityFor(days: number): Granularity {
  return days <= 62 ? "day" : days <= 200 ? "week" : "month";
}

/** Kunci ember (bucket) grafik untuk satu tanggal. */
export function bucketKey(k: string, g: Granularity) {
  return g === "day" ? k : g === "week" ? mondayOf(k) : monthStart(k);
}

/** Label sumbu X untuk satu ember grafik. */
export function bucketLabel(k: string, g: Granularity) {
  if (g === "month") return `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}`;
  const [, m, d] = k.split("-");
  return g === "week" ? `Mg ${d}/${m}` : `${d}/${m}`;
}

function presetRange(p: Exclude<PeriodPreset, "custom">, today: string): [string, string] {
  switch (p) {
    case "today": return [today, today];
    case "yesterday": return [addDays(today, -1), addDays(today, -1)];
    case "7d": return [addDays(today, -6), today];
    case "30d": return [addDays(today, -29), today];
    case "90d": return [addDays(today, -89), today];
    case "this_week": return [mondayOf(today), today];
    case "last_week": { const m = addDays(mondayOf(today), -7); return [m, addDays(m, 6)]; }
    case "this_month": return [monthStart(today), today];
    case "last_month": { const s = addMonths(today, -1); return [s, addDays(monthStart(today), -1)]; }
    case "this_quarter": { const m = Number(today.slice(5, 7)); const q = Math.floor((m - 1) / 3) * 3 + 1; return [`${today.slice(0, 4)}-${String(q).padStart(2, "0")}-01`, today]; }
    case "this_year": return [`${today.slice(0, 4)}-01-01`, today];
    case "12m": return [addDays(addMonths(today, -12), Number(today.slice(8, 10))), today];
  }
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isId = (v: string | undefined): v is string => !!v && /^[a-z0-9]{10,40}$/i.test(v);

/**
 * Parse search params → filter tervalidasi. `today` = tanggal lokal organisasi (YYYY-MM-DD).
 * Kompatibel dengan URL lama `?d=7|30|90`.
 */
export function parseDashboardFilter(sp: Record<string, string | string[] | undefined>, today: string): DashboardFilter {
  let preset = one(sp.p) as PeriodPreset | undefined;
  const legacy = one(sp.d);
  if (!preset && legacy && ["7", "30", "90"].includes(legacy)) preset = `${legacy}d` as PeriodPreset;

  let from: string, to: string;
  const f = one(sp.from), t = one(sp.to);
  if (preset === "custom" && isDateKey(f) && isDateKey(t)) {
    [from, to] = f <= t ? [f, t] : [t, f];
    if (to > today) to = today;
    if (from > to) from = to;
    if (diffDays(from, to) + 1 > MAX_RANGE_DAYS) from = addDays(to, -(MAX_RANGE_DAYS - 1));
  } else {
    if (!preset || !PERIOD_PRESETS.some(([k]) => k === preset)) preset = DEFAULT_PRESET;
    [from, to] = presetRange(preset as Exclude<PeriodPreset, "custom">, today);
  }
  const days = diffDays(from, to) + 1;
  const label = preset === "custom"
    ? (from === to ? formatKey(from) : `${formatKey(from, from.slice(0, 4) !== to.slice(0, 4))} – ${formatKey(to)}`)
    : PERIOD_PRESETS.find(([k]) => k === preset)![1];

  const prio = one(sp.priority)?.toUpperCase();
  return {
    preset, fromKey: from, toKey: to, days, granularity: granularityFor(days), label,
    projectId: isId(one(sp.project)) ? one(sp.project)! : null,
    userId: isId(one(sp.user)) ? one(sp.user)! : null,
    priority: (PRIORITIES as readonly string[]).includes(prio ?? "") ? (prio as DashboardPriority) : null,
  };
}

/** Rentang pembanding (periode sebelumnya dengan panjang sama). */
export function previousRange(f: Pick<DashboardFilter, "fromKey" | "days">): [string, string] {
  return [addDays(f.fromKey, -f.days), addDays(f.fromKey, -1)];
}
