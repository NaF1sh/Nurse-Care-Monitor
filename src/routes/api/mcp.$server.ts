// Public Streamable HTTP endpoint for the five read-only NurseCare MCP servers (stateless, POST only).
// Policy, limits and transport live in mcp/lib/http-gateway.ts; see MCP-VERIFICATION.md.
import { createFileRoute } from "@tanstack/react-router";

const handle = async ({ request, params }: { request: Request; params: { server: string } }) => {
  const { handleMcpHttp } = await import("../../../mcp/lib/http-gateway");
  return handleMcpHttp(request, params.server);
};

export const Route = createFileRoute("/api/mcp/$server")({
  server: { handlers: { POST: handle, GET: handle, DELETE: handle } },
});
