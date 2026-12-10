import { describe, expect, it } from "vitest";
import { addMinutes, calibrationDone, MAX_BATCH, newSubjectId, planBatch, storyRamp } from "@/lib/demo-band";
import { SIM_NURSES, isDemoSubjectId } from "@/lib/simulation";

const ayesha = SIM_NURSES[0]!;
const T0 = Date.parse("2026-12-10T08:00:00Z");

describe("demo band story", () => {
  it("elevates only inside the nurse's window and ramps over a minute", () => {
    expect(storyRamp("N-001", 60_000)).toBe(0);
    expect(storyRamp("N-001", 2.5 * 60_000)).toBeCloseTo(0.5);
    expect(storyRamp("N-001", 8 * 60_000)).toBe(1);
    expect(storyRamp("N-001", 20 * 60_000)).toBe(0);
    expect(storyRamp("N-003", 8 * 60_000)).toBe(0);
    expect(storyRamp("N-001", 30 * 60_000 + 8 * 60_000)).toBe(1); // repeats every 30 min
  });
});

describe("planBatch", () => {
  it("continues strictly after the acknowledged watermark at 4 Hz", () => {
    const b = planBatch(ayesha, { runStartedAt: T0, sentThrough: T0, calibratedAt: null }, T0 + 60_000);
    expect(b).toHaveLength(240);
    expect(Date.parse(b[0]!.timestamp)).toBe(T0 + 250);
    expect(Date.parse(b.at(-1)!.timestamp)).toBe(T0 + 60_000);
  });
  it("caps one batch at the transport limit", () => {
    expect(planBatch(ayesha, { runStartedAt: T0, sentThrough: T0, calibratedAt: null }, T0 + 10 * 60_000)).toHaveLength(MAX_BATCH);
  });
  it("sends calm baseline inputs until calibration is done", () => {
    const calm = planBatch(ayesha, { runStartedAt: T0, sentThrough: T0 + 8 * 60_000, calibratedAt: null }, T0 + 9 * 60_000);
    const story = planBatch(ayesha, { runStartedAt: T0, sentThrough: T0 + 8 * 60_000, calibratedAt: T0 }, T0 + 9 * 60_000);
    const avg = (xs: { hr: number }[]) => xs.reduce((s, x) => s + x.hr, 0) / xs.length;
    expect(avg(story) - avg(calm)).toBeGreaterThan(15);
  });
  it("needs both baseline time and the model's completed-calibration status", () => {
    const run = { runStartedAt: T0, sentThrough: T0 + 10 * 60_000, calibratedAt: null };
    expect(calibrationDone(run, "active", 5 * 60_000)).toBe(true);
    expect(calibrationDone(run, "calibrating", 5 * 60_000)).toBe(false);
    expect(calibrationDone(run, "active", null)).toBe(false);
    expect(calibrationDone({ ...run, sentThrough: T0 + 60_000 }, "active", 5 * 60_000)).toBe(false);
  });
});

describe("addMinutes", () => {
  const empty = { date: "2026-12-10", normal: 0, moderate: 0, high: 0 };
  it("adds time since the previous result to the previous level", () => {
    expect(addMinutes(empty, "high", T0, T0 + 60_000).high).toBe(1);
  });
  it("ignores long gaps and starts a new day fresh", () => {
    expect(addMinutes(empty, "high", T0, T0 + 10 * 60_000).high).toBe(0);
    const next = addMinutes({ ...empty, high: 30 }, "high", T0, Date.parse("2026-12-11T00:00:30Z"));
    expect(next).toEqual({ date: "2026-12-11", normal: 0, moderate: 0, high: 0 });
  });
});

it("new subject IDs are valid demo subjects", () => {
  expect(isDemoSubjectId(newSubjectId("N-004"))).toBe(true);
});
