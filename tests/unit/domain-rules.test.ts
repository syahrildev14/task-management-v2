import { describe, expect, it } from "vitest";
import { decideTransition, type TransitionFacts } from "@/server/domain/task-lifecycle";
import { computeTaskKpi, isOnTime } from "@/server/domain/kpi";
import { BusinessHoursCalculator, DEFAULT_WEEK, localTimeToUtc } from "@/server/domain/business-hours";
import { computeMemberWorkload, rankCandidates, remainingShare, type OpenAssignment } from "@/server/domain/workload";
import { occurrencesBetween, type RecurrenceRule } from "@/server/domain/recurrence";

const base: TransitionFacts = {
  status: "TODO",
  isActorAssignee: true,
  actorHasOpenSegment: false,
  otherOpenSegments: 0,
  checklistTotal: 0,
  checklistDone: 0,
  canApprove: false,
  canAdminister: false,
};

describe("Lifecycle rules", () => {
  it("TODO -> MULAI -> AKTIF membuka segmen", () => {
    expect(decideTransition("START", base)).toEqual({ ok: true, to: "DIKERJAKAN_AKTIF", segmentOp: "OPEN_ACTOR" });
  });
  it("non-assignee tidak bisa MULAI", () => {
    expect(decideTransition("START", { ...base, isActorAssignee: false }).ok).toBe(false);
  });
  it("HOLD menutup segmen pelaku -> JEDA", () => {
    const r = decideTransition("HOLD", { ...base, status: "DIKERJAKAN_AKTIF", actorHasOpenSegment: true });
    expect(r).toEqual({ ok: true, to: "DIKERJAKAN_JEDA", segmentOp: "CLOSE_ACTOR" });
  });
  it("HOLD multi-assignee tetap AKTIF bila assignee lain masih bekerja", () => {
    const r = decideTransition("HOLD", { ...base, status: "DIKERJAKAN_AKTIF", actorHasOpenSegment: true, otherOpenSegments: 1 });
    expect(r.ok && r.to).toBe("DIKERJAKAN_AKTIF");
  });
  it("LANJUT dari JEDA -> AKTIF", () => {
    expect(decideTransition("RESUME", { ...base, status: "DIKERJAKAN_JEDA" })).toMatchObject({ ok: true, to: "DIKERJAKAN_AKTIF" });
  });
  it("SUBMIT ditolak bila checklist belum lengkap; checklist kosong boleh", () => {
    expect(decideTransition("SUBMIT", { ...base, status: "DIKERJAKAN_AKTIF", checklistTotal: 2, checklistDone: 1 }).ok).toBe(false);
    expect(decideTransition("SUBMIT", { ...base, status: "DIKERJAKAN_AKTIF" })).toMatchObject({ ok: true, to: "REVIEW", segmentOp: "CLOSE_ALL" });
    expect(decideTransition("SUBMIT", { ...base, status: "DIKERJAKAN_JEDA", checklistTotal: 2, checklistDone: 2 }).ok).toBe(true);
  });
  it("REVIEW tidak bisa diubah kecuali APPROVE/REJECT", () => {
    const f = { ...base, status: "REVIEW" as const, canApprove: true, canAdminister: true };
    for (const a of ["START", "HOLD", "RESUME", "SUBMIT", "ADMIN_PAUSE", "ADMIN_RESET"] as const) expect(decideTransition(a, f).ok).toBe(false);
    expect(decideTransition("APPROVE", f)).toMatchObject({ ok: true, to: "SELESAI" });
    expect(decideTransition("REJECT", f)).toMatchObject({ ok: true, to: "TODO" });
  });
  it("tidak bisa melompat TODO -> REVIEW / SELESAI", () => {
    expect(decideTransition("SUBMIT", base).ok).toBe(false);
    expect(decideTransition("APPROVE", { ...base, canApprove: true }).ok).toBe(false);
  });
  it("SELESAI permanen", () => {
    const f = { ...base, status: "SELESAI" as const, canApprove: true, canAdminister: true };
    for (const a of ["START", "HOLD", "RESUME", "SUBMIT", "APPROVE", "REJECT", "ADMIN_PAUSE", "ADMIN_RESET"] as const)
      expect(decideTransition(a, f).ok).toBe(false);
  });
});

describe("KPI", () => {
  const approvedAt = new Date("2026-12-04T10:00:00Z");
  it("on-time memakai submitted_at dan original_due_date", () => {
    expect(isOnTime({ submittedAt: new Date("2026-12-03T00:00:00Z"), approvedAt, dueDate: new Date("2026-12-10T00:00:00Z"), originalDueDate: new Date("2026-12-02T00:00:00Z") })).toBe(false);
    expect(isOnTime({ submittedAt: null, approvedAt, dueDate: new Date("2026-12-05T00:00:00Z"), originalDueDate: null })).toBe(true);
  });
  it("poin penuh per assignee, efisiensi actual <= estimasi", () => {
    const r = computeTaskKpi({ priority: "HIGH", submittedAt: approvedAt, approvedAt, dueDate: null, originalDueDate: null, estimatedMinutes: 60, actualMinutes: 50, qualityRating: 5, rejectionCount: 0 });
    expect(r).toMatchObject({ onTime: true, efficient: true, points: 12.5, score: 100 });
  });
});

