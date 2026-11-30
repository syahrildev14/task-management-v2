/**
 * ==========================================================
 * MODUL       : src/server/domain/business-hours.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : BusinessHoursCalculator — menghitung menit kerja yang jatuh DI DALAM jendela kerja
 *               (jadwal versioned + hari libur + istirahat), serta kapasitas harian.
 * DIPANGGIL   : time-tracking.service.ts (actual minutes), workload.service.ts (kapasitas),
 *               automation.service.ts (hari kerja berikutnya), test business-hours
 * MEMANGGIL   : @date-fns/tz (konversi jam lokal <-> UTC)
 * DATA MASUK  : versi jadwal (work_schedule_versions.days), daftar tanggal libur "yyyy-MM-dd"
 * DATA KELUAR : menit (integer) / jendela waktu UTC
 * RISIKO      : Salah hitung = actual_minutes & KPI salah untuk SELURUH task (dibekukan saat approve).
 * ==========================================================
 */
import { TZDate } from "@date-fns/tz";
import { addDays, format } from "date-fns";

export type TimeRange = { start: string; end: string }; // "HH:mm" waktu lokal
export type DayRule = { weekday: number; start: string; end: string; breaks?: TimeRange[] };
export type ScheduleVersionData = {
  /** Tanggal lokal "yyyy-MM-dd" mulai berlaku. */
  effectiveFrom: string;
  timezone: string;
  days: DayRule[];
};
export type Window = { start: Date; end: Date };

const MS_PER_MIN = 60_000;

function parseHm(hm: string): [number, number] {
  const [h, m] = hm.split(":").map(Number);
  return [h, m];
}

/** Ubah Date (@db.Date dari Prisma, UTC midnight) ke "yyyy-MM-dd" tanpa geser zona waktu. */
export function dateOnlyKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Tanggal lokal "yyyy-MM-dd" dari instant UTC di zona tertentu. */
export function localDateKey(instant: Date, tz: string): string {
  return format(new TZDate(instant.getTime(), tz), "yyyy-MM-dd");
}

/** Hari dalam seminggu (0=Minggu) dari "yyyy-MM-dd". Dihitung di UTC agar bebas zona waktu. */
export function weekdayOf(dateKey: string): number {
  return new Date(dateKey + "T00:00:00Z").getUTCDay();
}

export function addDaysKey(dateKey: string, n: number): string {
  return dateOnlyKey(addDays(new Date(dateKey + "T00:00:00Z"), n));
}

/** Instant UTC untuk jam lokal "HH:mm" pada tanggal lokal tertentu di zona tz. */
export function localTimeToUtc(dateKey: string, hm: string, tz: string): Date {
  const [y, mo, d] = dateKey.split("-").map(Number);
  const [h, m] = parseHm(hm);
  return new Date(new TZDate(y, mo - 1, d, h, m, 0, 0, tz).getTime());
}

/** Default organisasi: Senin–Jumat 08:00–17:00, istirahat 12:00–13:00 (spesifikasi §9). */
export const DEFAULT_WEEK: DayRule[] = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  start: "08:00",
  end: "17:00",
  breaks: [{ start: "12:00", end: "13:00" }],
}));

export class BusinessHoursCalculator {
  private readonly versions: ScheduleVersionData[];
  private readonly holidays: Set<string>;
  private readonly cache = new Map<string, Window[]>();

  /**
   * @param versions  seluruh versi jadwal yang relevan (urutan bebas; diurutkan di sini)
   * @param holidays  tanggal libur lokal "yyyy-MM-dd"
   * @param fallbackTz zona waktu bila belum ada versi (default Asia/Jakarta)
   */
  constructor(versions: ScheduleVersionData[], holidays: Iterable<string> = [], private readonly fallbackTz = "Asia/Jakarta") {
    this.versions = [...versions].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    this.holidays = new Set(holidays);
  }

  get timezone(): string {
    return this.versions.at(-1)?.timezone ?? this.fallbackTz;
  }

  /**
   * ATURAN versioning: versi yang berlaku = effectiveFrom terbesar yang <= tanggal.
   * Tanggal sebelum versi pertama memakai versi pertama (data lama tetap terhitung, tidak nol).
   */
  versionFor(dateKey: string): ScheduleVersionData | null {
    if (this.versions.length === 0) return null;
    let chosen = this.versions[0];
    for (const v of this.versions) if (v.effectiveFrom <= dateKey) chosen = v;
    return chosen;
  }

  isHoliday(dateKey: string): boolean {
    return this.holidays.has(dateKey);
  }

