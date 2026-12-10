/**
 * Per-nurse report: built automatically (weekly, monthly) or on demand for any date range.
 *
 * Two parts with different audiences:
 * - duty: workload and duty records, visible to the nurse, charge nurse and director;
 * - wellbeing: stress and recovery, visible to the nurse only. Managers get at most a short
 *   strain flag, and only when the nurse has consented.
 * Pure functions; the demo feeds sample daily records, live mode has none yet.
 */

export interface DailyRecord {
  date: string; // YYYY-MM-DD
  hours: number;
  overtimeHours: number;
  patients: number;
  highAcuityPatients: number;
  tasksDone: number;
  heavyTasks: number;
  helpAccepted: number;
  helpDeclined: number;
  requestsOnTime: number;
  requestsLate: number;
  missedRounds: number;
  patientThumbsUp: number;
  patientThumbsDown: number;
  // Wellbeing (nurse only)
  minutesGreen: number;
  minutesAmber: number;
  minutesRed: number;
  missedBreaks: number;
  timesProtected: number;
  sosEvents: number;
}

export interface ReportRange {
  from: string; // YYYY-MM-DD inclusive
  to: string; // YYYY-MM-DD inclusive
}

export interface DutyPart {
  shifts: number;
  hours: number;
  overtimeHours: number;
  patients: number;
  tasksDone: number;
  heavyTasks: number;
  /** Heavy-work share compared with the ward average: 1.3 means 30% more. Null without ward data. */
  heavyVsWard: number | null;
  helpAccepted: number;
  helpDeclined: number;
  onTimeRate: number | null;
  missedRounds: number;
  thumbsUpRate: number | null;
}

export interface WellbeingPart {
  greenShare: number;
  amberShare: number;
  redShare: number;
  /** Longest run of shifts that were mostly red. */
  redShiftStreak: number;
  missedBreaks: number;
  timesProtected: number;
  sosEvents: number;
  trend: "improving" | "steady" | "worsening";
}

export interface NurseReport {
  nurseName: string;
  ward: string;
  range: ReportRange;
  kind: "weekly" | "monthly" | "manual";
  generatedAt: string;
  generatedBy: string;
  summary: string;
  /** The day-by-day records in the range, for charts. */
  daily: DailyRecord[];
  duty: DutyPart;
  wellbeing: WellbeingPart;
  /** What a manager may see from the wellbeing part: a flag only, and only with consent. */
  managerFlag: string | null;
}

const rate = (good: number, bad: number) => (good + bad > 0 ? good / (good + bad) : null);
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function inRange(records: DailyRecord[], r: ReportRange) {
  return records.filter((d) => d.date >= r.from && d.date <= r.to).sort((a, b) => a.date.localeCompare(b.date));
}

