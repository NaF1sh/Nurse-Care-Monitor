// @vitest-environment node
/**
 * MCP integration tests for the five NurseCare servers, through a real MCP client over the SDK's
 * in-memory transport, against the isolated environment in ./harness.ts (embedded Postgres with the
 * real migrations and RLS, fictional fixtures, test doubles for the model Space and embeddings).
 * Covers: tool discovery and schemas, successful execution of every tool, hospital isolation,
 * read-only behaviour, no predict/reset calls, and no credential leakage.
 */
import type { PGlite } from "@electric-sql/pglite";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAnalyticsServer } from "../../../mcp/servers/analytics";
import { createKnowledgeServer } from "../../../mcp/servers/knowledge";
import { createMlDiagnosticsServer } from "../../../mcp/servers/ml-diagnostics";
import { createMonitoringServer } from "../../../mcp/servers/monitoring";
import { createSystemServer } from "../../../mcp/servers/system";
import type { McpConfig } from "../../../mcp/lib/config";
import {
  config,
  connect,
  createDatabase,
  createFetch,
  HOSPITAL_A,
  HOSPITAL_B,
  PUBLISHABLE,
  SERVICE,
  textOf,
  userToken,
  type CallResult,
  type RequestLog,
} from "./harness";

let db: PGlite;
let log: RequestLog[] = [];
const outputs: string[] = [];

beforeAll(async () => {
  process.env["SUPABASE_URL"] = "http://pg.test";
  process.env["SUPABASE_SERVICE_ROLE_KEY"] = SERVICE;
  delete process.env["GRADIO_SPACE_URL"];
  db = await createDatabase();
}, 180_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.close();
});
beforeEach(() => {
  log = [];
  vi.stubGlobal("fetch", createFetch(db, log));
});

const EXPECTED: Record<string, string[]> = {
  monitoring: ["get_ward_status", "list_nurses", "recommend_nurse", "get_band_history"],
  knowledge: [
    "search_handbook",
    "retrieve_document_section",
    "list_knowledge_sources",
    "get_retrieval_details",
  ],
  ml: [
    "get_model_health",
    "get_model_metadata",
    "get_calibration_status",
    "get_prediction_diagnostics",
  ],
  analytics: [
    "get_workload_summary",
    "get_strain_trends",
    "get_intervention_history",
    "get_notification_statistics",
  ],
  system: [
    "get_service_health",
    "get_scheduler_status",
    "get_database_health",
    "get_system_capabilities",
  ],
};
const FACTORIES = {
  monitoring: createMonitoringServer,
  knowledge: createKnowledgeServer,
  ml: createMlDiagnosticsServer,
  analytics: createAnalyticsServer,
  system: createSystemServer,
};