  /** Jendela kerja (UTC) untuk satu tanggal lokal, sudah dikurangi istirahat. Kosong = libur. */
  windowsFor(dateKey: string): Window[] {
    const hit = this.cache.get(dateKey);
    if (hit) return hit;
    const result: Window[] = [];
    const v = this.versionFor(dateKey);
    if (v && !this.isHoliday(dateKey)) {
      const rule = v.days.find((d) => d.weekday === weekdayOf(dateKey));
      if (rule) {
        const dayStart = localTimeToUtc(dateKey, rule.start, v.timezone);
        const dayEnd = localTimeToUtc(dateKey, rule.end, v.timezone);
        let pieces: Window[] = dayEnd > dayStart ? [{ start: dayStart, end: dayEnd }] : [];
        for (const br of rule.breaks ?? []) {
          const bs = localTimeToUtc(dateKey, br.start, v.timezone);
          const be = localTimeToUtc(dateKey, br.end, v.timezone);
          pieces = pieces.flatMap((p) => subtract(p, { start: bs, end: be }));
        }
        result.push(...pieces);
      }
    }
    this.cache.set(dateKey, result);
    return result;
  }

  isWorkday(dateKey: string): boolean {
    return this.windowsFor(dateKey).length > 0;
  }

  /** Kapasitas menit kerja pada tanggal lokal tsb (0 bila libur/akhir pekan). */
  capacityMinutes(dateKey: string): number {
    return Math.round(this.windowsFor(dateKey).reduce((s, w) => s + (w.end.getTime() - w.start.getTime()), 0) / MS_PER_MIN);
  }

  /**
   * Milidetik dari rentang [start,end] yang beririsan dengan jendela kerja.
   * Contoh spesifikasi: kerja 16:00–19:00 pada jadwal 08–17 -> hanya 60 menit dihitung.
   */
  overlapMs(start: Date, end: Date): number {
    if (end <= start) return 0;
    const tz = this.timezone;
    let key = localDateKey(start, tz);
    const lastKey = localDateKey(end, tz);
    let total = 0;
    // GUARD: batas 3700 hari (~10 tahun) mencegah loop tak berujung bila data tanggal rusak.
    for (let i = 0; i < 3700 && key <= lastKey; i++, key = addDaysKey(key, 1)) {
      for (const w of this.windowsFor(key)) {
        const s = Math.max(w.start.getTime(), start.getTime());
        const e = Math.min(w.end.getTime(), end.getTime());
        if (e > s) total += e - s;
      }
    }
    return total;
  }

  overlapMinutes(start: Date, end: Date): number {
    return Math.floor(this.overlapMs(start, end) / MS_PER_MIN);
  }

  /** Jumlah menit kerja dari kumpulan segmen. Pembulatan dilakukan SEKALI di akhir agar tidak bias. */
  sumSegmentsMinutes(segments: { startedAt: Date; endedAt: Date | null }[], now: Date = new Date()): number {
    const ms = segments.reduce((s, seg) => s + this.overlapMs(seg.startedAt, seg.endedAt ?? now), 0);
    return Math.floor(ms / MS_PER_MIN);
  }

  /** Daftar tanggal kerja dalam [fromKey, toKey] inklusif. */
  workdaysBetween(fromKey: string, toKey: string): string[] {
    const out: string[] = [];
    for (let k = fromKey, i = 0; k <= toKey && i < 3700; k = addDaysKey(k, 1), i++) if (this.isWorkday(k)) out.push(k);
    return out;
  }

  /** Hari kerja berikutnya yang >= dateKey (dipakai holiday shift automation). */
  nextWorkdayOnOrAfter(dateKey: string): string {
    let k = dateKey;
    // GUARD: 366 hari — jadwal tanpa hari kerja sama sekali tidak boleh membuat loop tak berujung.
    for (let i = 0; i < 366; i++, k = addDaysKey(k, 1)) if (this.isWorkday(k)) return k;
    return dateKey;
  }

  /** Akhir jam kerja pada tanggal tsb (dipakai sebagai default jam deadline). */
  endOfWorkday(dateKey: string): Date {
    const w = this.windowsFor(dateKey);
    if (w.length) return w[w.length - 1].end;
    return localTimeToUtc(dateKey, "17:00", this.timezone);
  }
}

function subtract(a: Window, b: Window): Window[] {
  if (b.end <= a.start || b.start >= a.end) return [a];
  const out: Window[] = [];
  if (b.start > a.start) out.push({ start: a.start, end: b.start });
  if (b.end < a.end) out.push({ start: b.end, end: a.end });
  return out;
}
