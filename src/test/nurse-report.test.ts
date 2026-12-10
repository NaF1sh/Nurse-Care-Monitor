import { describe, expect, it } from "vitest";
import { buildReport, demoRecords, presetRange, type DailyRecord } from "@/lib/nurse-report";

const NOW = Date.UTC(2026, 11, 10, 12);
const base = (date: string, over: Partial<DailyRecord> = {}): DailyRecord => ({
  date, hours: 8, overtimeHours: 0, patients: 5, highAcuityPatients: 1, tasksDone: 12, heavyTasks: 2, helpAccepted: 1, helpDeclined: 0,
  requestsOnTime: 9, requestsLate: 1, missedRounds: 0, patientThumbsUp: 9, patientThumbsDown: 0,
  minutesGreen: 400, minutesAmber: 80, minutesRed: 0, missedBreaks: 0, timesProtected: 0, sosEvents: 0, ...over,
});
const args = (records: DailyRecord[], consent = true) => ({
  nurseName: "N", ward: "ICU", records, wardHeavyPerShift: 2, range: { from: "2026-12-01", to: "2026-12-07" }, kind: "manual" as const, generatedBy: "Charge nurse", consentToShareFlag: consent, now: NOW,
});

describe("buildReport", () => {
  it("only counts days inside the range", () => {
    const r = buildReport(args([base("2026-11-30"), base("2026-12-01"), base("2026-12-07"), base("2026-12-08")]));
    expect(r.duty.shifts).toBe(2);
  });

  it("compares heavy work with the ward average", () => {
    const r = buildReport(args([base("2026-12-01", { heavyTasks: 3 }), base("2026-12-02", { heavyTasks: 3 })]));
    expect(r.duty.heavyVsWard).toBeCloseTo(1.5);
    expect(r.summary).toMatch(/50% more heavy work/);
  });

  it("flags consecutive red shifts to managers only with consent", () => {
    const red = { minutesGreen: 100, minutesAmber: 100, minutesRed: 280 };
    const recs = [base("2026-12-01", red), base("2026-12-02", red), base("2026-12-03", red)];
    expect(buildReport(args(recs)).wellbeing.redShiftStreak).toBe(3);
    expect(buildReport(args(recs, true)).managerFlag).not.toBeNull();
    expect(buildReport(args(recs, false)).managerFlag).toBeNull();
  });

  it("handles a period with no shifts", () => {
    expect(buildReport(args([])).summary).toBe("No shifts recorded in this period.");
  });
});

describe("presetRange and demo data", () => {
  it("weekly covers the 7 days before today", () => expect(presetRange("weekly", NOW)).toEqual({ from: "2026-12-03", to: "2026-12-09" }));
  it("demo records are repeatable", () => expect(demoRecords("a", 0.5, NOW)).toEqual(demoRecords("a", 0.5, NOW)));
  it("a heavier demo nurse has more red time", () => {
    const red = (l: number) => demoRecords("x", l, NOW).reduce((s, d) => s + d.minutesRed, 0);
    expect(red(0.9)).toBeGreaterThan(red(0.3));
  });
});
