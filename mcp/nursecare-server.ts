// NurseCare MCP server: lets an AI assistant (Claude Desktop, Claude Code, ...) ask about ward
// capacity in plain words. READ-ONLY and DEMO-ONLY: it serves the fictional demo shift plus the
// five simulated band nurses from the always-on demo simulation. It never sees real hospital data,
// never writes, and needs only the public (publishable) Supabase key.
//
// Run:  npx tsx mcp/nursecare-server.ts        (stdio transport; see mcp/README.md)
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { computeCapacity, isProtected, recommendForRequest, wardStrain, type NurseState } from "../src/lib/capacity";
import { demoShift } from "../src/lib/capacity-demo";

// ---- Config: public Supabase URL and publishable key (from env, or the project's .env) ----
function loadEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const file = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", ".env"), "utf8");
    for (const line of file.split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m) out[m[1]!] = m[2]!.replace(/^"|"$/g, "");
    }
  } catch { /* no .env: rely on process.env */ }
  return out;
}
const fileEnv = loadEnv();
const env = (k: string) => process.env[k] ?? fileEnv[k];
const SUPABASE_URL = env("NURSECARE_SUPABASE_URL") ?? env("VITE_SUPABASE_URL");
const SUPABASE_KEY = env("NURSECARE_SUPABASE_KEY") ?? env("VITE_SUPABASE_PUBLISHABLE_KEY") ?? env("VITE_SUPABASE_ANON_KEY");

type BandRow = { code: string; name: string; ward: string; phase: string; stress_level: "normal" | "moderate" | "high" | null; result_at: string | null; model_state?: string | null };
type HistoryRow = { code: string; at: string; phase: string; stress_level: string | null; high_stress_probability: number | null; model_state: string | null; avg_hr: number | null; avg_eda: number | null };

async function rest<T>(path: string): Promise<T | null> {
  if (!SUPABASE_URL || !SUPABASE_KEY) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
}

/** Demo shift with the live band nurses' AI stress applied (same rule as the website). */
async function currentTeam(): Promise<{ team: NurseState[]; band: BandRow[]; live: boolean }> {
  const band = (await rest<BandRow[]>("demo_band_state?select=code,name,ward,phase,stress_level,result_at")) ?? [];
  const byName = new Map(band.filter((b) => b.stress_level).map((b) => [b.name, b]));
  const order = { normal: 0, moderate: 1, high: 2 } as const;
  const team = demoShift().map((n) => {
    const b = byName.get(n.name);
    if (!b?.stress_level) return n;
    const before = order[n.stress === "unknown" ? "normal" : n.stress];
    const after = order[b.stress_level];
    return { ...n, stress: b.stress_level, trend: after > before ? "rising" as const : after < before ? "falling" as const : n.trend };
  });
  return { team, band, live: byName.size > 0 };
}

const STATUS = { green: "Available", amber: "Limited", red: "At capacity", unknown: "No data" } as const;
const STRAIN = { calm: "Stable", busy: "Elevated", strained: "High", critical: "Critical" } as const;
const NEEDS = {
  admission: { label: "New admission", heavy: true },
  help: { label: "Help with a patient", heavy: true },
  task: { label: "Routine task (meds, vitals)", heavy: false },
  break: { label: "Cover a break", heavy: false },
} as const;
const short = (name: string) => name.replace("Demo Nurse ", "");
const wardsOf = (team: NurseState[]) => [...new Set(team.map((n) => n.ward))];
const findWard = (team: NurseState[], w: string) => wardsOf(team).find((x) => x.toLowerCase() === w.trim().toLowerCase());
const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });
const NOTE = "Demo data: fictional nurses. Five of them (Ayesha, Rahim, Fatema, Karim, Salma) wear a simulated band whose readings are scored by the AI model every minute.";

const server = new McpServer({ name: "nursecare", version: "1.0.0" }, {
  instructions: "NurseCare Monitor demo: staff capacity by ward from wearable stress signals and workload. All tools are read-only and use fictional demo nurses. Status words: Available, Limited, At capacity. Never present a stress level as a medical diagnosis.",
});
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

server.registerTool("get_ward_status", {
  title: "Ward status",
  description: "Hospital-wide summary and each ward's strain (Stable, Elevated, High, Critical) with counts of Available, Limited and At capacity nurses.",
  inputSchema: {},
  annotations: READ_ONLY,
}, async () => {
  const { team, live } = await currentTeam();
  const caps = team.filter((n) => n.onDuty).map((n) => computeCapacity(n).colour);
  const lines = [
    `On shift: ${caps.length} · Available ${caps.filter((c) => c === "green").length} · Limited ${caps.filter((c) => c === "amber").length} · At capacity ${caps.filter((c) => c === "red").length} · Resting ${team.filter((n) => isProtected(n)).length}`,
    "",
    ...wardsOf(team).map((w) => {
      const s = wardStrain(team, w);
      return `${w}: ${STRAIN[s.level]} (strain ${s.strain}%) · Available ${s.counts.green}, Limited ${s.counts.amber}, At capacity ${s.counts.red}`;
    }),
    "",
    live ? NOTE : `${NOTE} (Band results are not available right now, so sample stress is used.)`,
  ];
  return text(lines.join("\n"));
});

