// 5. System Diagnostics MCP: is NurseCare working right now? Service reachability, the minute
// scheduler that drives the demo bands, database reachability and isolation probes, and a
// self-describing catalogue of the MCP ecosystem. Reports flags and timings, never endpoints or secrets.
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { KNOWLEDGE_VERSION } from "../../src/lib/knowledge";
import type { McpConfig } from "../lib/config";
import { readBandHistory, readBandStates } from "../lib/demo-data";
import { restCount } from "../lib/rest";
import { ageSeconds, nowIso, registerReadOnly, ToolError } from "../lib/tool";
import { healthSchema, readModelHealth } from "./ml-diagnostics";

export const SYSTEM_INFO = { name: "nursecare-system", version: "1.0.0" } as const;

/** Tables the public (publishable-key) role must be able to read, and tables it must NOT see rows of. */
/** Public tables are probed with a granted column (anon has column-level grants on demo_band_state). */
const PUBLIC_TABLES = ["demo_band_state", "demo_band_history"];
const PROTECTED_TABLES = [
  "hospitals",
  "hospital_memberships",
  "nurses",
  "sensor_readings",
  "predictions",
  "manual_actions",
  "nurse_notifications",
  "push_devices",
  "consent_records",
  "audit_logs",
  "simulated_band_links",
  "knowledge_chunks",
];

/** Repository migration files, or null where the source tree is not deployed (serverless bundles). */
function repoMigrations(): string[] | null {
  try {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "drizzle", "migrations");
    return readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
  } catch {
    return null;
  }
}

