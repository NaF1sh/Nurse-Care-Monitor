// @vitest-environment node
/**
 * The website's Streamable HTTP MCP gateway (/api/mcp/<server>), exercised by the official SDK
 * client's StreamableHTTPClientTransport. The client's HTTP requests are routed into the real gateway
 * handler; the servers behind it read the isolated database from ./harness.ts. Covers discovery and
 * execution of all 20 tools through the gateway, and every rejection path of the public policy.
 */
import type { PGlite } from "@electric-sql/pglite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleMcpHttp, LIMITS, resetRateLimits } from "../../../mcp/lib/http-gateway";
import { createDatabase, createFetch, PUBLISHABLE, SERVICE, type RequestLog } from "./harness";

const SITE = "https://wecare.example";
let db: PGlite;
let log: RequestLog[] = [];

/** Network stub: /api/mcp/* goes to the gateway handler; everything else to the isolated services. */
function siteFetch(services: ReturnType<typeof createFetch>) {
  return async (input: string | URL | Request, init: RequestInit = {}) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    if (url.origin === SITE && url.pathname.startsWith("/api/mcp/"))
      return handleMcpHttp(req, url.pathname.slice("/api/mcp/".length));
    return services(input, init);
  };
}

beforeAll(async () => {
  process.env["SUPABASE_URL"] = "http://pg.test";
  process.env["VITE_SUPABASE_URL"] = "http://pg.test";
  process.env["NURSECARE_SUPABASE_URL"] = "http://pg.test";
  process.env["NURSECARE_SUPABASE_KEY"] = PUBLISHABLE;
  process.env["SUPABASE_SERVICE_ROLE_KEY"] = SERVICE;
  process.env["GEMINI_API_KEY"] = "test-gemini-key";
  process.env["NURSECARE_ACCESS_TOKEN"] = "must-never-be-used-by-the-gateway";
  delete process.env["GRADIO_SPACE_URL"];
  db = await createDatabase();
}, 180_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  delete process.env["NURSECARE_ACCESS_TOKEN"];
  await db?.close();
});
beforeEach(() => {
  log = [];
  resetRateLimits();
  vi.stubGlobal("fetch", siteFetch(createFetch(db, log)));
});

