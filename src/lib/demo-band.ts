// Always-on demo band simulation: pure planning helpers (tested), used by /api/demo-band-tick.
// Fictional nurses only. The readings are model inputs; only the model decides stress.
import { SAMPLE_INTERVAL_MS, SIM_NURSES, showcaseMayElevate, showcaseSample, type ModelSampleOut, type SimNurse } from "@/lib/simulation";

export const STORY_CYCLE_MS = 30 * 60_000;
/** Without a tick for this long, the next tick starts a fresh run. */
export const STALE_RUN_MS = 5 * 60_000;
/** Most samples sent in one tick (150 s at 4 Hz), within the transport's 600-reading limit. */
export const MAX_BATCH = 600;
/** Gaps longer than this are not counted as time at a stress level. */
export const MAX_COUNTED_GAP_MS = 3 * 60_000;

/** Minutes (from, to) within each 30-minute story cycle when a nurse's inputs are elevated. */
const STORY: Record<string, [number, number][]> = {
  "N-001": [[2, 14]],   // Ayesha, ICU: a long stressful stretch
  "N-002": [[20, 24]],  // Rahim, Emergency: a short spike
  "N-004": [[16, 27]],  // Karim, Surgery
  // N-003 Fatema and N-005 Salma stay calm.
};

/** 0..1 elevation for a nurse at `msSinceCalibrated`, ramping over one minute each way. */
export function storyRamp(code: string, msSinceCalibrated: number): number {
  const windows = STORY[code];
  if (!windows || msSinceCalibrated < 0) return 0;
  const m = (msSinceCalibrated % STORY_CYCLE_MS) / 60_000;
  let r = 0;
  for (const [a, b] of windows) {
    if (m >= a && m < b) r = Math.max(r, Math.min(1, m - a, b - m));
  }
  return Math.max(0, Math.min(1, r));
}

export interface RunState {
  runStartedAt: number;
  sentThrough: number;
  calibratedAt: number | null;
  rest?: { startedAt: number; until: number };
  /** Demo "Raise stress": inputs ramp to full elevation for this window, then fade over a minute. */
  boost?: { startedAt: number; until: number };
}

const validWindow = (w?: { startedAt: number; until: number }) =>
  !!w && Number.isFinite(w.startedAt) && Number.isFinite(w.until) && w.until >= w.startedAt;

/** 0..1 elevation from a demo "Raise stress" command: one-minute ramp in, one-minute fade out. */
export function boostRamp(boost: RunState["boost"], at: number): number {
  if (!validWindow(boost) || at < boost!.startedAt) return 0;
  const up = Math.min(1, (at - boost!.startedAt) / 60_000);
  if (at < boost!.until) return up;
  const peak = Math.min(1, (boost!.until - boost!.startedAt) / 60_000);
  return Math.max(0, peak * (1 - (at - boost!.until) / 60_000));
}

/**
 * Demo-only input elevation: the story, raised by any "Raise stress" command, then settled by
 * rest over five minutes and blended back over five minutes after rest. Never changes model outputs.
 */
export function recoveryRamp(code: string, run: RunState, at: number): number {
  if (run.calibratedAt == null) return 0;
  const base = (t: number) => Math.max(storyRamp(code, t - run.calibratedAt!), boostRamp(run.boost, t));
  const rest = run.rest;
  if (!validWindow(rest) || at < rest!.startedAt) return base(at);
  // A boost started after the rest ended overrides the slow return from rest.
  if (validWindow(run.boost) && run.boost!.startedAt >= rest!.until && at >= run.boost!.startedAt) return base(at);
  const duration = 5 * 60_000;
  const resting = (t: number) => base(rest!.startedAt) * Math.max(0, 1 - (t - rest!.startedAt) / duration);
  if (at <= rest!.until) return resting(at);
  const progress = Math.min(1, (at - rest!.until) / duration);
  return resting(rest!.until) * (1 - progress) + base(at) * progress;
}

/** Next batch of 4 Hz samples after the acknowledged watermark, up to `now`. */
export function planBatch(nurse: SimNurse, run: RunState, now: number): ModelSampleOut[] {
  const out: ModelSampleOut[] = [];
  for (let t = run.sentThrough + SAMPLE_INTERVAL_MS; t <= now && out.length < MAX_BATCH; t += SAMPLE_INTERVAL_MS) {
    const ramp = recoveryRamp(nurse.code, run, t);
    // showcaseSample ramps from `elevatedAt`; place it so the ramp equals our story value.
    const elevatedAt = ramp > 0 ? t - ramp * 60_000 : null;
    out.push(showcaseSample(nurse, new Date(t), run.runStartedAt, elevatedAt));
  }
  return out;
}

/** True once the model has acknowledged the baseline and reports calibration complete. */
export function calibrationDone(run: RunState, calibrationStatus: string | null, calibrationMs: number | null): boolean {
  return showcaseMayElevate(run.runStartedAt, run.sentThrough, calibrationStatus, calibrationMs);
}

export type Level = "normal" | "moderate" | "high";
export interface Minutes { date: string | null; normal: number; moderate: number; high: number }

/** Adds the time since the previous result to the previous level, per calendar day (UTC). */
export function addMinutes(m: Minutes, prevLevel: Level | null, prevAt: number | null, now: number): Minutes {
  const date = new Date(now).toISOString().slice(0, 10);
  const base = m.date === date ? { ...m } : { date, normal: 0, moderate: 0, high: 0 };
  if (prevLevel && prevAt != null && m.date === date) {
    const gap = now - prevAt;
    if (gap > 0 && gap <= MAX_COUNTED_GAP_MS) base[prevLevel] += gap / 60_000;
  }
  return base;
}

export function newSubjectId(code: string, rand: () => number = Math.random): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let key = "";
  for (let i = 0; i < 10; i++) key += alphabet[Math.floor(rand() * alphabet.length)];
  return `${code}-${key}`;
}

export function demoNurse(code: string): SimNurse | undefined {
  return SIM_NURSES.find((n) => n.code === code);
}