export function buildReport(args: {
  nurseName: string;
  ward: string;
  records: DailyRecord[];
  /** Average heavy tasks per shift across the ward, for the fairness comparison. */
  wardHeavyPerShift: number | null;
  range: ReportRange;
  kind: NurseReport["kind"];
  generatedBy: string;
  consentToShareFlag: boolean;
  now?: number;
}): NurseReport {
  const days = inRange(args.records, args.range);
  const sum = (k: keyof DailyRecord) => days.reduce((a, d) => a + (d[k] as number), 0);

  const shifts = days.filter((d) => d.hours > 0).length;
  const heavy = sum("heavyTasks");
  const heavyVsWard = args.wardHeavyPerShift && shifts ? heavy / shifts / args.wardHeavyPerShift : null;
  const duty: DutyPart = {
    shifts,
    hours: sum("hours"),
    overtimeHours: sum("overtimeHours"),
    patients: sum("patients"),
    tasksDone: sum("tasksDone"),
    heavyTasks: heavy,
    heavyVsWard,
    helpAccepted: sum("helpAccepted"),
    helpDeclined: sum("helpDeclined"),
    onTimeRate: rate(sum("requestsOnTime"), sum("requestsLate")),
    missedRounds: sum("missedRounds"),
    thumbsUpRate: rate(sum("patientThumbsUp"), sum("patientThumbsDown")),
  };

  const g = sum("minutesGreen"), a = sum("minutesAmber"), r = sum("minutesRed");
  const total = g + a + r || 1;
  let streak = 0, best = 0;
  for (const d of days) {
    const t = d.minutesGreen + d.minutesAmber + d.minutesRed;
    if (t > 0 && d.minutesRed / t >= 0.4) best = Math.max(best, ++streak);
    else streak = 0;
  }
  const redShareOf = (ds: DailyRecord[]) => {
    const rr = ds.reduce((x, d) => x + d.minutesRed, 0);
    const tt = ds.reduce((x, d) => x + d.minutesGreen + d.minutesAmber + d.minutesRed, 0);
    return tt ? rr / tt : 0;
  };
  const half = Math.floor(days.length / 2);
  const delta = days.length >= 4 ? redShareOf(days.slice(half)) - redShareOf(days.slice(0, half)) : 0;
  const wellbeing: WellbeingPart = {
    greenShare: g / total,
    amberShare: a / total,
    redShare: r / total,
    redShiftStreak: best,
    missedBreaks: sum("missedBreaks"),
    timesProtected: sum("timesProtected"),
    sosEvents: sum("sosEvents"),
    trend: delta > 0.08 ? "worsening" : delta < -0.08 ? "improving" : "steady",
  };

  const parts: string[] = [];
  if (heavyVsWard !== null && Math.abs(heavyVsWard - 1) >= 0.15) {
    parts.push(`Took ${pct(Math.abs(heavyVsWard - 1))} ${heavyVsWard > 1 ? "more" : "less"} heavy work than the ward average`);
  }
  if (duty.overtimeHours > 0) parts.push(`${duty.overtimeHours} hours of overtime`);
  if (wellbeing.redShiftStreak >= 2) parts.push(`red for ${wellbeing.redShiftStreak} shifts in a row`);
  if (wellbeing.timesProtected > 0) parts.push(`protected ${wellbeing.timesProtected} time${wellbeing.timesProtected > 1 ? "s" : ""}`);
  if (duty.onTimeRate !== null) parts.push(`${pct(duty.onTimeRate)} of patient requests answered on time`);
  const summary = shifts === 0 ? "No shifts recorded in this period." : `${parts.join("; ") || "A steady period with a normal workload"}.`.replace(/^./, (c) => c.toUpperCase());

  const strained = wellbeing.redShiftStreak >= 2 || wellbeing.redShare >= 0.3 || wellbeing.trend === "worsening";
  const managerFlag = args.consentToShareFlag && strained ? "High strain in this period. Consider a supportive check-in or lighter assignments." : null;

  return {
    nurseName: args.nurseName,
    ward: args.ward,
    range: args.range,
    kind: args.kind,
    generatedAt: new Date(args.now ?? Date.now()).toISOString(),
    generatedBy: args.generatedBy,
    summary,
    daily: days,
    duty,
    wellbeing,
    managerFlag,
  };
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Last full week (7 days ending yesterday) and last 30 days, for the automatic reports. */
export function presetRange(kind: "shift" | "weekly" | "monthly", now = Date.now()): ReportRange {
  const day = 86_400_000;
  if (kind === "shift") return { from: iso(now - day), to: iso(now - day) };
  if (kind === "weekly") return { from: iso(now - 7 * day), to: iso(now - day) };
  return { from: iso(now - 30 * day), to: iso(now - day) };
}

/**
 * Deterministic sample records for the demo workspace (fictional). `load` 0 to 1 sets how heavy the
 * nurse's month was, so different demo nurses tell different stories.
 */
export function demoRecords(seed: string, load: number, now = Date.now(), days = 30): DailyRecord[] {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const rnd = () => ((h = (h * 1103515245 + 12345) >>> 0) % 1000) / 1000;
  const out: DailyRecord[] = [];
  for (let i = days; i >= 1; i--) {
    const date = iso(now - i * 86_400_000);
    const off = rnd() < 0.28; // about two days off a week
    if (off) { out.push({ date, hours: 0, overtimeHours: 0, patients: 0, highAcuityPatients: 0, tasksDone: 0, heavyTasks: 0, helpAccepted: 0, helpDeclined: 0, requestsOnTime: 0, requestsLate: 0, missedRounds: 0, patientThumbsUp: 0, patientThumbsDown: 0, minutesGreen: 0, minutesAmber: 0, minutesRed: 0, missedBreaks: 0, timesProtected: 0, sosEvents: 0 }); continue; }
    // Load rises towards the end of the month for heavy nurses, to show a worsening trend.
    const l = Math.min(1, load * (0.75 + 0.5 * (1 - i / days)) + rnd() * 0.15);
    const minutes = 480;
    const red = Math.round(minutes * Math.max(0, l - 0.45) * 0.9);
    const amber = Math.round(minutes * Math.min(0.5, l * 0.45));
    const requests = 6 + Math.round(rnd() * 6);
    const late = Math.round(requests * l * 0.35);
    const ups = requests - late - Math.round(rnd() * 1.5);
    out.push({
      date,
      hours: 8,
      overtimeHours: l > 0.75 && rnd() < 0.5 ? 2 : 0,
      patients: 4 + Math.round(l * 6),
      highAcuityPatients: Math.round(l * 3),
      tasksDone: 10 + Math.round(l * 12 + rnd() * 4),
      heavyTasks: Math.round(l * 4 + rnd()),
      helpAccepted: Math.round(1 + rnd() * 3),
      helpDeclined: rnd() < l * 0.4 ? 1 : 0,
      requestsOnTime: requests - late,
      requestsLate: late,
      missedRounds: rnd() < l * 0.3 ? 1 : 0,
      patientThumbsUp: Math.max(0, ups),
      patientThumbsDown: rnd() < l * 0.4 ? 1 : 0,
      minutesGreen: Math.max(0, minutes - red - amber),
      minutesAmber: amber,
      minutesRed: red,
      missedBreaks: rnd() < l * 0.6 ? 1 : 0,
      timesProtected: red > 120 && rnd() < 0.6 ? 1 : 0,
      sosEvents: l > 0.85 && rnd() < 0.08 ? 1 : 0,
    });
  }
  return out;
}
