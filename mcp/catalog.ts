// The five NurseCare MCP servers: one place for names, launch scripts and factories.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpConfig } from "./lib/config";

export interface ServerEntry {
  id: string;
  script: string;
  entry: string;
  purpose: string;
  create: (cfg: McpConfig) => Promise<McpServer>;
}

export const SERVERS: ServerEntry[] = [
  {
    id: "nursecare",
    script: "mcp:monitoring",
    entry: "mcp/nursecare-server.ts",
    purpose: "Ward capacity, nurses on shift, fair recommendations and band history (demo).",
    create: async (c) => (await import("./servers/monitoring")).createMonitoringServer(c),
  },
  {
    id: "nursecare-knowledge",
    script: "mcp:knowledge",
    entry: "mcp/knowledge-server.ts",
    purpose: "Handbook search and reading through the production hybrid RAG pipeline.",
    create: async (c) => (await import("./servers/knowledge")).createKnowledgeServer(c),
  },
  {
    id: "nursecare-ml-diagnostics",
    script: "mcp:ml",
    entry: "mcp/ml-diagnostics-server.ts",
    purpose:
      "Read-only model health, documented limitations, calibration and prediction behaviour.",
    create: async (c) => (await import("./servers/ml-diagnostics")).createMlDiagnosticsServer(c),
  },
  {
    id: "nursecare-analytics",
    script: "mcp:analytics",
    entry: "mcp/analytics-server.ts",
    purpose:
      "Workload, strain trends, interventions and notification statistics (demo or RLS-scoped hospital).",
    create: async (c) => (await import("./servers/analytics")).createAnalyticsServer(c),
  },
  {
    id: "nursecare-system",
    script: "mcp:system",
    entry: "mcp/system-server.ts",
    purpose: "Service, scheduler and database health, and what this MCP ecosystem can do.",
    create: async (c) => (await import("./servers/system")).createSystemServer(c),
  },
];