server.registerTool("list_nurses", {
  title: "Nurses on shift",
  description: "Nurses on shift with their status and the main reasons (stress, patients, missed breaks). Optionally filter by ward.",
  inputSchema: { ward: z.string().optional().describe("Ward name, e.g. ICU, Emergency, Pediatrics, Surgery, General") },
  annotations: READ_ONLY,
}, async ({ ward }) => {
  const { team, band } = await currentTeam();
  const w = ward ? findWard(team, ward) : undefined;
  if (ward && !w) return text(`Unknown ward "${ward}". Wards: ${wardsOf(team).join(", ")}.`);
  const banded = new Set(band.filter((b) => b.stress_level).map((b) => b.name));
  const rows = team.filter((n) => n.onDuty && (!w || n.ward === w)).map((n) => {
    const c = computeCapacity(n);
    const tags = [banded.has(n.name) ? "live band" : null, isProtected(n) ? "resting" : null].filter(Boolean).join(", ");
    return `- ${short(n.name)} (${n.ward}): ${STATUS[c.colour]}${tags ? ` [${tags}]` : ""}. ${c.reasons.slice(0, 3).join("; ") || "normal stress, light workload"}`;
  });
  return text([...rows, "", NOTE].join("\n"));
});

server.registerTool("recommend_nurse", {
  title: "Recommend a nurse",
  description: "Who should take a request on a ward: ranks nurses with room, skips those at capacity or resting, and spreads heavy work fairly. Escalates to the charge nurse when nobody has room. Does not send anything.",
  inputSchema: {
    ward: z.string().describe("Ward name, e.g. ICU"),
    need: z.enum(["admission", "help", "task", "break"]).describe("admission, help (with a patient), task (meds/vitals) or break (cover)"),
    urgent: z.boolean().default(false).describe("True if urgent"),
  },
  annotations: READ_ONLY,
}, async ({ ward, need, urgent }) => {
  const { team } = await currentTeam();
  const w = findWard(team, ward);
  if (!w) return text(`Unknown ward "${ward}". Wards: ${wardsOf(team).join(", ")}.`);
  const r = recommendForRequest(team, { ward: w, priority: urgent ? "urgent" : "routine", heavy: NEEDS[need].heavy });
  const head = `${urgent ? "Urgent " : ""}${NEEDS[need].label} on ${w}:`;
  if (r.escalation) return text(`${head}\nNobody suitable has room. ${r.escalation}\n\n${NOTE}`);
  const lines = r.recommendations.slice(0, 3).map((x, i) => `${i + 1}. ${short(x.nurse.name)}: ${STATUS[x.capacity.colour]}. ${x.why}`);
  const skipped = r.excluded.map((x) => `- ${short(x.nurse.name)}: ${x.reason}`);
  return text([head, ...lines, ...(skipped.length ? ["", "Not asked:", ...skipped] : []), "", "This is a suggestion; the charge nurse decides.", NOTE].join("\n"));
});

server.registerTool("get_band_history", {
  title: "Band stress history",
  description: "How a band-wearing nurse's AI stress result changed over recent minutes (model state, probability, heart rate sent). Nurses with bands: Ayesha, Rahim, Fatema, Karim, Salma.",
  inputSchema: {
    nurse: z.string().describe("First name, e.g. Ayesha"),
    minutes: z.number().int().min(5).max(360).default(60).describe("How far back to look"),
  },
  annotations: READ_ONLY,
}, async ({ nurse, minutes }) => {
  const band = (await rest<BandRow[]>("demo_band_state?select=code,name,ward,phase,stress_level,result_at")) ?? [];
  const b = band.find((x) => short(x.name).toLowerCase() === nurse.trim().toLowerCase());
  if (!b) return text(`No band for "${nurse}". Band nurses: ${band.map((x) => short(x.name)).join(", ") || "Ayesha, Rahim, Fatema, Karim, Salma"}.`);
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const hist = (await rest<HistoryRow[]>(`demo_band_history?select=code,at,phase,stress_level,high_stress_probability,model_state,avg_hr,avg_eda&code=eq.${b.code}&at=gte.${since}&order=at.asc`)) ?? [];
  if (hist.length === 0) return text(`${short(b.name)} (${b.ward}): no band history in the last ${minutes} minutes. Current phase: ${b.phase}.`);
  const preds = hist.filter((h) => h.phase === "prediction");
  const counts = preds.reduce<Record<string, number>>((m, h) => { const k = h.model_state ?? "unknown"; m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const time = (s: string) => new Date(s).toISOString().slice(11, 16) + " UTC";
  // Only list the minutes where the model's state changed, to keep the answer short.
  const changes: string[] = [];
  let prev: string | null = null;
  for (const h of preds) {
    if (h.model_state !== prev) changes.push(`${time(h.at)}: ${h.model_state} (probability ${h.high_stress_probability == null ? "n/a" : Math.round(h.high_stress_probability * 100) + "%"}, heart rate sent ${h.avg_hr ?? "n/a"})`);
    prev = h.model_state;
  }
  const last = preds.at(-1);
  return text([
    `${short(b.name)} (${b.ward}), last ${minutes} min: ${preds.length} AI results.`,
    `Time in each model state (minutes): ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}.`,
    last ? `Latest: ${last.model_state} at ${time(last.at)}.` : `Still calibrating.`,
    "", "When the model's state changed:", ...changes,
    "", "Model states: NORMAL, ALERT (early warning, shown as Limited), HIGH_STRESS. These are model outputs on simulated readings, not a diagnosis.",
  ].join("\n"));
});

await server.connect(new StdioServerTransport());