describe("Workload", () => {
  const TZ = "Asia/Jakarta";
  const calc = new BusinessHoursCalculator([{ effectiveFrom: "2020-01-01", timezone: TZ, days: DEFAULT_WEEK }]);
  const now = localTimeToUtc("2026-12-01", "08:00", TZ); // Selasa
  const mk = (p: Partial<OpenAssignment>): OpenAssignment => ({
    taskId: "t", code: "T", title: "x", status: "TODO", priority: "NORMAL", estimatedMinutes: 480, assigneeCount: 1,
    actualMinutesByUser: 0, startDate: null, dueDate: null, lastActivityAt: null, ...p,
  });

  it("estimasi multi-assignee dibagi rata", () => {
    expect(remainingShare(mk({ estimatedMinutes: 600, assigneeCount: 2, actualMinutesByUser: 100 }))).toBe(200);
  });
  it("beban disebar ke hari kerja sampai deadline dan dihitung dalam menit", () => {
    const w = computeMemberWorkload([mk({ estimatedMinutes: 960, dueDate: localTimeToUtc("2026-12-02", "17:00", TZ) })], calc, { now, horizonDays: 7 });
    expect(w.days[0]).toMatchObject({ date: "2026-12-01", capacity: 480, load: 480 });
    expect(w.days[1].load).toBe(480);
    expect(w.utilization).toBeCloseTo(960 / (480 * 5));
  });
  it("task overdue dibebankan ke hari ini dan terhitung overdue", () => {
    const w = computeMemberWorkload([mk({ estimatedMinutes: 600, dueDate: localTimeToUtc("2026-11-30", "17:00", TZ) })], calc, { now, horizonDays: 1 });
    expect(w.overdueCount).toBe(1);
    expect(w.days[0].load).toBe(600);
    expect(w.utilization).toBeGreaterThan(1);
  });
  it("rekomendasi memilih member dengan kapasitas lebih besar", () => {
    const free = computeMemberWorkload([], calc, { now, horizonDays: 5 });
    const busy = computeMemberWorkload([mk({ estimatedMinutes: 2400, dueDate: localTimeToUtc("2026-12-07", "17:00", TZ) })], calc, { now, horizonDays: 5 });
    const r = rankCandidates([
      { userId: "busy", name: "Busy", workload: busy, windowCapacity: busy.totalCapacity, windowLoad: busy.totalLoad, skillLevel: null, onTimeRate: null, isAvailableToday: true },
      { userId: "free", name: "Free", workload: free, windowCapacity: free.totalCapacity, windowLoad: free.totalLoad, skillLevel: null, onTimeRate: null, isAvailableToday: true },
    ], 240);
    expect(r[0].userId).toBe("free");
    expect(r[0].reasons.length).toBeGreaterThan(0);
  });
});

describe("Recurrence", () => {
  const calc = new BusinessHoursCalculator([{ effectiveFrom: "2020-01-01", timezone: "Asia/Jakarta", days: DEFAULT_WEEK }], ["2026-12-25"]);
  const rule: RecurrenceRule = { strategy: "TIME_BASED", frequency: "DAILY", intervalDays: null, weekdays: null, monthDays: null, startDate: "2026-12-21", endDate: null, holidayPolicy: "SHIFT_NEXT_WORKDAY" };
  it("holiday shift: periodKey tetap tanggal asli, jadwal bergeser", () => {
    const occ = occurrencesBetween(rule, "2026-12-24", "2026-12-26", calc);
    expect(occ).toEqual([
      { periodKey: "2026-12-24", scheduledDate: "2026-12-24" },
      { periodKey: "2026-12-25", scheduledDate: "2026-12-28" },
      { periodKey: "2026-12-26", scheduledDate: "2026-12-28" },
    ]);
  });
  it("SKIP melewati hari non-kerja", () => {
    expect(occurrencesBetween({ ...rule, holidayPolicy: "SKIP" }, "2026-12-24", "2026-12-27", calc).map((o) => o.periodKey)).toEqual(["2026-12-24"]);
  });
  it("calendar anchored tanggal 31 jatuh di akhir bulan pendek", () => {
    const r: RecurrenceRule = { ...rule, strategy: "CALENDAR_ANCHORED", monthDays: [31], holidayPolicy: "NONE", startDate: "2026-01-01" };
    expect(occurrencesBetween(r, "2026-02-01", "2026-02-28", calc).map((o) => o.periodKey)).toEqual(["2026-02-28"]);
  });
});
