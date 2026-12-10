/**
 * Capacity-based work assignment.
 *
 * Turns each nurse's latest stress estimate plus her current workload into a capacity score and
 * colour, recommends who should take a new task or help request, and rates the strain of a whole
 * ward. Pure functions only: no data access, so the rules are easy to test and explain.
 *
 * Privacy: callers show managers the colour, score and reasons only, never raw sensor values.
 * The charge nurse always makes the final decision; this only recommends.
 */
import type { StressLevel } from "./store";

export type CapacityColour = "green" | "amber" | "red" | "unknown";
export type StressTrend = "rising" | "steady" | "falling" | "unknown";
export type Priority = "routine" | "urgent";

export interface Workload {
  /** Patients currently assigned. */
  patients: number;
  /** Of those, high-acuity patients (count double). */
  highAcuity: number;
  /** Tasks accepted but not finished. */
  pendingTasks: number;
  /** Hours since the shift started. */
  hoursOnShift: number;
  /** Breaks missed this shift. */
  missedBreaks: number;
  /** Heavy tasks (admissions, codes, high-acuity help) already taken today: used for fairness. */
  heavyTasksToday: number;
}

export interface NurseState {
  id: string;
  name: string;
  ward: string;
  onDuty: boolean;
  stress: StressLevel;
  trend: StressTrend;
  /** Missing when no workload is recorded (e.g. live data without a roster): stress-only estimate. */
  workload?: Workload;
  skills?: string[];
  /** ISO time until which the recovery buffer protects this nurse, if any. */
  protectedUntil?: string | null;
  /** The nurse tapped "I'm ready", ending her recovery buffer early. */
  readyOverride?: boolean;
}

export interface Capacity {
  /** 0 = no capacity left, 100 = fully available. */
  score: number;
  colour: CapacityColour;
  /** How much the estimate is based on: both signals, stress only, workload only, or nothing. */
  basis: "stress_and_workload" | "stress_only" | "workload_only" | "none";
  reasons: string[];
}

/** Patients one nurse can safely hold before load is maxed out (high-acuity patients count double). */
export const SAFE_PATIENT_LOAD = 8;
/** Recovery buffer length after a red period or SOS. */
export const RECOVERY_BUFFER_MINUTES = 30;

const STRESS_LOAD: Record<StressLevel, number | null> = { normal: 0, moderate: 20, high: 45, unknown: null };

const clamp = (n: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));

/** Load points from workload, 0 to about 55. */
export function workloadLoad(w: Workload): { load: number; reasons: string[] } {
  const reasons: string[] = [];
  const weighted = w.patients + w.highAcuity; // high-acuity counts double
  const patientLoad = clamp((weighted / SAFE_PATIENT_LOAD) * 30, 0, 30);
  const taskLoad = clamp(w.pendingTasks * 3, 0, 12);
  const fatigue = clamp((w.hoursOnShift - 8) * 2, 0, 8);
  const breaks = clamp(w.missedBreaks * 4, 0, 8);
  if (weighted >= SAFE_PATIENT_LOAD) reasons.push(`${w.patients} patients (${w.highAcuity} high-acuity)`);
  if (w.pendingTasks >= 3) reasons.push(`${w.pendingTasks} tasks pending`);
  if (w.hoursOnShift > 8) reasons.push(`${Math.round(w.hoursOnShift)} hours on shift`);
  if (w.missedBreaks > 0) reasons.push(`${w.missedBreaks} missed break${w.missedBreaks > 1 ? "s" : ""}`);
  return { load: patientLoad + taskLoad + fatigue + breaks, reasons };
}

export function computeCapacity(n: Pick<NurseState, "stress" | "trend" | "workload">): Capacity {
  const stressLoad = STRESS_LOAD[n.stress];
  const work = n.workload ? workloadLoad(n.workload) : null;
  const reasons: string[] = [];

  if (stressLoad === null && !work) return { score: 0, colour: "unknown", basis: "none", reasons: ["No current estimate"] };

  if (n.stress === "high") reasons.push("Elevated stress estimate");
  else if (n.stress === "moderate") reasons.push("Moderate stress estimate");
  if (n.trend === "rising" && n.stress !== "normal") reasons.push("Stress rising");
  if (work) reasons.push(...work.reasons);

  // Without one of the two signals, assume a middling value for the missing one rather than zero.
  const load = (stressLoad ?? 20) + (work ? work.load : 15) + (n.trend === "rising" ? 5 : 0);
  const score = Math.round(clamp(100 - load));
  let colour: CapacityColour = score >= 60 ? "green" : score >= 35 ? "amber" : "red";
  // Elevated stress is never shown as green, whatever the workload.
  if (n.stress === "high" && colour === "green") colour = "amber";

  const basis = stressLoad !== null && work ? "stress_and_workload" : stressLoad !== null ? "stress_only" : "workload_only";
  return { score, colour, basis, reasons };
}

export function isProtected(n: Pick<NurseState, "protectedUntil" | "readyOverride">, now = Date.now()): boolean {
  if (n.readyOverride || !n.protectedUntil) return false;
  return new Date(n.protectedUntil).getTime() > now;
}

/** When the recovery buffer should end if it starts now (after a red period or SOS). */
export function startRecoveryBuffer(now = Date.now(), minutes = RECOVERY_BUFFER_MINUTES): string {
  return new Date(now + minutes * 60_000).toISOString();
}