async function client(kind: keyof typeof FACTORIES, cfg: McpConfig = config()): Promise<Client> {
  return connect(FACTORIES[kind](cfg));
}
async function call(
  c: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<CallResult> {
  const r = (await c.callTool({ name, arguments: args })) as CallResult;
  outputs.push(JSON.stringify(r));
  return r;
}
async function ok(c: Client, name: string, args: Record<string, unknown> = {}) {
  const r = await call(c, name, args);
  expect(r.isError, textOf(r)).toBeFalsy();
  expect(r.structuredContent).toBeTypeOf("object");
  return r.structuredContent as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

describe("tool discovery", () => {
  for (const kind of Object.keys(EXPECTED) as (keyof typeof FACTORIES)[]) {
    it(`${kind}: lists exactly its four documented, read-only tools with schemas`, async () => {
      const c = await client(kind);
      const { tools } = await c.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([...EXPECTED[kind]!].sort());
      for (const t of tools) {
        expect(t.description!.length).toBeGreaterThan(60);
        expect(t.title ?? t.annotations?.title).toBeTruthy();
        expect(t.inputSchema.type).toBe("object");
        expect(t.outputSchema?.type).toBe("object");
        expect(t.annotations).toMatchObject({
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
        });
      }
      expect(c.getServerVersion()?.name).toMatch(/^nursecare/);
      expect(c.getInstructions()).toBeTruthy();
    });
  }
  it("tool names are unique across the ecosystem", () => {
    const all = Object.values(EXPECTED).flat();
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("1. NurseCare Monitoring", () => {
  it("get_ward_status: per-ward strain from the demo shift with live band stress", async () => {
    const d = await ok(await client("monitoring"), "get_ward_status");
    expect(d["wards"].map((w: { ward: string }) => w.ward)).toEqual(
      expect.arrayContaining(["ICU", "Emergency", "General", "Pediatrics", "Surgery"]),
    );
    expect(d["live_band_results"]).toBe(true);
    expect(d["report"]).toContain("Demo data: fictional nurses");
  });
  it("list_nurses: filters by ward", async () => {
    const d = await ok(await client("monitoring"), "list_nurses", { ward: "ICU" });
    expect(d["nurses"].length).toBe(4);
    expect(d["nurses"].every((n: { ward: string }) => n.ward === "ICU")).toBe(true);
  });
  it("recommend_nurse: ranks and never sends", async () => {
    const d = await ok(await client("monitoring"), "recommend_nurse", {
      ward: "ICU",
      need: "admission",
      urgent: true,
    });
    expect(d["report"]).toMatch(/Urgent New admission on ICU/);
    expect(d["report"]).toContain("the charge nurse decides");
  });
  it("get_band_history: model states from stored results", async () => {
    const d = await ok(await client("monitoring"), "get_band_history", {
      nurse: "Ayesha",
      minutes: 60,
    });
    expect(d["report"]).toMatch(/Ayesha \(ICU\), last 60 min: \d+ AI results/);
    expect(d["report"]).toContain("ALERT");
  });
});

describe("2. Knowledge & RAG", () => {
  it("search_handbook: real hybrid SQL (pgvector + full text + RRF) returns cited passages", async () => {
    const d = await ok(await client("knowledge"), "search_handbook", {
      query: "who can see stress numbers managers",
      limit: 3,
    });
    expect(d["results"]).toHaveLength(3);
    expect(d["results"][0].citation).toMatch(/^\[.+ > .+\]$/);
    expect(d["results"].map((r: { document: string }) => r.document)).toContain(
      "Privacy and who sees what",
    );
    expect(d["index"]).toMatchObject({ checked: true, up_to_date: true, stale_chunks: 0 });
    expect(log.some((l) => l.path === "rpc/match_knowledge" && l.role === "service_role")).toBe(
      true,
    );
  });
  it("retrieve_document_section: exact indexed text, by heading or chunk id", async () => {
    const c = await client("knowledge");
    const d = await ok(c, "retrieve_document_section", {
      document_id: "privacy",
      section: "Consent and deleting data",
    });
    expect(d["sections"][0].content).toContain("delete their own data");
    const whole = await ok(c, "retrieve_document_section", { document_id: "capacity" });
    expect(whole["sections"].length).toBe(4);
    const bad = await call(c, "retrieve_document_section", { document_id: "nope" });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/^unknown_document:/);
  });
  it("list_knowledge_sources: corpus, pipeline and index status", async () => {
    const d = await ok(await client("knowledge"), "list_knowledge_sources");
    expect(d["documents"]).toHaveLength(6);
    expect(d["total_chunks"]).toBe(30);
    expect(d["pipeline"].embedding_model).toBe("gemini-embedding-001");
    expect(d["index"]).toMatchObject({ checked: true, indexed_chunks: 30, up_to_date: true });
  });
  it("get_retrieval_details: fused ranks, similarity ranks and keyword matches", async () => {
    const d = await ok(await client("knowledge"), "get_retrieval_details", {
      query: "missed breaks",
      limit: 5,
    });
    expect(d["results"]).toHaveLength(5);
    expect(d["keyword_matched_chunks"]).toBeGreaterThan(0);
    expect(d["results"].some((r: { keyword_match: boolean }) => r.keyword_match)).toBe(true);
    expect(d["results"].map((r: { fused_rank: number }) => r.fused_rank)).toEqual([1, 2, 3, 4, 5]);
  });
  it("without retrieval credentials, search tools fail clearly and offline tools still work", async () => {
    const c = await client(
      "knowledge",
      config({ geminiKey: undefined, serviceRoleConfigured: false }),
    );
    const r = await call(c, "search_handbook", { query: "privacy" });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/^retrieval_not_configured:/);
    const d = await ok(c, "list_knowledge_sources");
    expect(d["index"].checked).toBe(false);
  });
  it("never writes or re-indexes the knowledge table", async () => {
    const c = await client("knowledge");
    await ok(c, "search_handbook", { query: "rest and recovery" });
    expect(
      log
        .filter((l) => l.host === "database")
        .every((l) => l.method === "GET" || l.path === "rpc/match_knowledge"),
    ).toBe(true);
  });
});

describe("3. ML Diagnostics (read-only)", () => {
  it("get_model_health: health function only", async () => {
    const d = await ok(await client("ml"), "get_model_health");
    expect(d).toMatchObject({
      reachable: true,
      model_loaded: true,
      status: "ready",
      calibration_minutes: 1,
    });
  });
  it("get_model_health: reports an unreachable Space as a result, not a crash", async () => {
    vi.stubGlobal("fetch", createFetch(db, log, { gradio: "down" }));
    const d = await ok(await client("ml"), "get_model_health");
    expect(d["reachable"]).toBe(false);
  });
  it("get_model_metadata: documented limitations, truthfully", async () => {
    const d = await ok(await client("ml"), "get_model_metadata", { include_live_config: true });
    expect(d["facts"].artifact_metadata_claims.pooled_auroc).toBe(0.4982);
    expect(d["facts"].decision_logic.enter_threshold).toBe(0.13);
    expect(d["facts"].input_distribution_mismatch.acc_magnitude.training_feature_mean).toBeCloseTo(
      64.51,
    );
    expect(d["facts"].clinical_validity).toMatch(/Not clinically validated/);
    expect(d["live_config"].sample_rate_hz).toBe(4);
  });
  it("get_calibration_status: per band phase and model-reported calibration length", async () => {
    const d = await ok(await client("ml"), "get_calibration_status");
    expect(d["counts"]).toEqual({ calibrating: 1, prediction: 4, idle: 0, error: 0 });
    expect(d["model_calibration_minutes"]).toBe(1);
    const one = await ok(await client("ml"), "get_calibration_status", { nurse: "Salma" });
    expect(one["bands"]).toHaveLength(1);
    expect(one["bands"][0].phase).toBe("calibrating");
  });
  it("get_prediction_diagnostics: counts, states, cadence and input mismatch", async () => {
    const d = await ok(await client("ml"), "get_prediction_diagnostics", { minutes: 60 });
    expect(d["overall"].prediction_results).toBe(4 * 58);
    expect(d["overall"].model_states.ALERT).toBe(30);
    expect(d["overall"].cadence_seconds.median_gap).toBeCloseTo(60, 0);
    expect(d["overall"].share_above_enter_threshold).toBe(1);
    expect(d["overall"].inputs_sent.standardized_vs_training.temp).toBeGreaterThan(1.5);
    expect(d["interpretation"].join(" ")).toContain("not diagnoses");
  });
  it("unknown nurse is a clear tool error", async () => {
    const r = await call(await client("ml"), "get_prediction_diagnostics", { nurse: "Nobody" });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/^unknown_nurse:/);
  });
  it("never calls predict or reset_subject on the model", async () => {
    const c = await client("ml");
    for (const t of EXPECTED["ml"]!) await call(c, t, {});
    const modelCalls = log.filter((l) => l.host === "model-space").map((l) => l.path);
    expect(modelCalls.length).toBeGreaterThan(0);
    expect(new Set(modelCalls)).toEqual(new Set(["health"]));
  });
});

describe("4. Operational Analytics", () => {
  it("get_workload_summary: per-ward drivers", async () => {
    const d = await ok(await client("analytics"), "get_workload_summary");
    const general = d["wards"].find((w: { ward: string }) => w.ward === "General");
    expect(general).toMatchObject({ nurses_on_duty: 3, patients: 30, high_acuity_patients: 4 });
    expect(d["safe_weighted_patients_per_nurse"]).toBe(8);
    const bad = await call(await client("analytics"), "get_workload_summary", { ward: "Nowhere" });
    expect(textOf(bad)).toMatch(/^unknown_ward:/);
  });
  it("get_strain_trends: bucketed results per ward", async () => {
    const d = await ok(await client("analytics"), "get_strain_trends", {
      minutes: 60,
      bucket_minutes: 15,
    });
    const icu = d["wards"].find((w: { ward: string }) => w.ward === "ICU");
    expect(icu.buckets).toHaveLength(4);
    expect(icu.trend).toBe("rising");
    expect(icu.today_minutes).toEqual({ normal: 40, moderate: 0, high: 20 });
  });
  it("get_intervention_history (demo): latest rest and raised-stress periods", async () => {
    const d = await ok(await client("analytics"), "get_intervention_history", { days: 1 });
    expect(d["scope"]).toBe("demo");
    const ayesha = d["demo_bands"].find((b: { code: string }) => b.code === "N-001");
    expect(ayesha.rest.active).toBe(true);
    expect(
      d["demo_bands"].find((b: { code: string }) => b.code === "N-004").raised_stress.active,
    ).toBe(false);
  });
  it("get_intervention_history (hospital): RLS-scoped aggregates without notes", async () => {
    const d = await ok(
      await client("analytics", config({ accessToken: userToken(1) })),
      "get_intervention_history",
      { hospital_id: HOSPITAL_A, days: 7 },
    );
    expect(d["hospital"]).toMatchObject({
      your_role: "hospital_admin",
      total_actions: 2,
      distinct_nurses: 1,
      by_type: { checked: 1, recommend_rest: 1 },
    });
    expect(JSON.stringify(d)).not.toContain("Synthetic note");
    expect(
      log
        .filter((l) => l.path.startsWith("manual_actions"))
        .every((l) => l.role === "authenticated"),
    ).toBe(true);
  });
  it("get_notification_statistics: hospital admin sees hospital A only, never message text", async () => {
    const d = await ok(
      await client("analytics", config({ accessToken: userToken(1) })),
      "get_notification_statistics",
      { hospital_id: HOSPITAL_A, days: 7 },
    );
    expect(d).toMatchObject({
      your_role: "hospital_admin",
      total: 4,
      by_priority: { normal: 3, urgent: 1 },
      responses: { acknowledged: 1, accepted: 1, none: 2 },
    });
    expect(d["ack_rate_where_required"]).toBeCloseTo(2 / 3, 3);
    expect(d["unanswered_older_than_15_min"]).toBe(1);
    expect(d["by_priority"]["critical"]).toBeUndefined(); // hospital B's critical notification is not visible
    expect(JSON.stringify(d)).not.toMatch(/Synthetic (subject|message)/);
  });
  it("RLS narrows a nurse to her own notifications", async () => {
    const d = await ok(
      await client("analytics", config({ accessToken: userToken(4) })),
      "get_notification_statistics",
      { hospital_id: HOSPITAL_A, days: 7 },
    );
    expect(d["your_role"]).toBe("nurse");
    expect(d["total"]).toBe(2);
  });
  it("hospital isolation: another hospital's admin and outsiders are refused", async () => {
    for (const user of [7, 16]) {
      const r = await call(
        await client("analytics", config({ accessToken: userToken(user) })),
        "get_notification_statistics",
        { hospital_id: HOSPITAL_A },
      );
      expect(r.isError).toBe(true);
      expect(textOf(r)).toMatch(/^not_a_member:/);
    }
    const b = await ok(
      await client("analytics", config({ accessToken: userToken(7) })),
      "get_notification_statistics",
      { hospital_id: HOSPITAL_B, days: 7 },
    );
    expect(b["total"]).toBe(1);
  });
  it("hospital scope without a session token is refused, never widened", async () => {
    const r = await call(await client("analytics"), "get_intervention_history", {
      hospital_id: HOSPITAL_A,
    });
    expect(textOf(r)).toMatch(/^auth_required:/);
  });
});

describe("5. System Diagnostics", () => {
  it("get_service_health: database and model up", async () => {
    const d = await ok(await client("system"), "get_service_health");
    expect(d["overall"]).toBe("ok");
    expect(d["services"].database_api.status).toBe("ok");
    expect(d["services"].knowledge_retrieval.configured).toBe(true);
  });
  it("get_service_health: degraded when the model Space is down", async () => {
    vi.stubGlobal("fetch", createFetch(db, log, { gradio: "down" }));
    const d = await ok(await client("system"), "get_service_health");
    expect(d["overall"]).toBe("degraded");
  });
  it("get_scheduler_status: running with about one result per band per minute", async () => {
    const d = await ok(await client("system"), "get_scheduler_status", { minutes: 30 });
    expect(d["status"]).toBe("running");
    expect(
      d["bands"].find((b: { code: string }) => b.code === "N-002").results_in_window,
    ).toBeGreaterThanOrEqual(30);
  });
  it("get_database_health: public tables readable, every tenant table isolated from the public key", async () => {
    const d = await ok(await client("system"), "get_database_health");
    expect(d["reachable"]).toBe(true);
    expect(d["public_tables"].every((t: { readable: boolean }) => t.readable)).toBe(true);
    expect(d["isolation_ok"]).toBe(true);
    expect(d["isolation_probes"].map((p: { result: string }) => p.result)).not.toContain(
      "ROWS_EXPOSED",
    );
    expect(d["repository_migrations"]).toContain("0005_knowledge_rag.sql");
    expect(log.filter((l) => l.host === "database").every((l) => l.role === "anon")).toBe(true);
  });
  it("get_system_capabilities: discovers all 5 servers and 20 read-only tools over MCP", async () => {
    const d = await ok(await client("system"), "get_system_capabilities");
    expect(d["servers"]).toHaveLength(5);
    expect(d["total_tools"]).toBe(20);
    expect(
      d["servers"]
        .flatMap((s: { tools: { read_only: boolean }[] }) => s.tools)
        .every((t: { read_only: boolean }) => t.read_only),
    ).toBe(true);
    expect(d["configured"]).toEqual({
      database: true,
      hospital_scope_token: false,
      knowledge_retrieval: true,
      custom_model_space: false,
    });
  });
});

describe("ecosystem safety", () => {
  it("no response anywhere contains a key, token, endpoint or connection string", () => {
    expect(outputs.length).toBeGreaterThan(30);
    const all = outputs.join("\n");
    for (const secret of [
      PUBLISHABLE,
      SERVICE,
      "test-gemini-key",
      "pg.test",
      "hf.space",
      userToken(1),
    ])
      expect(all).not.toContain(secret);
    expect(all).not.toMatch(/eyJ[\w-]+\.[\w-]+\./);
  });
});
