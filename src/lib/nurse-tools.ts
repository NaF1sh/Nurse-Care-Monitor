// NurseCare question-answering tools, shared by the MCP server (mcp/) and the Ask NurseCare
// chatbot. READ-ONLY and DEMO-ONLY: the fictional demo shift plus the five simulated band nurses
// from the always-on demo simulation, read with the public (publishable) Supabase key.
import { computeCapacity, isProtected, recommendForRequest, wardStrain, type NurseState } from "./capacity";
import { demoShift } from "./capacity-demo";

/** `roster` is set only for an authorized TEST hospital (migration 0009): its test nurses linked to simulated bands. */
export interface RosterEntry { band_code: string; full_name: string; ward: string | null }
export interface ToolConfig { supabaseUrl: string | undefined; supabaseKey: string | undefined; roster?: RosterEntry[] }

export type BandRow = { code: string; name: string; ward: string; phase: string; stress_level: "normal" | "moderate" | "high" | null; result_at: string | null };
export type HistoryRow = { code: string; at: string; phase: string; stress_level: string | null; high_stress_probability: number | null; model_state: string | null; avg_hr: number | null };

async function rest<T>(cfg: ToolConfig, path: string): Promise<T | null> {
  if (!cfg.supabaseUrl || !cfg.supabaseKey) return null;
  try {
    const r = await fetch(`${cfg.supabaseUrl}/rest/v1/${path}`, { headers: { apikey: cfg.supabaseKey, Authorization: `Bearer ${cfg.supabaseKey}` }, signal: AbortSignal.timeout(8_000) });
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
}

export const bandRows = async (cfg: ToolConfig) => (await rest<BandRow[]>(cfg, "demo_band_state?select=code,name,ward,phase,stress_level,result_at")) ?? [];

/** Demo shift with the live band nurses' AI stress applied (same rule as the website). */
export async function currentTeam(cfg: ToolConfig): Promise<{ team: NurseState[]; band: BandRow[]; live: boolean }> {
  const band = await bandRows(cfg);
  const byName = new Map(band.filter((b) => b.stress_level && b.result_at && Number.isFinite(Date.parse(b.result_at)) && Date.now() - Date.parse(b.result_at) >= 0 && Date.now() - Date.parse(b.result_at) < 5 * 60_000).map((b) => [b.name, b]));
  const order = { normal: 0, moderate: 1, high: 2 } as const;
  const team = demoShift().map((n) => {
    const b = byName.get(n.name);
    if (!b?.stress_level) return n;
    const before = order[n.stress === "unknown" ? "normal" : n.stress];
    const after = order[b.stress_level];
    return { ...n, stress: b.stress_level, trend: after > before ? ("rising" as const) : after < before ? ("falling" as const) : n.trend };
  });
  return { team, band, live: byName.size > 0 };
}

export const STATUS = { green: "Available", amber: "Limited", red: "At capacity", unknown: "No data" } as const;
export const STRAIN = { calm: "Stable", busy: "Elevated", strained: "High", critical: "Critical" } as const;
export const NEEDS = {
  admission: { label: "New admission", heavy: true },
  help: { label: "Help with a patient", heavy: true },
  task: { label: "Routine task (meds, vitals)", heavy: false },
  break: { label: "Cover a break", heavy: false },
} as const;
export type Need = keyof typeof NEEDS;
const short = (name: string) => name.replace("Demo Nurse ", "");
const wardsOf = (team: NurseState[]) => [...new Set(team.map((n) => n.ward))];
const findWard = (team: NurseState[], w: string) => wardsOf(team).find((x) => x.toLowerCase() === w.trim().toLowerCase().replace(/ ward$/, ""));
export const DEMO_NOTE = "Demo data: fictional nurses. Five of them (Ayesha, Rahim, Fatema, Karim, Salma) wear a simulated band whose readings are submitted to the experimental AI model. Workload is scripted. Missing or stale band results use the fictional shift scenario, not current measurements.";

export const TEST_HOSPITAL_NOTE = "Test hospital: these are test nurse records linked to simulated bands. Readings are simulated (not measurements); stress levels are the AI model's actual outputs on those simulated readings, not a diagnosis. Workload, capacity and qualifications are not recorded here.";
const fresh = (b: BandRow) => !!(b.stress_level && b.result_at && Number.isFinite(Date.parse(b.result_at)) && Date.now() - Date.parse(b.result_at) >= 0 && Date.now() - Date.parse(b.result_at) < 5 * 60_000);
const LEVEL_TEXT = { normal: "Normal", moderate: "Moderate", high: "High (model ALERT)" } as const;

/** Test hospital: one line per linked test nurse with the latest simulated-band model result. */
async function rosterLines(cfg: ToolConfig & { roster: RosterEntry[] }, ward?: string): Promise<string> {
  const band = new Map((await bandRows(cfg)).map((b) => [b.code, b]));
  const wardOf = (r: RosterEntry) => r.ward || "Unassigned";
  const wards = [...new Set(cfg.roster.map(wardOf))];
  const w = ward ? wards.find((x) => x.toLowerCase() === ward.trim().toLowerCase().replace(/ ward$/, "")) : undefined;
  if (ward && !w) return `Unknown ward "${ward}". Wards with simulated bands: ${wards.join(", ") || "none"}.`;
  const rows = cfg.roster.filter((r) => !w || wardOf(r) === w).map((r) => {
    const b = band.get(r.band_code);
    const state = !b ? "band unavailable" : b.phase === "calibrating" ? "calibrating" : fresh(b) ? `${LEVEL_TEXT[b.stress_level!]} at ${new Date(b.result_at!).toISOString().slice(11, 16)} UTC` : "no fresh model result";
    return `- ${r.full_name} (${wardOf(r)}, simulated band ${r.band_code}): ${state}`;
  });
  return [...(rows.length ? rows : ["No test nurse is linked to a simulated band yet."]), "", TEST_HOSPITAL_NOTE].join("\n");
}

export async function getWardStatus(cfg: ToolConfig): Promise<string> {
  if (cfg.roster) return rosterLines({ ...cfg, roster: cfg.roster });
  const { team, live } = await currentTeam(cfg);
  const caps = team.filter((n) => n.onDuty).map((n) => computeCapacity(n).colour);
  return [
    `On shift: ${caps.length} · Available ${caps.filter((c) => c === "green").length} · Limited ${caps.filter((c) => c === "amber").length} · At capacity ${caps.filter((c) => c === "red").length} · Resting ${team.filter((n) => isProtected(n)).length}`,
    "",
    ...wardsOf(team).map((w) => {
      const s = wardStrain(team, w);
      return `${w}: ${STRAIN[s.level]} (strain ${s.strain}%) · Available ${s.counts.green}, Limited ${s.counts.amber}, At capacity ${s.counts.red}`;
    }),
    "",
    live ? DEMO_NOTE : `${DEMO_NOTE} (Band results are not available right now, so sample stress is used.)`,
  ].join("\n");
}

export async function listNurses(cfg: ToolConfig, ward?: string): Promise<string> {
  if (cfg.roster) return rosterLines({ ...cfg, roster: cfg.roster }, ward);
  const { team, band } = await currentTeam(cfg);
  const w = ward ? findWard(team, ward) : undefined;
  if (ward && !w) return `Unknown ward "${ward}". Wards: ${wardsOf(team).join(", ")}.`;
  const banded = new Set(band.filter((b) => b.stress_level && b.result_at && Number.isFinite(Date.parse(b.result_at)) && Date.now() - Date.parse(b.result_at) >= 0 && Date.now() - Date.parse(b.result_at) < 5 * 60_000).map((b) => b.name));
  const rows = team.filter((n) => n.onDuty && (!w || n.ward === w)).map((n) => {
    const c = computeCapacity(n);
    const tags = [banded.has(n.name) ? "simulated band; verify timestamp" : null, isProtected(n) ? "resting" : null].filter(Boolean).join(", ");
    return `- ${short(n.name)} (${n.ward}): ${STATUS[c.colour]}${tags ? ` [${tags}]` : ""}. ${c.reasons.slice(0, 3).join("; ") || "normal stress, light workload"}`;
  });
  return [...rows, "", DEMO_NOTE].join("\n");
}

export async function recommendNurse(cfg: ToolConfig, ward: string, need: Need, urgent: boolean): Promise<string> {
  if (cfg.roster) return `No recommendation: this hospital records no workload, capacity or qualifications, so the supervisor must choose who to ask for ${NEEDS[need].label.toLowerCase()} on ${ward}. Use list_nurses for simulated band results.\n\n${TEST_HOSPITAL_NOTE}`;
  const { team } = await currentTeam(cfg);
  const w = findWard(team, ward);
  if (!w) return `Unknown ward "${ward}". Wards: ${wardsOf(team).join(", ")}.`;
  const r = recommendForRequest(team, { ward: w, priority: urgent ? "urgent" : "routine", heavy: NEEDS[need].heavy });
  const head = `${urgent ? "Urgent " : ""}${NEEDS[need].label} on ${w}:`;
  if (r.escalation) return `${head}\nNobody suitable has room. ${r.escalation}\n\n${DEMO_NOTE}`;
  const lines = r.recommendations.slice(0, 3).map((x, i) => `${i + 1}. ${short(x.nurse.name)}: ${STATUS[x.capacity.colour]}. ${x.why}`);
  const skipped = r.excluded.map((x) => `- ${short(x.nurse.name)}: ${x.reason}`);
  return [head, ...lines, ...(skipped.length ? ["", "Not asked:", ...skipped] : []), "", "This is a suggestion; the charge nurse decides.", DEMO_NOTE].join("\n");
}

export async function getBandHistory(cfg: ToolConfig, nurse: string, minutes = 60): Promise<string> {
  const all = await bandRows(cfg);
  // Test hospital: only its linked test nurses, by full or first name, shown under their own names.
  const band = cfg.roster
    ? cfg.roster.flatMap((r) => { const x = all.find((b) => b.code === r.band_code); return x ? [{ ...x, name: r.full_name, ward: r.ward || x.ward }] : []; })
    : all;
  const q = nurse.trim().toLowerCase();
  const b = band.find((x) => short(x.name).toLowerCase() === q || short(x.name).toLowerCase().split(/\s+/)[0] === q);
  if (!b) return `No band for "${nurse}". Band nurses: ${band.map((x) => short(x.name)).join(", ") || (cfg.roster ? "none linked" : "Ayesha, Rahim, Fatema, Karim, Salma")}.`;
  const mins = Math.max(5, Math.min(360, Math.round(minutes)));
  const since = new Date(Date.now() - mins * 60_000).toISOString();
  const hist = (await rest<HistoryRow[]>(cfg, `demo_band_history?select=code,at,phase,stress_level,high_stress_probability,model_state,avg_hr&code=eq.${b.code}&at=gte.${since}&order=at.asc`)) ?? [];
  if (hist.length === 0) return `${short(b.name)} (${b.ward}): no band history in the last ${mins} minutes. Current phase: ${b.phase}.`;
  const preds = hist.filter((h) => h.phase === "prediction");
  const counts = preds.reduce<Record<string, number>>((m, h) => { const k = h.model_state ?? "unknown"; m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const time = (s: string) => new Date(s).toISOString().slice(11, 16) + " UTC";
  const changes: string[] = [];
  let prev: string | null = null;
  for (const h of preds) {
    if (h.model_state !== prev) changes.push(`${time(h.at)}: ${h.model_state} (probability ${h.high_stress_probability == null ? "n/a" : Math.round(h.high_stress_probability * 100) + "%"}, heart rate sent ${h.avg_hr ?? "n/a"})`);
    prev = h.model_state;
  }
  const last = preds.at(-1);
  return [
    `${short(b.name)} (${b.ward}), last ${mins} min: ${preds.length} AI results.`,
    `Recorded results in each model state (counts, not minutes): ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}.`,
    last ? `Latest: ${last.model_state} at ${time(last.at)}.` : "Still calibrating.",
    "", "When the model's state changed:", ...changes,
    "", "Model states: NORMAL, or ALERT (the model's sustained high-stress alarm, shown as High). These are model outputs on simulated readings, not a diagnosis.",
  ].join("\n");
}
