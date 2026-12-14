// Read-only access to the public demo-band tables written by the minute scheduler
// (/api/demo-band-tick). Only the columns granted to anon in migrations 0003, 0004, 0006 and 0007.
import type { McpConfig } from "./config";
import { restGet } from "./rest";
import { ToolError } from "./tool";

export interface BandState {
  code: string;
  name: string;
  ward: string;
  phase: string;
  stress_level: string | null;
  high_stress_probability: number | null;
  result_at: string | null;
  calibration_status: string | null;
  model_state: string | null;
  updated_at: string | null;
  rest_started_at: string | null;
  rest_until: string | null;
  boost_started_at: string | null;
  boost_until: string | null;
  minutes_date: string | null;
  minutes_normal: number;
  minutes_moderate: number;
  minutes_high: number;
}

export interface BandHistory {
  code: string;
  at: string;
  phase: string;
  stress_level: string | null;
  high_stress_probability: number | null;
  model_state: string | null;
  avg_hr: number | null;
  avg_eda: number | null;
  avg_temp: number | null;
}

const STATE_COLUMNS =
  "code,name,ward,phase,stress_level,high_stress_probability,result_at,calibration_status,model_state,updated_at,rest_started_at,rest_until,boost_started_at,boost_until,minutes_date,minutes_normal,minutes_moderate,minutes_high";
const HISTORY_COLUMNS =
  "code,at,phase,stress_level,high_stress_probability,model_state,avg_hr,avg_eda,avg_temp";

export const BAND_CODE = /^N-00[1-5]$/;
/** PostgREST returns at most 1000 rows per request on Supabase; 5 bands x 180 one-minute results fit. */
export const MAX_HISTORY_MINUTES = 180;

export async function readBandStates(cfg: McpConfig, code?: string): Promise<BandState[]> {
  if (code && !BAND_CODE.test(code))
    throw new ToolError("invalid_input", "band code must be N-001 to N-005.");
  const filter = code ? `&code=eq.${code}` : "";
  return (
    await restGet<BandState>(cfg, `demo_band_state?select=${STATE_COLUMNS}${filter}&order=code.asc`)
  ).rows;
}

export async function readBandHistory(
  cfg: McpConfig,
  minutes: number,
  code?: string,
): Promise<{ rows: BandHistory[]; truncated: boolean; since: string }> {
  if (code && !BAND_CODE.test(code))
    throw new ToolError("invalid_input", "band code must be N-001 to N-005.");
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const filter = code ? `&code=eq.${code}` : "";
  const r = await restGet<BandHistory>(
    cfg,
    `demo_band_history?select=${HISTORY_COLUMNS}&at=gte.${since}${filter}&order=at.asc&limit=1000`,
    { count: true },
  );
  return { rows: r.rows, truncated: r.count != null && r.count > r.rows.length, since };
}

/** Accepts a band code (N-001) or a demo nurse's first name (Ayesha). */
export function resolveBand(
  states: Pick<BandState, "code" | "name">[],
  nurse: string | undefined,
): string | undefined {
  if (!nurse) return undefined;
  const q = nurse.trim().toLowerCase();
  const hit = states.find(
    (s) => s.code.toLowerCase() === q || s.name.toLowerCase().replace("demo nurse ", "") === q,
  );
  if (!hit)
    throw new ToolError(
      "unknown_nurse",
      `No demo band for "${nurse}". Bands: ${states.map((s) => `${s.code} ${s.name.replace("Demo Nurse ", "")}`).join(", ")}.`,
    );
  return hit.code;
}

export const DEMO_SCOPE_NOTE =
  "Scope: public demo workspace. Five fictional nurses wear simulated bands; a scheduler sends their simulated readings to the experimental AI model every minute. Results are model outputs on simulated inputs, not measurements or diagnoses.";