export interface HelpRequest {
  ward: string;
  priority: Priority;
  /** True for admissions, codes or high-acuity help: counts towards fairness. */
  heavy: boolean;
  /** Required skill, if any (e.g. "ventilator", "paediatric"). */
  skill?: string;
  /** Nurse who asked for help: never recommended to herself. */
  requesterId?: string;
}

export interface Recommendation {
  nurse: NurseState;
  capacity: Capacity;
  /** Ranking score; higher is better. */
  rank: number;
  why: string;
}

export interface Exclusion {
  nurse: NurseState;
  reason: string;
}

export interface AssignmentResult {
  recommendations: Recommendation[];
  excluded: Exclusion[];
  /** Set when nobody suitable has capacity: escalate to the nursing supervisor. */
  escalation: string | null;
}

/**
 * Rank who should take a request.
 *
 * 1. Filter: same ward, on duty, not the requester, has the skill, not red, not unknown, and not in
 *    a recovery buffer (a buffer blocks urgent and heavy work; routine light tasks are still allowed).
 * 2. Rank: capacity score, minus a fairness penalty for heavy work already taken above the ward
 *    average, adjusted for stress trend and for estimates missing one signal.
 * 3. If nobody qualifies, escalate instead of overloading someone.
 */
export function recommendForRequest(nurses: NurseState[], req: HelpRequest, now = Date.now()): AssignmentResult {
  const ward = nurses.filter((n) => n.ward === req.ward && n.onDuty);
  const heavyCounts = ward.map((n) => n.workload?.heavyTasksToday ?? 0);
  const avgHeavy = heavyCounts.length ? heavyCounts.reduce((a, b) => a + b, 0) / heavyCounts.length : 0;

  const recommendations: Recommendation[] = [];
  const excluded: Exclusion[] = [];

  for (const nurse of ward) {
    if (nurse.id === req.requesterId) continue;
    const capacity = computeCapacity(nurse);
    if (req.skill && !(nurse.skills ?? []).includes(req.skill)) { excluded.push({ nurse, reason: `No ${req.skill} skill` }); continue; }
    if (capacity.colour === "unknown") { excluded.push({ nurse, reason: "No current estimate" }); continue; }
    if (capacity.colour === "red") { excluded.push({ nurse, reason: "No capacity (red)" }); continue; }
    if (isProtected(nurse, now) && (req.priority === "urgent" || req.heavy)) { excluded.push({ nurse, reason: "Recovery buffer" }); continue; }

    const heavy = nurse.workload?.heavyTasksToday ?? 0;
    const fairness = Math.max(0, heavy - avgHeavy) * 8;
    const trend = nurse.trend === "rising" ? -10 : nurse.trend === "falling" ? 5 : 0;
    const partial = capacity.basis === "stress_and_workload" ? 0 : -10;
    const rank = capacity.score - fairness + trend + partial;

    const parts = [`${capacity.colour === "green" ? "Green" : "Amber"} capacity (${capacity.score})`];
    if (heavy < avgHeavy) parts.push("fewer heavy tasks today than the ward average");
    else if (fairness > 0) parts.push("has already taken more heavy work than average");
    if (nurse.trend === "falling") parts.push("stress easing");
    if (capacity.basis !== "stress_and_workload") parts.push("estimate from one signal only");
    recommendations.push({ nurse, capacity, rank, why: parts.join("; ") });
  }

  recommendations.sort((a, b) => b.rank - a.rank);
  const escalation = recommendations.length
    ? null
    : `No nurse on ${req.ward} has capacity for this request. Escalate to the nursing supervisor (float nurse or overtime).`;
  return { recommendations, excluded, escalation };
}

export type StrainLevel = "calm" | "busy" | "strained" | "critical";

export interface WardStrain {
  ward: string;
  level: StrainLevel;
  /** 0 to 100, higher means more strained. */
  strain: number;
  counts: Record<CapacityColour, number>;
  onDuty: number;
  message: string;
}

/** Ward strain from the capacity of the nurses on duty. Unknown nurses are counted but not scored. */
export function wardStrain(nurses: NurseState[], ward: string): WardStrain {
  const onDuty = nurses.filter((n) => n.ward === ward && n.onDuty);
  const counts: Record<CapacityColour, number> = { green: 0, amber: 0, red: 0, unknown: 0 };
  const scores: number[] = [];
  for (const n of onDuty) {
    const c = computeCapacity(n);
    counts[c.colour] += 1;
    if (c.colour !== "unknown") scores.push(c.score);
  }
  const strain = scores.length ? Math.round(100 - scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
  const known = scores.length;
  const redShare = known ? counts.red / known : 0;

  let level: StrainLevel = "calm";
  if (known > 0 && (counts.green === 0 || redShare >= 0.5)) level = "critical";
  else if (redShare >= 0.25 || strain >= 55) level = "strained";
  else if (strain >= 40 || counts.amber > counts.green) level = "busy";

  const message =
    known === 0 ? "No current estimates for this ward."
    : level === "critical" ? "No nurse has spare capacity. Alert the nursing supervisor: send a float nurse or call overtime."
    : level === "strained" ? "Capacity is running low. Watch closely and avoid new admissions to red nurses."
    : level === "busy" ? "Busy but manageable."
    : "Ward has spare capacity.";
  return { ward, level, strain, counts, onDuty: onDuty.length, message };
}
