// 1. NurseCare Monitoring MCP: ward capacity questions in plain words. The original four tools,
// unchanged in name, inputs and answers (shared with the Ask NurseCare chatbot via src/lib/nurse-tools.ts),
// now also return structured content.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { computeCapacity, wardStrain } from "../../src/lib/capacity";
import {
  currentTeam,
  getBandHistory,
  getWardStatus,
  listNurses,
  recommendNurse,
  STRAIN,
  type ToolConfig,
} from "../../src/lib/nurse-tools";
import type { McpConfig } from "../lib/config";
import { nowIso, registerReadOnly } from "../lib/tool";

export const MONITORING_INFO = { name: "nursecare", version: "1.1.0" } as const;

const report = {
  report: z.string().describe("Plain-language answer, as Ask NurseCare gives it"),
  scope: z.literal("demo"),
  generated_at: z.string(),
};

export function createMonitoringServer(cfg: McpConfig): McpServer {
  const tc: ToolConfig = { supabaseUrl: cfg.supabaseUrl, supabaseKey: cfg.publishableKey };
  const server = new McpServer(MONITORING_INFO, {
    instructions:
      "NurseCare Monitor demo: staff capacity by ward from wearable stress signals and workload. All tools are read-only and use fictional demo nurses. Status words: Available, Limited, At capacity. Never present a stress level as a medical diagnosis.",
  });

  registerReadOnly(
    server,
    "get_ward_status",
    {
      title: "Ward status",
      description:
        "Hospital-wide summary and each ward's strain (Stable, Elevated, High, Critical) with counts of Available, Limited and At capacity nurses.",
      inputSchema: {},
      outputSchema: {
        ...report,
        wards: z.array(
          z.object({
            ward: z.string(),
            strain: z.string(),
            strain_percent: z.number(),
            available: z.number(),
            limited: z.number(),
            at_capacity: z.number(),
          }),
        ),
        live_band_results: z.boolean(),
      },
      openWorld: true,
    },
    async () => {
      const [text, { team, live }] = await Promise.all([getWardStatus(tc), currentTeam(tc)]);
      const wards = [...new Set(team.map((n) => n.ward))].map((w) => {
        const s = wardStrain(team, w);
        return {
          ward: w,
          strain: STRAIN[s.level],
          strain_percent: s.strain,
          available: s.counts.green,
          limited: s.counts.amber,
          at_capacity: s.counts.red,
        };
      });
      return {
        summary: text.split("\n")[0]!,
        data: {
          report: text,
          scope: "demo",
          generated_at: nowIso(),
          wards,
          live_band_results: live,
        },
      };
    },
  );

  registerReadOnly(
    server,
    "list_nurses",
    {
      title: "Nurses on shift",
      description:
        "Nurses on shift with their status and the main reasons (stress, patients, missed breaks). Optionally filter by ward.",
      inputSchema: {
        ward: z
          .string()
          .max(40)
          .optional()
          .describe("Ward name, e.g. ICU, Emergency, Pediatrics, Surgery, General"),
      },
      outputSchema: {
        ...report,
        nurses: z.array(z.object({ name: z.string(), ward: z.string(), status: z.string() })),
      },
      openWorld: true,
    },
    async ({ ward }) => {
      const [text, { team }] = await Promise.all([listNurses(tc, ward), currentTeam(tc)]);
      const w = ward
        ?.trim()
        .toLowerCase()
        .replace(/ ward$/, "");
      const label = {
        green: "Available",
        amber: "Limited",
        red: "At capacity",
        unknown: "No data",
      } as const;
      const nurses = team
        .filter((n) => n.onDuty && (!w || n.ward.toLowerCase() === w))
        .map((n) => ({
          name: n.name.replace("Demo Nurse ", ""),
          ward: n.ward,
          status: label[computeCapacity(n).colour],
        }));
      return {
        summary: `${nurses.length} nurses${ward ? ` on ${ward}` : ""}`,
        data: { report: text, scope: "demo", generated_at: nowIso(), nurses },
      };
    },
  );

  registerReadOnly(
    server,
    "recommend_nurse",
    {
      title: "Recommend a nurse",
      description:
        "Who should take a request on a ward: ranks nurses with room, skips those at capacity or resting, and spreads heavy work fairly. Escalates to the charge nurse when nobody has room. Does not send anything.",
      inputSchema: {
        ward: z.string().max(40).describe("Ward name, e.g. ICU"),
        need: z
          .enum(["admission", "help", "task", "break"])
          .describe("admission, help (with a patient), task (meds/vitals) or break (cover)"),
        urgent: z.boolean().default(false).describe("True if urgent"),
      },
      outputSchema: report,
      openWorld: true,
    },
    async ({ ward, need, urgent }) => {
      const text = await recommendNurse(tc, ward, need, urgent);
      return {
        summary: text.split("\n")[0]!,
        data: { report: text, scope: "demo", generated_at: nowIso() },
      };
    },
  );

  registerReadOnly(
    server,
    "get_band_history",
    {
      title: "Band stress history",
      description:
        "How a band-wearing nurse's AI stress result changed over recent minutes (model state, probability, heart rate sent). Nurses with bands: Ayesha, Rahim, Fatema, Karim, Salma.",
      inputSchema: {
        nurse: z.string().max(40).describe("First name, e.g. Ayesha"),
        minutes: z.number().int().min(5).max(360).default(60).describe("How far back to look"),
      },
      outputSchema: report,
      openWorld: true,
    },
    async ({ nurse, minutes }) => {
      const text = await getBandHistory(tc, nurse, minutes);
      return {
        summary: text.split("\n")[0]!,
        data: { report: text, scope: "demo", generated_at: nowIso() },
      };
    },
  );

  return server;
}
