// Smoke test: starts the NurseCare MCP server over stdio, lists its tools and calls each one.
// Run:  npx tsx mcp/test-client.ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "nursecare-smoke-test", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: "npx", args: ["tsx", "mcp/nursecare-server.ts"] }));

const { tools } = await client.listTools();
console.log("Tools:", tools.map((t) => t.name).join(", "));

const calls: [string, Record<string, unknown>][] = [
  ["get_ward_status", {}],
  ["list_nurses", { ward: "ICU" }],
  ["recommend_nurse", { ward: "ICU", need: "admission", urgent: true }],
  ["get_band_history", { nurse: "Ayesha", minutes: 60 }],
];
for (const [name, args] of calls) {
  const r = await client.callTool({ name, arguments: args });
  const body = (r.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
  console.log(`\n=== ${name} ${JSON.stringify(args)} ===\n${body}`);
}
await client.close();
