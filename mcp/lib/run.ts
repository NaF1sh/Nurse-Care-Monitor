// Starts one NurseCare MCP server on stdio (the client launches it as a local process).
// Logs go to stderr only; stdout carries the MCP protocol.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { loadConfig, type McpConfig } from "./config";

export async function runStdio(create: (cfg: McpConfig) => McpServer): Promise<void> {
  const server = create(loadConfig());
  await server.connect(new StdioServerTransport());
  const stop = async () => {
    await server.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
