// Streamable HTTP gateway for the five NurseCare MCP servers, for serverless hosting (Vercel), where
// stdio subprocesses cannot be spawned. Each POST /api/mcp/<server-id> is one stateless MCP exchange:
// a fresh McpServer (the same factory the stdio entry uses) is connected to the SDK's Web Standard
// Streamable HTTP transport, handles the JSON-RPC message and is closed. The stdio entries are unchanged.
//
// Public-demo policy enforced here, before the MCP server sees anything:
// - only the MCP methods needed for discovery and tool calls (no arbitrary methods, no batches);
// - bounded body size, per-client rate limits and an execution timeout;
// - no caller credentials are accepted: hospital-scoped tools refuse (auth_required), so the public
//   gateway can only read fictional demo data and the handbook. Server secrets never leave the server.
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { SERVERS } from "../catalog";
import { loadConfig } from "./config";

const MAX_BODY_BYTES = 32 * 1024;
const TIMEOUT_MS = 25_000;
const ALLOWED_METHODS = new Set([
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
  "tools/call",
]);
/** Per client and minute: tool calls, and all requests. Best effort: counted per server instance. */
export const LIMITS = { callsPerMinute: 20, requestsPerMinute: 120 } as const;

const buckets = new Map<string, { start: number; calls: number; requests: number }>();

function rateLimited(client: string, isCall: boolean, now = Date.now()): boolean {
  if (buckets.size > 5000)
    for (const [k, v] of buckets) if (now - v.start > 60_000) buckets.delete(k);
  let b = buckets.get(client);
  if (!b || now - b.start > 60_000) {
    b = { start: now, calls: 0, requests: 0 };
    buckets.set(client, b);
  }
  b.requests++;
  if (isCall) b.calls++;
  return b.requests > LIMITS.requestsPerMinute || (isCall && b.calls > LIMITS.callsPerMinute);
}

/** Test hook: clear rate-limit counters. */
export function resetRateLimits() {
  buckets.clear();
}

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
const rpcError = (
  status: number,
  code: number,
  message: string,
  id: unknown = null,
  extra: Record<string, string> = {},
) => json(status, { jsonrpc: "2.0", error: { code, message }, id }, extra);

function clientKey(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || request.headers.get("x-real-ip") || "unknown";
}

/** Server ids the gateway serves (from mcp/catalog.ts). */
export const GATEWAY_SERVER_IDS = SERVERS.map((s) => s.id);

export async function handleMcpHttp(request: Request, serverId: string): Promise<Response> {
  const entry = SERVERS.find((s) => s.id === serverId);
  if (!entry)
    return rpcError(404, -32601, `Unknown MCP server. Available: ${GATEWAY_SERVER_IDS.join(", ")}`);
  // Stateless gateway: no standalone SSE stream (GET) and no sessions to delete (DELETE).
  if (request.method !== "POST")
    return rpcError(
      405,
      -32000,
      "Method not allowed: this stateless MCP endpoint accepts POST only.",
      null,
      { allow: "POST" },
    );
  if (!(request.headers.get("content-type") ?? "").includes("application/json"))
    return rpcError(415, -32700, "Content-Type must be application/json.");
  if (request.headers.get("authorization"))
    return rpcError(
      401,
      -32001,
      "The public MCP gateway does not accept credentials; it serves demo data only.",
    );

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return rpcError(413, -32600, "Request body too large.");
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return rpcError(413, -32600, "Request body too large.");
  let message: {
    jsonrpc?: unknown;
    method?: unknown;
    id?: unknown;
    params?: { name?: unknown; arguments?: unknown };
  };
  try {
    message = JSON.parse(text) as typeof message;
  } catch {
    return rpcError(400, -32700, "Parse error: body is not valid JSON.");
  }
  if (
    Array.isArray(message) ||
    !message ||
    typeof message !== "object" ||
    message.jsonrpc !== "2.0" ||
    typeof message.method !== "string"
  ) {
    return rpcError(
      400,
      -32600,
      "Invalid request: send one JSON-RPC 2.0 message (batches are not accepted).",
    );
  }
  if (!ALLOWED_METHODS.has(message.method))
    return rpcError(
      400,
      -32601,
      `Method not allowed on the public gateway: ${message.method.slice(0, 40)}`,
      message.id ?? null,
    );
  const isCall = message.method === "tools/call";
  if (isCall) {
    const p = message.params;
    if (
      !p ||
      typeof p.name !== "string" ||
      !/^[a-z_]{1,64}$/.test(p.name) ||
      (p.arguments !== undefined &&
        (typeof p.arguments !== "object" || p.arguments === null || Array.isArray(p.arguments)))
    ) {
      return rpcError(
        400,
        -32602,
        "Invalid tools/call params: name must be a tool name and arguments an object.",
        message.id ?? null,
      );
    }
  }
  if (rateLimited(clientKey(request), isCall)) {
    return rpcError(
      429,
      -32002,
      `Rate limit: at most ${LIMITS.callsPerMinute} tool calls and ${LIMITS.requestsPerMinute} requests per minute.`,
      message.id ?? null,
      { "retry-after": "60" },
    );
  }

  const cfg = { ...loadConfig(), accessToken: undefined };
  const server = await entry.create(cfg);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true }); // no sessionIdGenerator: stateless;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await server.connect(transport);
    const timeout = new Promise<Response>((resolve) => {
      timer = setTimeout(
        () =>
          resolve(
            rpcError(
              504,
              -32003,
              `Tool execution exceeded ${TIMEOUT_MS / 1000} s and was abandoned. No data was changed.`,
              message.id ?? null,
            ),
          ),
        TIMEOUT_MS,
      );
    });
    const res = await Promise.race([
      transport.handleRequest(request, { parsedBody: message }),
      timeout,
    ]);
    const headers = new Headers(res.headers);
    headers.set("cache-control", "no-store");
    headers.set("x-content-type-options", "nosniff");
    return new Response(res.body, { status: res.status, headers });
  } finally {
    if (timer) clearTimeout(timer);
    await server.close().catch(() => {});
  }
}
