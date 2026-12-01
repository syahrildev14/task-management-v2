import { describe, expect, it } from "vitest";
import { bucketKey, bucketLabel, granularityFor, parseDashboardFilter, previousRange } from "@/lib/dashboard-filter";

const T = "2026-12-01"; // Selasa
const r = (sp: Record<string, string>, today = T) => { const f = parseDashboardFilter(sp, today); return [f.fromKey, f.toKey, f.days]; };

describe("Filter periode dashboard", () => {
  it("preset menghasilkan rentang tanggal yang benar (inklusif)", () => {
    expect(r({ p: "today" })).toEqual([T, T, 1]);
    expect(r({ p: "yesterday" })).toEqual(["2026-11-30", "2026-11-30", 1]);
    expect(r({ p: "7d" })).toEqual(["2026-11-25", T, 7]);
    expect(r({ p: "30d" })).toEqual(["2026-11-02", T, 30]);
    expect(r({ p: "90d" })).toEqual(["2026-09-03", T, 90]);
    expect(r({ p: "this_week" })).toEqual(["2026-11-30", T, 2]); // minggu mulai Senin
    expect(r({ p: "last_week" })).toEqual(["2026-11-23", "2026-11-29", 7]);
    expect(r({ p: "this_month" })).toEqual([T, T, 1]);
    expect(r({ p: "last_month" })).toEqual(["2026-11-01", "2026-11-30", 30]);
    expect(r({ p: "this_quarter" })).toEqual(["2026-10-01", T, 62]);
    expect(r({ p: "this_year" })).toEqual(["2026-01-01", T, 335]);
    expect(r({ p: "12m" })).toEqual(["2025-12-02", T, 365]);
    expect(r({ p: "last_month" }, "2026-03-31")).toEqual(["2026-02-01", "2026-02-28", 28]);
    expect(r({ p: "this_week" }, "2026-11-29")).toEqual(["2026-11-23", "2026-11-29", 7]); // Minggu
  });

  it("default 30 hari; URL lama ?d=7|90 tetap didukung", () => {
    expect(parseDashboardFilter({}, T).preset).toBe("30d");
    expect(parseDashboardFilter({ d: "7" }, T).preset).toBe("7d");
    expect(parseDashboardFilter({ d: "90" }, T).preset).toBe("90d");
    expect(parseDashboardFilter({ d: "45" }, T).preset).toBe("30d");
  });

  it("rentang custom: ditukar bila terbalik, dipotong di hari ini & maks. 366 hari, tanggal invalid → default", () => {
    expect(r({ p: "custom", from: "2026-11-10", to: "2026-11-01" })).toEqual(["2026-11-01", "2026-11-10", 10]);
    expect(r({ p: "custom", from: "2026-11-20", to: "2027-05-01" })).toEqual(["2026-11-20", T, 12]);
    expect(r({ p: "custom", from: "2020-01-01", to: "2026-12-01" })).toEqual(["2025-12-01", T, 366]);
    expect(r({ p: "custom", from: "2026-02-30", to: "2026-03-01" })).toEqual(["2026-11-02", T, 30]);
    expect(parseDashboardFilter({ p: "custom", from: "2026-11-01", to: "2026-11-30" }, T).label).toBe("1 Nov – 30 Nov 2026");
  });

  it("project/member/prioritas divalidasi; nilai liar dibuang", () => {
    const ok = parseDashboardFilter({ project: "cmx2pwkdf0030s0uowp4vuj29", user: "cmx0ouop2001chsuo5hq6vbn2", priority: "high" }, T);
    expect([ok.projectId, ok.userId, ok.priority]).toEqual(["cmx2pwkdf0030s0uowp4vuj29", "cmx0ouop2001chsuo5hq6vbn2", "HIGH"]);
    const bad = parseDashboardFilter({ project: "x' OR 1=1", user: "../etc", priority: "SUPER" }, T);
    expect([bad.projectId, bad.userId, bad.priority]).toEqual([null, null, null]);
  });

  it("granularitas grafik & ember mingguan/bulanan", () => {
    expect([granularityFor(30), granularityFor(62), granularityFor(90), granularityFor(365)]).toEqual(["day", "day", "week", "month"]);
    expect(bucketKey("2026-12-03", "week")).toBe("2026-11-30");
    expect(bucketKey("2026-12-03", "month")).toBe("2026-12-01");
    expect(bucketLabel("2026-11-30", "week")).toBe("Mg 30/11");
    expect(bucketLabel("2026-12-01", "month")).toBe("Des 26");
    expect(previousRange({ fromKey: "2026-11-01", days: 30 })).toEqual(["2026-10-02", "2026-10-31"]);
  });
});
