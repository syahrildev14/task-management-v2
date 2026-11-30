import { describe, expect, it } from "vitest";
import { BusinessHoursCalculator, DEFAULT_WEEK, localTimeToUtc } from "@/server/domain/business-hours";

const TZ = "Asia/Jakarta";
const calc = new BusinessHoursCalculator([{ effectiveFrom: "2020-01-01", timezone: TZ, days: DEFAULT_WEEK }], ["2026-12-25"]);
const at = (d: string, hm: string) => localTimeToUtc(d, hm, TZ);

describe("BusinessHoursCalculator", () => {
  it("kapasitas hari kerja = 8 jam (08-17 dikurangi istirahat 1 jam)", () => {
    expect(calc.capacityMinutes("2026-12-01")).toBe(480); // Selasa
  });

  it("weekend dan hari libur tidak dihitung", () => {
    expect(calc.capacityMinutes("2026-12-05")).toBe(0); // Sabtu
    expect(calc.capacityMinutes("2026-12-06")).toBe(0); // Minggu
    expect(calc.capacityMinutes("2026-12-25")).toBe(0); // libur
    expect(calc.overlapMinutes(at("2026-12-05", "09:00"), at("2026-12-05", "15:00"))).toBe(0);
  });

  it("kerja 16:00-19:00 hanya dihitung sampai 17:00 (contoh spesifikasi)", () => {
    expect(calc.overlapMinutes(at("2026-12-01", "16:00"), at("2026-12-01", "19:00"))).toBe(60);
  });

  it("istirahat siang tidak dihitung", () => {
    expect(calc.overlapMinutes(at("2026-12-01", "11:00"), at("2026-12-01", "14:00"))).toBe(120);
  });

  it("segmen lintas akhir pekan (Jumat sore -> Senin pagi) hanya menghitung jam kerja", () => {
    // Jumat 4 Des 16:00 -> Senin 7 Des 09:00 = 60 (Jumat) + 60 (Senin)
    expect(calc.overlapMinutes(at("2026-12-04", "16:00"), at("2026-12-07", "09:00"))).toBe(120);
  });

  it("versi jadwal baru hanya berlaku sejak effectiveFrom (versioned)", () => {
    const v2 = new BusinessHoursCalculator([
      { effectiveFrom: "2020-01-01", timezone: TZ, days: DEFAULT_WEEK },
      { effectiveFrom: "2026-12-07", timezone: TZ, days: DEFAULT_WEEK.map((d) => ({ ...d, end: "16:00" })) },
    ]);
    expect(v2.capacityMinutes("2026-12-04")).toBe(480);
    expect(v2.capacityMinutes("2026-12-07")).toBe(420);
  });

  it("hari kerja berikutnya melewati libur dan weekend", () => {
    expect(calc.nextWorkdayOnOrAfter("2026-12-25")).toBe("2026-12-28");
    expect(calc.workdaysBetween("2026-12-21", "2026-12-27")).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
  });

  it("segmen terbuka dihitung sampai 'now'", () => {
    const n = calc.sumSegmentsMinutes([{ startedAt: at("2026-12-01", "08:00"), endedAt: null }], at("2026-12-01", "10:30"));
    expect(n).toBe(150);
  });
});
