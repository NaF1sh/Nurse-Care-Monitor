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

// Recovery changes inputs, never labels, for every simulated band nurse.
describe('simulated recovery', () => {
  it('settles each nurse from their own current story value and returns smoothly', async () => {
    const { recoveryRamp } = await import('@/lib/demo-band');
    for (const nurse of SIM_NURSES) {
      const start = T0 + (nurse.code === 'N-002' ? 22 : nurse.code === 'N-004' ? 20 : 8) * 60_000;
      const run = { runStartedAt: T0, sentThrough: start, calibratedAt: T0, rest: { startedAt: start, until: start + 30 * 60_000 } };
      const initial = storyRamp(nurse.code, start - T0);
      expect(recoveryRamp(nurse.code, run, start)).toBe(initial);
      expect(recoveryRamp(nurse.code, run, start + 150000)).toBeCloseTo(initial / 2);
      expect(recoveryRamp(nurse.code, run, start + 300000)).toBe(0);
      expect(recoveryRamp(nurse.code, run, run.rest.until)).toBe(0);
      expect(recoveryRamp(nurse.code, run, run.rest.until + 300000)).toBe(storyRamp(nurse.code, run.rest.until + 300000 - T0));
      expect(recoveryRamp(nurse.code, { ...run, calibratedAt: null }, start)).toBe(0);
    }
  });
  it('does not alter past samples or reset calibration; early end is continuous', async () => {
    const { recoveryRamp } = await import('@/lib/demo-band');
    const rest = { startedAt: T0 + 8 * 60000, until: T0 + 9 * 60000 };
    const run = { runStartedAt: T0, sentThrough: T0, calibratedAt: T0, rest };
    expect(recoveryRamp('N-001', run, rest.startedAt - 1000)).toBe(1);
    expect(recoveryRamp('N-001', run, rest.until)).toBeCloseTo(0.8);
    expect(recoveryRamp('N-001', run, rest.until + 1)).toBeCloseTo(0.8, 4);
  });
});

describe("raise stress (demo)", () => {
  it("ramps a calm nurse to full elevation in a minute and fades after it ends", async () => {
    const { recoveryRamp } = await import("@/lib/demo-band");
    const start = T0 + 40 * 60_000; // minute 10 of a cycle: Salma's story is calm
    const run = { runStartedAt: T0, sentThrough: start, calibratedAt: T0, boost: { startedAt: start, until: start + 15 * 60_000 } };
    expect(recoveryRamp("N-005", run, start - 1000)).toBe(0);
    expect(recoveryRamp("N-005", run, start + 30_000)).toBeCloseTo(0.5);
    expect(recoveryRamp("N-005", run, start + 5 * 60_000)).toBe(1);
    expect(recoveryRamp("N-005", run, run.boost.until + 30_000)).toBeCloseTo(0.5);
    expect(recoveryRamp("N-005", run, run.boost.until + 60_000)).toBe(0);
  });
  it("rest settles a raised nurse back to her baseline over five minutes", async () => {
    const { recoveryRamp } = await import("@/lib/demo-band");
    const start = T0 + 40 * 60_000;
    const restAt = start + 5 * 60_000;
    const run = { runStartedAt: T0, sentThrough: start, calibratedAt: T0, boost: { startedAt: start, until: restAt }, rest: { startedAt: restAt, until: restAt + 30 * 60_000 } };
    expect(recoveryRamp("N-005", run, restAt)).toBe(1);
    expect(recoveryRamp("N-005", run, restAt + 150_000)).toBeCloseTo(0.5);
    expect(recoveryRamp("N-005", run, restAt + 5 * 60_000)).toBe(0);
  });
  it("a new boost after rest takes effect at once", async () => {
    const { recoveryRamp } = await import("@/lib/demo-band");
    const restAt = T0 + 40 * 60_000;
    const boostAt = restAt + 10 * 60_000;
    const run = { runStartedAt: T0, sentThrough: restAt, calibratedAt: T0, rest: { startedAt: restAt, until: boostAt }, boost: { startedAt: boostAt, until: boostAt + 15 * 60_000 } };
    expect(recoveryRamp("N-005", run, boostAt + 60_000)).toBe(1);
  });
});
