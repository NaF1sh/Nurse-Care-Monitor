// Live smoke test with a real MCP client: launches each of the five servers as its own stdio
// process (exactly as Claude Code or MCP Inspector would), lists its tools and calls every one with
// the public demo data and the public model Space. Read-only. Writes evidence to a JSON file.
// Run:  npm run mcp:test            (all servers)
//       npm run mcp:test -- system  (one server by id fragment)
import { writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SERVERS } from "./catalog";

const CALLS: Record<string, [string, Record<string, unknown>][]> = {
  nursecare: [
    ["get_ward_status", {}],
    ["list_nurses", { ward: "ICU" }],
    ["recommend_nurse", { ward: "ICU", need: "admission", urgent: true }],
    ["get_band_history", { nurse: "Ayesha", minutes: 60 }],
  ],
  "nursecare-knowledge": [
    ["list_knowledge_sources", {}],
    ["retrieve_document_section", { document_id: "privacy", section: "What managers see" }],
    ["search_handbook", { query: "who can see a nurse's stress numbers", limit: 3 }],
    ["get_retrieval_details", { query: "missed breaks lower capacity", limit: 5 }],
  ],
  "nursecare-ml-diagnostics": [
    ["get_model_health", {}],
    ["get_model_metadata", { include_live_config: true }],
    ["get_calibration_status", {}],
    ["get_prediction_diagnostics", { minutes: 60 }],
  ],
  "nursecare-analytics": [
    ["get_workload_summary", {}],
    ["get_strain_trends", { minutes: 120, bucket_minutes: 30 }],
    ["get_intervention_history", { days: 7 }],
    [
      "get_notification_statistics",
      { hospital_id: "10000000-0000-4000-8000-00000000000a", days: 7 },
    ],
  ],
  "nursecare-system": [
    ["get_service_health", {}],
    ["get_scheduler_status", { minutes: 30 }],
    ["get_database_health", {}],
    ["get_system_capabilities", {}],
  ],
};

const only = process.argv[2];
const evidence: unknown[] = [];
for (const s of SERVERS.filter((x) => !only || x.id.includes(only))) {
  const client = new Client({ name: "nursecare-live-smoke", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", s.entry],
      stderr: "pipe",
    }),
  );
  const { tools } = await client.listTools();
  console.log(
    `\n##### ${s.id} v${client.getServerVersion()?.version}: ${tools.map((t) => t.name).join(", ")}`,
  );
  for (const [name, args] of CALLS[s.id] ?? []) {
    const started = Date.now();
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { type: string; text?: string }[])
      .map((c) => c.text ?? "")
      .join("\n");
    const ms = Date.now() - started;
    console.log(
      `\n=== ${name} ${JSON.stringify(args)} -> ${r.isError ? "TOOL ERROR" : "ok"} (${ms} ms)\n${text.slice(0, 1500)}${text.length > 1500 ? "\n..." : ""}`,
    );
    evidence.push({
      server: s.id,
      tool: name,
      args,
      isError: r.isError === true,
      ms,
      structuredContent: r.structuredContent ?? null,
      text: r.isError ? text : text.split("\n")[0],
    });
  }
  await client.close();
}
const out = process.env["MCP_EVIDENCE_FILE"];
if (out)
  writeFileSync(out, JSON.stringify({ ran_at: new Date().toISOString(), evidence }, null, 2));
