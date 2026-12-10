// NurseCare MCP server: lets an AI assistant ask about ward capacity in plain words.
// READ-ONLY and DEMO-ONLY (see src/lib/nurse-tools.ts, shared with the Ask NurseCare chatbot).
//
// Run:  npx tsx mcp/nursecare-server.ts        (stdio transport; see mcp/README.md)
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { getBandHistory, getWardStatus, listNurses, recommendNurse, type ToolConfig } from "../src/lib/nurse-tools";

// Public Supabase URL and publishable key: from the environment, or the project's .env.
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
const cfg: ToolConfig = {
  supabaseUrl: env("NURSECARE_SUPABASE_URL") ?? env("VITE_SUPABASE_URL"),
  supabaseKey: env("NURSECARE_SUPABASE_KEY") ?? env("VITE_SUPABASE_PUBLISHABLE_KEY") ?? env("VITE_SUPABASE_ANON_KEY"),
};

const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const server = new McpServer({ name: "nursecare", version: "1.0.0" }, {
  instructions: "NurseCare Monitor demo: staff capacity by ward from wearable stress signals and workload. All tools are read-only and use fictional demo nurses. Status words: Available, Limited, At capacity. Never present a stress level as a medical diagnosis.",
});

server.registerTool("get_ward_status", {
  title: "Ward status",
  description: "Hospital-wide summary and each ward's strain (Stable, Elevated, High, Critical) with counts of Available, Limited and At capacity nurses.",
  inputSchema: {},
  annotations: READ_ONLY,
}, async () => text(await getWardStatus(cfg)));

server.registerTool("list_nurses", {
  title: "Nurses on shift",
  description: "Nurses on shift with their status and the main reasons (stress, patients, missed breaks). Optionally filter by ward.",
  inputSchema: { ward: z.string().optional().describe("Ward name, e.g. ICU, Emergency, Pediatrics, Surgery, General") },
  annotations: READ_ONLY,
}, async ({ ward }) => text(await listNurses(cfg, ward)));

server.registerTool("recommend_nurse", {
  title: "Recommend a nurse",
  description: "Who should take a request on a ward: ranks nurses with room, skips those at capacity or resting, and spreads heavy work fairly. Escalates to the charge nurse when nobody has room. Does not send anything.",
  inputSchema: {
    ward: z.string().describe("Ward name, e.g. ICU"),
    need: z.enum(["admission", "help", "task", "break"]).describe("admission, help (with a patient), task (meds/vitals) or break (cover)"),
    urgent: z.boolean().default(false).describe("True if urgent"),
  },
  annotations: READ_ONLY,
}, async ({ ward, need, urgent }) => text(await recommendNurse(cfg, ward, need, urgent)));

server.registerTool("get_band_history", {
  title: "Band stress history",
  description: "How a band-wearing nurse's AI stress result changed over recent minutes (model state, probability, heart rate sent). Nurses with bands: Ayesha, Rahim, Fatema, Karim, Salma.",
  inputSchema: {
    nurse: z.string().describe("First name, e.g. Ayesha"),
    minutes: z.number().int().min(5).max(360).default(60).describe("How far back to look"),
  },
  annotations: READ_ONLY,
}, async ({ nurse, minutes }) => text(await getBandHistory(cfg, nurse, minutes)));

await server.connect(new StdioServerTransport());