async function client(server: string): Promise<Client> {
  const c = new Client({ name: "gateway-test", version: "1.0.0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`/api/mcp/${server}`, SITE)));
  return c;
}

const CALLS: Record<string, [string, Record<string, unknown>][]> = {
  nursecare: [
    ["get_ward_status", {}],
    ["list_nurses", { ward: "ICU" }],
    ["recommend_nurse", { ward: "ICU", need: "admission", urgent: true }],
    ["get_band_history", { nurse: "Ayesha", minutes: 60 }],
  ],
  "nursecare-knowledge": [
    ["search_handbook", { query: "who can see stress numbers", limit: 3 }],
    ["retrieve_document_section", { document_id: "privacy" }],
    ["list_knowledge_sources", {}],
    ["get_retrieval_details", { query: "missed breaks", limit: 5 }],
  ],
  "nursecare-ml-diagnostics": [
    ["get_model_health", {}],
    ["get_model_metadata", { include_live_config: true }],
    ["get_calibration_status", {}],
    ["get_prediction_diagnostics", { minutes: 60 }],
  ],
  "nursecare-analytics": [
    ["get_workload_summary", {}],
    ["get_strain_trends", { minutes: 60, bucket_minutes: 15 }],
    ["get_intervention_history", { days: 7 }],
  ],
  "nursecare-system": [
    ["get_service_health", {}],
    ["get_scheduler_status", { minutes: 30 }],
    ["get_database_health", {}],
    ["get_system_capabilities", {}],
  ],
};

describe("gateway: discovery and execution over Streamable HTTP", () => {
  for (const [server, calls] of Object.entries(CALLS)) {
    it(`${server}: initialize, list 4 tools, run its tools`, async () => {
      const c = await client(server);
      expect(c.getServerVersion()?.name).toBe(server);
      const { tools } = await c.listTools();
      expect(tools).toHaveLength(4);
      for (const [name, args] of calls) {
        resetRateLimits();
        const r = (await c.callTool({ name, arguments: args })) as {
          isError?: boolean;
          structuredContent?: unknown;
          content: { text?: string }[];
        };
        expect(r.isError, `${name}: ${r.content.map((x) => x.text).join(" ")}`).toBeFalsy();
        expect(r.structuredContent).toBeTypeOf("object");
      }
      await c.close();
    });
  }

  it("20th tool: get_notification_statistics runs and is refused as hospital data (no credentials via the gateway)", async () => {
    const c = await client("nursecare-analytics");
    const r = (await c.callTool({
      name: "get_notification_statistics",
      arguments: { hospital_id: "10000000-0000-4000-8000-00000000000a" },
    })) as { isError?: boolean; content: { text?: string }[] };
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/^auth_required:/);
    // The server's NURSECARE_ACCESS_TOKEN is ignored: the gateway never reads hospital data.
    expect(log.some((l) => l.role === "authenticated")).toBe(false);
  });

  it("the model is reached only through health", async () => {
    const c = await client("nursecare-ml-diagnostics");
    for (const [name, args] of CALLS["nursecare-ml-diagnostics"]!)
      await c.callTool({ name, arguments: args });
    expect(new Set(log.filter((l) => l.host === "model-space").map((l) => l.path))).toEqual(
      new Set(["health"]),
    );
  });
});

describe("gateway: public policy rejections", () => {
  const post = (server: string, body: unknown, headers: Record<string, string> = {}) =>
    handleMcpHttp(
      new Request(`${SITE}/api/mcp/${server}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...headers,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      server,
    );
  const listMsg = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

  it("unknown server → 404", async () => {
    expect((await post("not-a-server", listMsg)).status).toBe(404);
  });
  it("GET and DELETE → 405", async () => {
    for (const method of ["GET", "DELETE"])
      expect(
        (await handleMcpHttp(new Request(`${SITE}/api/mcp/nursecare`, { method }), "nursecare"))
          .status,
      ).toBe(405);
  });
  it("credentials are rejected (401), never forwarded", async () => {
    const r = await post("nursecare-analytics", listMsg, {
      authorization: "Bearer eyJhbGciOi.fake.token",
    });
    expect(r.status).toBe(401);
  });
  it("non-JSON, bad JSON, batches and oversized bodies are rejected", async () => {
    expect(
      (
        await handleMcpHttp(
          new Request(`${SITE}/api/mcp/nursecare`, {
            method: "POST",
            headers: { "content-type": "text/plain" },
            body: "x",
          }),
          "nursecare",
        )
      ).status,
    ).toBe(415);
    expect((await post("nursecare", "{not json")).status).toBe(400);
    expect((await post("nursecare", [listMsg, listMsg])).status).toBe(400);
    expect(
      (await post("nursecare", { ...listMsg, params: { pad: "x".repeat(40_000) } })).status,
    ).toBe(413);
  });
  it("only discovery and tool-call methods are allowed", async () => {
    for (const method of [
      "resources/list",
      "prompts/get",
      "logging/setLevel",
      "completion/complete",
    ]) {
      const r = await post("nursecare", { jsonrpc: "2.0", id: 2, method, params: {} });
      expect(r.status).toBe(400);
      expect(((await r.json()) as { error: { code: number } }).error.code).toBe(-32601);
    }
  });
  it("malformed tools/call params are rejected before reaching a server", async () => {
    for (const params of [{}, { name: "../../etc" }, { name: "get_ward_status", arguments: [1] }]) {
      expect(
        (await post("nursecare", { jsonrpc: "2.0", id: 3, method: "tools/call", params })).status,
      ).toBe(400);
    }
  });
  it("unknown tool names return a genuine MCP error, not a fabricated result", async () => {
    const c = await client("nursecare");
    const r = (await c
      .callTool({ name: "drop_tables", arguments: {} })
      .catch((e: Error) => ({ thrown: e.message }))) as { isError?: boolean; thrown?: string };
    expect(r.thrown ?? (r.isError ? "error" : "")).toBeTruthy();
  });
  it("invalid tool arguments are rejected by the tool's schema", async () => {
    const c = await client("nursecare-ml-diagnostics");
    const r = (await c.callTool({
      name: "get_prediction_diagnostics",
      arguments: { minutes: 99999 },
    })) as { isError?: boolean };
    expect(r.isError).toBe(true);
  });
  it(`rate limit: more than ${LIMITS.callsPerMinute} tool calls a minute from one client → 429`, async () => {
    const call = {
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "list_knowledge_sources", arguments: {} },
    };
    const statuses: number[] = [];
    for (let i = 0; i < LIMITS.callsPerMinute + 1; i++)
      statuses.push(
        (await post("nursecare-knowledge", call, { "x-forwarded-for": "203.0.113.7" })).status,
      );
    expect(statuses.slice(0, LIMITS.callsPerMinute).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect(
      (await post("nursecare-knowledge", call, { "x-forwarded-for": "203.0.113.8" })).status,
    ).toBe(200);
  });
  it("responses carry no secrets and are not cacheable", async () => {
    const r = await post("nursecare-system", {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_system_capabilities", arguments: {} },
    });
    const text = await r.text();
    expect(r.headers.get("cache-control")).toBe("no-store");
    for (const s of [
      PUBLISHABLE,
      SERVICE,
      "test-gemini-key",
      "must-never-be-used-by-the-gateway",
      "pg.test",
    ])
      expect(text).not.toContain(s);
  });
});