export function createSystemServer(cfg: McpConfig): McpServer {
  const server = new McpServer(SYSTEM_INFO, {
    instructions:
      "Operational health of NurseCare Monitor: services, the demo scheduler, the database and this MCP ecosystem. All checks are read-only probes. Results never include endpoints, keys or connection strings.",
  });

  registerReadOnly(
    server,
    "get_service_health",
    {
      title: "Service health",
      description:
        "Probes NurseCare's dependencies: the database API (public read with latency), the AI model Space (read-only health call), and whether hybrid retrieval and push notifications are configured for this server. Returns an overall status.",
      inputSchema: {},
      outputSchema: {
        overall: z.enum(["ok", "degraded", "down"]),
        services: z.object({
          database_api: z.object({
            status: z.enum(["ok", "down"]),
            http_status: z.number().nullable(),
            latency_ms: z.number(),
          }),
          model_space: healthSchema,
          knowledge_retrieval: z.object({ configured: z.boolean(), note: z.string() }),
          push_notifications: z.object({ configured_here: z.boolean(), note: z.string() }),
        }),
        checked_at: z.string(),
      },
      openWorld: true,
    },
    async () => {
      const [db, model] = await Promise.all([
        restCount(cfg, "demo_band_state", "public", "code"),
        readModelHealth(),
      ]);
      const dbOk = db.status != null && db.status >= 200 && db.status < 300;
      const overall =
        !dbOk && !model.reachable
          ? ("down" as const)
          : dbOk && model.reachable && model.model_loaded
            ? ("ok" as const)
            : ("degraded" as const);
      return {
        summary: `Overall ${overall}: database ${dbOk ? "ok" : "down"} (${db.ms} ms), model ${model.reachable ? (model.model_loaded ? "loaded" : "not loaded") : "unreachable"} (${model.latency_ms} ms)`,
        data: {
          overall,
          services: {
            database_api: {
              status: dbOk ? "ok" : "down",
              http_status: db.status,
              latency_ms: db.ms,
            },
            model_space: model,
            knowledge_retrieval: {
              configured: !!(cfg.geminiKey && cfg.serviceRoleConfigured),
              note: "Needs GEMINI_API_KEY and SUPABASE_SERVICE_ROLE_KEY in the knowledge server's environment; the website has its own.",
            },
            push_notifications: {
              configured_here: cfg.firebaseConfigured,
              note: "Push is sent only by the deployed website (Firebase credentials live there); MCP servers never send notifications.",
            },
          },
          checked_at: nowIso(),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "get_scheduler_status",
    {
      title: "Scheduler status",
      description:
        "Whether the once-a-minute demo-band scheduler (Supabase pg_cron calling /api/demo-band-tick) is running: last tick age, per-band phase and freshness, and result cadence over a recent window (expected about one result per band per minute).",
      inputSchema: {
        minutes: z
          .number()
          .int()
          .min(5)
          .max(120)
          .default(30)
          .describe("Window for cadence (5-120 minutes)"),
      },
      outputSchema: {
        status: z.enum(["running", "delayed", "stopped", "unknown"]),
        last_tick_age_seconds: z.number().nullable(),
        expected_results_per_band: z.number(),
        bands: z.array(
          z.object({
            code: z.string(),
            phase: z.string(),
            updated_age_seconds: z.number().nullable(),
            result_age_seconds: z.number().nullable(),
            results_in_window: z.number(),
          }),
        ),
        notes: z.array(z.string()),
        checked_at: z.string(),
      },
      openWorld: true,
    },
    async ({ minutes }) => {
      const [states, hist] = await Promise.all([
        readBandStates(cfg),
        readBandHistory(cfg, minutes),
      ]);
      const now = Date.now();
      const ages = states
        .map((s) => ageSeconds(s.updated_at, now))
        .filter((v): v is number => v != null);
      const last = ages.length ? Math.min(...ages) : null;
      const status =
        last == null
          ? ("unknown" as const)
          : last <= 180
            ? ("running" as const)
            : last <= 600
              ? ("delayed" as const)
              : ("stopped" as const);
      const bands = states.map((s) => ({
        code: s.code,
        phase: s.phase,
        updated_age_seconds: ageSeconds(s.updated_at, now),
        result_age_seconds: ageSeconds(s.result_at, now),
        results_in_window: hist.rows.filter((r) => r.code === s.code).length,
      }));
      return {
        summary: `Scheduler ${status}${last != null ? `; last tick ${last} s ago` : ""}`,
        data: {
          status,
          last_tick_age_seconds: last,
          expected_results_per_band: minutes,
          bands,
          notes: [
            "Status from demo_band_state.updated_at: running <= 3 min, delayed <= 10 min, otherwise stopped.",
            "pg_cron job logs are not readable with the public key; this is inferred from the rows the scheduler writes.",
            "A run that goes idle for over 5 minutes restarts calibration with fresh model subjects on the next tick.",
          ],
          checked_at: nowIso(),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "get_database_health",
    {
      title: "Database health and isolation",
      description:
        "Reads row counts from the public demo tables with latency, and probes every tenant and server-only table with the public key to confirm row-level security returns no rows (hospital isolation). Also lists the repository's migration files.",
      inputSchema: {},
      outputSchema: {
        reachable: z.boolean(),
        public_tables: z.array(
          z.object({
            table: z.string(),
            readable: z.boolean(),
            rows: z.number().nullable(),
            latency_ms: z.number(),
          }),
        ),
        isolation_probes: z.array(
          z.object({
            table: z.string(),
            result: z.enum(["denied", "no_rows_visible", "ROWS_EXPOSED", "error"]),
            http_status: z.number().nullable(),
          }),
        ),
        isolation_ok: z.boolean(),
        latest_demo_result_age_seconds: z.number().nullable(),
        repository_migrations: z.array(z.string()).nullable(),
        notes: z.array(z.string()),
        checked_at: z.string(),
      },
      openWorld: true,
    },
    async () => {
      if (!cfg.supabaseUrl || !cfg.publishableKey)
        throw new ToolError("not_configured", "Supabase is not configured for this MCP server.");
      const pub = await Promise.all(
        PUBLIC_TABLES.map(async (t) => {
          const r = await restCount(cfg, t, "public", "code");
          return {
            table: t,
            readable: r.status != null && r.status < 300,
            rows: r.count,
            latency_ms: r.ms,
          };
        }),
      );
      const probes = await Promise.all(
        PROTECTED_TABLES.map(async (t) => {
          const r = await restCount(cfg, t);
          const result =
            r.status == null
              ? ("error" as const)
              : r.status >= 400
                ? ("denied" as const)
                : (r.count ?? 0) > 0
                  ? ("ROWS_EXPOSED" as const)
                  : ("no_rows_visible" as const);
          return { table: t, result, http_status: r.status };
        }),
      );
      const states = pub[0]!.readable ? await readBandStates(cfg).catch(() => []) : [];
      const latest = states
        .map((s) => ageSeconds(s.result_at))
        .filter((v): v is number => v != null);
      const reachable = pub.some((p) => p.readable);
      const isolationOk = probes.every(
        (p) => p.result === "denied" || p.result === "no_rows_visible",
      );
      return {
        summary: `Database ${reachable ? "reachable" : "unreachable"}; isolation ${isolationOk ? "OK" : "CHECK FAILED"} across ${probes.length} protected tables`,
        data: {
          reachable,
          public_tables: pub,
          isolation_probes: probes,
          isolation_ok: isolationOk,
          latest_demo_result_age_seconds: latest.length ? Math.min(...latest) : null,
          repository_migrations: repoMigrations(),
          notes: [
            "Probes use the public key, as an anonymous visitor would: tenant tables must be denied or show no rows.",
            "Which migrations are applied cannot be read with the public key; the list is the repository's.",
          ],
          checked_at: nowIso(),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "get_system_capabilities",
    {
      title: "System capabilities",
      description:
        "Self-description of the NurseCare MCP ecosystem: each server's purpose, launch script and tools (discovered live over MCP in-process), which optional capabilities are configured (as yes/no flags), the data scopes and the safety guarantees.",
      inputSchema: {},
      outputSchema: {
        servers: z.array(
          z.object({
            id: z.string(),
            version: z.string(),
            npm_script: z.string(),
            purpose: z.string(),
            tools: z.array(
              z.object({ name: z.string(), title: z.string().nullable(), read_only: z.boolean() }),
            ),
          }),
        ),
        total_tools: z.number(),
        configured: z.object({
          database: z.boolean(),
          hospital_scope_token: z.boolean(),
          knowledge_retrieval: z.boolean(),
          custom_model_space: z.boolean(),
        }),
        data_scopes: z.array(z.string()),
        safety: z.array(z.string()),
        handbook_version: z.string(),
        generated_at: z.string(),
      },
      openWorld: false,
    },
    async () => {
      const { SERVERS } = await import("../catalog");
      const servers = [];
      for (const s of SERVERS) {
        const srv = await s.create(cfg);
        const [a, b] = InMemoryTransport.createLinkedPair();
        const client = new Client({ name: "nursecare-system-introspection", version: "1.0.0" });
        await Promise.all([srv.connect(a), client.connect(b)]);
        const { tools } = await client.listTools();
        const version = client.getServerVersion()?.version ?? "unknown";
        await client.close();
        servers.push({
          id: s.id,
          version,
          npm_script: `npm run ${s.script}`,
          purpose: s.purpose,
          tools: tools.map((t) => ({
            name: t.name,
            title: t.title ?? t.annotations?.title ?? null,
            read_only: t.annotations?.readOnlyHint === true,
          })),
        });
      }
      return {
        summary: `${servers.length} servers, ${servers.reduce((n, s) => n + s.tools.length, 0)} tools, all read-only`,
        data: {
          servers,
          total_tools: servers.reduce((n, s) => n + s.tools.length, 0),
          configured: {
            database: !!(cfg.supabaseUrl && cfg.publishableKey),
            hospital_scope_token: !!cfg.accessToken,
            knowledge_retrieval: !!(cfg.geminiKey && cfg.serviceRoleConfigured),
            custom_model_space: cfg.customGradioSpace,
          },
          data_scopes: [
            "demo: fictional nurses, scripted workload and simulated bands, readable with the public key",
            "hospital: only with NURSECARE_ACCESS_TOKEN (the user's own session); row-level security enforces hospital isolation, roles and consent",
            "handbook: the repository's NurseCare handbook and its server-only vector index",
          ],
          safety: [
            "Every tool is read-only: REST reads are GET/HEAD only and the model is called only through its health function.",
            "No tool resets, retrains or replaces the model, sends readings, or sends notifications.",
            "Keys, tokens, endpoints and connection strings are never returned; errors are redacted.",
            "Model outputs are experimental (stored AUROC 0.4982) and never presented as diagnoses.",
          ],
          handbook_version: KNOWLEDGE_VERSION,
          generated_at: nowIso(),
        },
      };
    },
  );

  return server;
}
