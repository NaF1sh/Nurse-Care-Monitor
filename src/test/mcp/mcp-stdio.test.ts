// @vitest-environment node
/**
 * Launches each of the five MCP servers through its own entry file as a separate stdio process,
 * exactly as Claude Code or MCP Inspector would, then discovers its tools and calls one tool that
 * works offline. Network endpoints point at a closed local port, so no real service is contacted:
 * the monitoring and analytics tools fall back to the fictional sample shift.
 */
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../..");
const OFFLINE_ENV = {
  ...(process.env as Record<string, string>),
  NURSECARE_SUPABASE_URL: "http://127.0.0.1:9",
  NURSECARE_SUPABASE_KEY: "offline-test-key",
  GRADIO_SPACE_URL: "http://127.0.0.1:9",
  GEMINI_API_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  NURSECARE_ACCESS_TOKEN: "",
};

const CASES: [string, string, number, string, Record<string, unknown>][] = [
  ["mcp/nursecare-server.ts", "nursecare", 4, "get_ward_status", {}],
  ["mcp/knowledge-server.ts", "nursecare-knowledge", 4, "list_knowledge_sources", {}],
  [
    "mcp/ml-diagnostics-server.ts",
    "nursecare-ml-diagnostics",
    4,
    "get_model_metadata",
    { include_live_config: false },
  ],
  ["mcp/analytics-server.ts", "nursecare-analytics", 4, "get_workload_summary", { ward: "ICU" }],
  ["mcp/system-server.ts", "nursecare-system", 4, "get_system_capabilities", {}],
];

describe("stdio launch of every server", () => {
  for (const [entry, name, toolCount, tool, args] of CASES) {
    it(`${entry}: starts, lists ${toolCount} tools and runs ${tool}`, async () => {
      const client = new Client({ name: "nursecare-stdio-test", version: "1.0.0" });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ["--import", "tsx", entry],
          cwd: root,
          env: OFFLINE_ENV,
          stderr: "pipe",
        }),
      );
      try {
        expect(client.getServerVersion()?.name).toBe(name);
        const { tools } = await client.listTools();
        expect(tools).toHaveLength(toolCount);
        const r = (await client.callTool({ name: tool, arguments: args })) as {
          isError?: boolean;
          structuredContent?: unknown;
          content: { text?: string }[];
        };
        expect(r.isError, r.content.map((c) => c.text).join("\n")).toBeFalsy();
        expect(r.structuredContent).toBeTypeOf("object");
      } finally {
        await client.close();
      }
    }, 60_000);
  }
});
