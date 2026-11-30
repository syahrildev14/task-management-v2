/**
 * ==========================================================
 * MODUL       : src/server/domain/recurrence.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Hitung periode kemunculan template berulang (pure) + period key anti-duplikat.
 * DIPANGGIL   : automation.service.ts, test automation
 * MEMANGGIL   : business-hours.ts (hari kerja untuk holiday shift)
 * DATA KELUAR : [{ periodKey, scheduledDate }] — periodKey = tanggal ASLI (sebelum digeser libur)
 *               sehingga pergeseran tidak pernah menghasilkan task kedua untuk periode yang sama.
 * RISIKO      : periodKey tidak stabil = task ganda setiap scheduler berjalan.
 * ==========================================================
 */
import type { AutomationStrategy, HolidayPolicy, RecurrenceFrequency } from "@/generated/prisma/enums";
import { addDaysKey, weekdayOf, type BusinessHoursCalculator } from "@/server/domain/business-hours";

export type RecurrenceRule = {
  strategy: AutomationStrategy;
  frequency: RecurrenceFrequency;
  intervalDays: number | null;
  weekdays: number[] | null;
  monthDays: number[] | null;
  startDate: string; // yyyy-MM-dd
  endDate: string | null;
  holidayPolicy: HolidayPolicy;
};

export type Occurrence = { periodKey: string; scheduledDate: string };

function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

function lastDayOfMonth(key: string) {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Apakah tanggal `key` adalah tanggal periode (sebelum kebijakan libur). */
export function matchesRule(rule: RecurrenceRule, key: string): boolean {
  if (key < rule.startDate) return false;
  if (rule.endDate && key > rule.endDate) return false;
  const dom = Number(key.slice(8, 10));
  const dow = weekdayOf(key);

  if (rule.strategy === "CALENDAR_ANCHORED") {
    // Dijangkar ke kalender: hari tertentu dalam minggu dan/atau tanggal tertentu dalam bulan.
    const byWeek = rule.weekdays?.length ? rule.weekdays.includes(dow) : false;
    const last = lastDayOfMonth(key);
    // Tanggal 31 pada bulan 30 hari -> dijalankan di hari terakhir bulan (tidak dilewati).
    const byMonth = rule.monthDays?.length ? rule.monthDays.some((d) => Math.min(d, last) === dom) : false;
    return byWeek || byMonth;
  }

  // TIME_BASED: interval dihitung dari startDate.
  const diff = daysBetween(rule.startDate, key);
  switch (rule.frequency) {
    case "DAILY":
      return true;
    case "WEEKLY":
      if (rule.weekdays?.length) return rule.weekdays.includes(dow);
      return diff % 7 === 0;
    case "MONTHLY": {
      const anchor = Number(rule.startDate.slice(8, 10));
      const days = rule.monthDays?.length ? rule.monthDays : [anchor];
      const last = lastDayOfMonth(key);
      return days.some((d) => Math.min(d, last) === dom);
    }
    case "CUSTOM_INTERVAL":
      return diff % Math.max(1, rule.intervalDays ?? 1) === 0;
  }
}

/**
 * Daftar kemunculan di [fromKey, toKey] untuk strategi TIME_BASED / CALENDAR_ANCHORED.
 * Kebijakan libur:
 *  - NONE: tetap pada tanggalnya.
 *  - SKIP: periode yang jatuh di hari non-kerja dilewati.
 *  - SHIFT_NEXT_WORKDAY: digeser ke hari kerja berikutnya (periodKey TETAP tanggal asli).
 */
export function occurrencesBetween(rule: RecurrenceRule, fromKey: string, toKey: string, calc: BusinessHoursCalculator): Occurrence[] {
  const out: Occurrence[] = [];
  // GUARD: maksimal 400 hari dipindai per run (catch-up dibatasi pemanggil).
  for (let k = fromKey, i = 0; k <= toKey && i < 400; k = addDaysKey(k, 1), i++) {
    if (!matchesRule(rule, k)) continue;
    if (calc.isWorkday(k) || rule.holidayPolicy === "NONE") out.push({ periodKey: k, scheduledDate: k });
    else if (rule.holidayPolicy === "SHIFT_NEXT_WORKDAY") out.push({ periodKey: k, scheduledDate: calc.nextWorkdayOnOrAfter(k) });
    // SKIP: tidak dimasukkan
  }
  return out;
}

/** Period key strategi COMPLETION_BASED: urutan siklus "C-0001". */
export function completionPeriodKey(sequence: number) {
  return `C-${String(sequence).padStart(4, "0")}`;
}
