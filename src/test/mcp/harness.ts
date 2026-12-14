// Isolated test environment for the NurseCare MCP servers. Nothing here touches a real service:
// - Database: embedded PostgreSQL 17 (PGlite + pgvector) running the repository's real migrations,
//   RLS policies and synthetic fixtures, behind a minimal PostgREST emulator. Every request runs in a
//   READ ONLY transaction as anon, authenticated (with the token's sub) or service_role, so RLS and
//   grants decide visibility exactly as on Supabase, and any write attempt would fail.
// - Model Space: a test double for the Gradio `health` function; predict/reset calls are recorded.
// - Gemini embeddings: a deterministic hashed bag-of-words test double (768 dims) used both to seed
//   knowledge_chunks and to embed queries, so the real match_knowledge SQL (pgvector + FTS + RRF) runs.
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { chunkHandbook, KNOWLEDGE_VERSION } from "@/lib/knowledge";
import type { McpConfig } from "../../../mcp/lib/config";

const root = path.resolve(__dirname, "../../..");
const sql = (p: string) => readFileSync(path.join(root, p), "utf8");

export const BASE = "http://pg.test";
export const PUBLISHABLE = "test-publishable-key";
export const SERVICE = "test-service-key";
export const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const HOSPITAL_A = "10000000-0000-4000-8000-00000000000a";
export const HOSPITAL_B = "10000000-0000-4000-8000-00000000000b";
const N = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A session-shaped token for a fixture user (unsigned: only the emulator reads it, as PostgREST would verify it). */
export function userToken(n: number): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub: U(n), role: "authenticated" })}.test`;
}

export function config(over: Partial<McpConfig> = {}): McpConfig {
  return {
    supabaseUrl: BASE,
    publishableKey: PUBLISHABLE,
    accessToken: undefined,
    geminiKey: "test-gemini-key",
    serviceRoleConfigured: true,
    firebaseConfigured: false,
    customGradioSpace: false,
    ...over,
  };
}

// ── Deterministic embedding test double ────────────────────────────────────────────────────────
export function fakeEmbed(text: string): number[] {
  const v = new Array<number>(768).fill(0);
  for (const w of text.toLowerCase().match(/[a-z]{3,}/g) ?? []) {
    let h = 2166136261;
    for (const c of w.slice(0, 6)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    v[Math.abs(h) % 768]! += 1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

// ── Database ───────────────────────────────────────────────────────────────────────────────────
export async function createDatabase(): Promise<PGlite> {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(sql("supabase/tests/supabase-shim.sql"));
  await db.exec(sql("drizzle/migrations/0000_nurse_stress_schema.sql"));
  await db.exec(sql("supabase/tests/legacy-seed.sql"));
  await db.exec(sql("drizzle/migrations/0001_multi_hospital_foundation.sql"));
  await db.exec(sql("drizzle/migrations/0002_nurse_notifications.sql"));
  await db.exec(sql("supabase/tests/multi-tenant-fixtures.sql"));
  await db.exec(sql("drizzle/migrations/0008_support_interventions.sql"));
  for (const m of ["0003_demo_band_simulation", "0004_demo_band_history"])
    await db.exec(sql(`drizzle/migrations/${m}.sql`));
  await db.exec(
    "CREATE SCHEMA IF NOT EXISTS extensions; GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;",
  );
  for (const m of [
    "0005_knowledge_rag",
    "0006_demo_band_rest",
    "0007_demo_band_stress",
    "0009_test_hospital_simulation",
  ])
    await db.exec(sql(`drizzle/migrations/${m}.sql`));
  await seedMcpFixtures(db);
  return db;
}

/** Synthetic, fictional rows for the MCP tools (as the trusted scheduler/server would write them). */
async function seedMcpFixtures(db: PGlite) {
  await db.exec(`
    UPDATE public.demo_band_state SET phase = 'prediction', calibration_status = 'active', subject_id = 'D-test-' || code,
      result_at = now() - interval '30 seconds', updated_at = now() - interval '20 seconds',
      model_state = CASE WHEN code IN ('N-001', 'N-004') THEN 'ALERT' ELSE 'NORMAL' END,
      stress_level = CASE WHEN code IN ('N-001', 'N-004') THEN 'high' ELSE 'normal' END,
      high_stress_probability = 0.55, minutes_date = current_date, minutes_normal = 40, minutes_high = 20;
    UPDATE public.demo_band_state SET phase = 'calibrating', calibration_status = 'calibrating', model_state = NULL, stress_level = NULL, result_at = NULL WHERE code = 'N-005';
    UPDATE public.demo_band_state SET rest_started_at = now() - interval '10 minutes', rest_until = now() + interval '20 minutes' WHERE code = 'N-001';
    UPDATE public.demo_band_state SET boost_started_at = now() - interval '2 hours', boost_until = now() - interval '105 minutes' WHERE code = 'N-004';
    INSERT INTO public.demo_band_history (code, at, phase, stress_level, high_stress_probability, model_state, avg_hr, avg_eda, avg_temp)
    SELECT s.code, now() - make_interval(mins => m), CASE WHEN m > 57 THEN 'calibrating' ELSE 'prediction' END,
           CASE WHEN m > 57 THEN NULL WHEN s.code = 'N-001' AND m < 30 THEN 'high' ELSE 'normal' END,
           CASE WHEN m > 57 THEN NULL ELSE 0.5 + (m % 7) / 100.0 END,
           CASE WHEN m > 57 THEN NULL WHEN s.code = 'N-001' AND m < 30 THEN 'ALERT' ELSE 'NORMAL' END,
           74 + (m % 5), 4.5, 36.5
    FROM public.demo_band_state s CROSS JOIN generate_series(0, 59) AS m WHERE s.code <> 'N-005';
    INSERT INTO public.manual_actions (id, nurse_id, prediction_id, action_type, note, created_by) VALUES
      ('60000000-0000-4000-8000-000000000044', '${N(4)}', NULL, 'recommend_rest', 'Synthetic rest note', '${U(2)}');
    INSERT INTO public.nurse_notifications (hospital_id, nurse_id, sender_id, category, priority, subject, message, requires_ack, created_at, read_at, acknowledged_at, response) VALUES
      ('${HOSPITAL_A}', '${N(4)}', '${U(1)}', 'check_in', 'normal', 'Synthetic subject', 'Synthetic message', true, now() - interval '2 hours', now() - interval '110 minutes', now() - interval '100 minutes', 'acknowledged'),
      ('${HOSPITAL_A}', '${N(5)}', '${U(1)}', 'assistance', 'urgent', 'Synthetic subject', 'Synthetic message', true, now() - interval '1 hour', now() - interval '58 minutes', now() - interval '55 minutes', 'accepted'),
      ('${HOSPITAL_A}', '${N(6)}', '${U(2)}', 'break_coverage', 'normal', 'Synthetic subject', 'Synthetic message', true, now() - interval '40 minutes', NULL, NULL, NULL),
      ('${HOSPITAL_A}', '${N(4)}', '${U(2)}', 'announcement', 'normal', 'Synthetic subject', 'Synthetic message', false, now() - interval '3 days', now() - interval '2 days', NULL, NULL),
      ('${HOSPITAL_B}', '${N(9)}', '${U(7)}', 'check_in', 'critical', 'Synthetic subject', 'Synthetic message', true, now() - interval '1 hour', NULL, NULL, NULL);
  `);
  for (const c of chunkHandbook()) {
    await db.query(
      "INSERT INTO public.knowledge_chunks (id, doc, title, section, content, context, version, embedding) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::extensions.vector)",
      [
        c.id,
        c.doc,
        c.title,
        c.section,
        c.content,
        c.context,
        KNOWLEDGE_VERSION,
        `[${fakeEmbed(`${c.context}\n${c.content}`).join(",")}]`,
      ],
    );
  }
}

// ── PostgREST emulator + external service doubles ─────────────────────────────────────────────
export interface RequestLog {
  method: string;
  host: string;
  path: string;
  role: string;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;

export function createFetch(db: PGlite, log: RequestLog[], opts: { gradio?: "ok" | "down" } = {}) {
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = queue.then(fn, fn);
    queue = p.catch(() => {});
    return p;
  };

  return async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers = new Headers(
      init.headers ?? (input instanceof Request ? input.headers : undefined),
    );

    if (url.pathname.includes("/gradio_api/call/")) {
      const fn = url.pathname.split("/gradio_api/call/")[1]!.split("/")[0]!;
      log.push({ method, host: "model-space", path: fn, role: "-" });
      if (opts.gradio === "down") throw new TypeError("fetch failed");
      if (fn !== "health") return new Response("forbidden in tests", { status: 418 });
      if (method === "POST") return Response.json({ event_id: "evt-1" });
      const reply = [
        {
          model_loaded: true,
          status: "ready",
          sample_rate_hz: 4,
          window_seconds: 60,
          calibration_minutes: 1,
          expected_first_prediction_seconds: 120,
        },
      ];
      return new Response(`event: complete\ndata: ${JSON.stringify(reply)}\n\n`, { status: 200 });
    }
    if (url.hostname.includes("generativelanguage")) {
      log.push({ method, host: "embeddings", path: url.pathname, role: "-" });
      const body = JSON.parse(String(init.body)) as {
        requests: { content: { parts: { text: string }[] } }[];
      };
      return Response.json({
        embeddings: body.requests.map((r) => ({ values: fakeEmbed(r.content.parts[0]!.text) })),
      });
    }
    if (url.origin !== BASE || !url.pathname.startsWith("/rest/v1/"))
      throw new Error(`unexpected network call in test: ${url.origin}`);

    const bearer = (headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const apikey = headers.get("apikey") ?? "";
    let role = "anon";
    let sub: string | null = null;
    if (bearer === SERVICE || apikey === SERVICE) role = "service_role";
    else if (bearer.split(".").length === 3) {
      role = "authenticated";
      sub = (
        JSON.parse(Buffer.from(bearer.split(".")[1]!, "base64url").toString()) as { sub: string }
      ).sub;
    } else if (bearer !== PUBLISHABLE && apikey !== PUBLISHABLE)
      return Response.json({ message: "invalid key" }, { status: 401 });
    const target = url.pathname.slice("/rest/v1/".length);
    log.push({ method, host: "database", path: target, role });

    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    let text: string;
    if (method === "POST" && target.startsWith("rpc/")) {
      const fn = target.slice(4);
      if (fn !== "match_knowledge")
        return Response.json({ message: "rpc not allowed in MCP tests" }, { status: 405 });
      const b = JSON.parse(String(init.body)) as {
        query_embedding: string;
        query_text: string;
        match_count: number;
      };
      text = `SELECT * FROM public.match_knowledge(${p(b.query_embedding)}::extensions.vector, ${p(b.query_text)}, ${p(b.match_count)})`;
    } else if (method === "GET" || method === "HEAD") {
      if (!IDENT.test(target)) return Response.json({ message: "bad table" }, { status: 400 });
      const cols = (url.searchParams.get("select") ?? "*").split(",").map((c) => c.trim());
      if (!cols.every((c) => c === "*" || IDENT.test(c)))
        return Response.json({ message: "bad select" }, { status: 400 });
      const where: string[] = [];
      let order = "";
      let limit = "";
      for (const [k, v] of url.searchParams) {
        if (k === "select") continue;
        if (k === "order") {
          const [c, d] = v.split(".");
          if (!IDENT.test(c!)) throw new Error("bad order");
          order = ` ORDER BY ${c} ${d === "desc" ? "DESC" : "ASC"}`;
          continue;
        }
        if (k === "limit") {
          limit = ` LIMIT ${Number(v)}`;
          continue;
        }
        if (!IDENT.test(k)) throw new Error(`bad filter ${k}`);
        const m = /^(eq|gte|gt|lt|lte|neq)\.(.*)$/s.exec(v);
        const fts = /^wfts\((\w+)\)\.(.*)$/s.exec(v);
        if (m)
          where.push(
            `${k} ${{ eq: "=", gte: ">=", gt: ">", lt: "<", lte: "<=", neq: "<>" }[m[1] as "eq"]} ${p(m[2])}`,
          );
        else if (fts)
          where.push(`${k} @@ websearch_to_tsquery(${p(fts[1])}::regconfig, ${p(fts[2])})`);
        else throw new Error(`unsupported filter ${k}=${v}`);
      }
      text = `SELECT ${cols.join(", ")} FROM public.${target}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}${order}${limit}`;
    } else {
      throw new Error(`MCP servers must not send ${method} ${target}`);
    }

    return serial(async () => {
      await db.exec("BEGIN READ ONLY");
      try {
        await db.exec(`SET LOCAL ROLE ${role}`);
        if (sub) await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [sub]);
        const rows = (await db.query(text, params)).rows;
        const total =
          method === "HEAD" || headers.get("prefer")?.includes("count=exact")
            ? Number(
                (
                  await db.query<{ c: number }>(
                    `SELECT count(*)::int AS c FROM (${text.replace(/ LIMIT \d+$/, "")}) q`,
                    params,
                  )
                ).rows[0]!.c,
              )
            : null;
        const range = total != null ? `0-${Math.max(0, rows.length - 1)}/${total}` : null;
        const h: Record<string, string> = {
          "content-type": "application/json",
          ...(range ? { "content-range": range } : {}),
        };
        return method === "HEAD"
          ? new Response(null, { status: 200, headers: h })
          : new Response(JSON.stringify(rows), { status: 200, headers: h });
      } catch (e) {
        const msg = String((e as Error).message);
        return Response.json(
          { message: msg },
          { status: /permission denied/i.test(msg) ? (role === "anon" ? 401 : 403) : 400 },
        );
      } finally {
        await db.exec("ROLLBACK");
      }
    });
  };
}

/** Connects a real MCP client to a server over the SDK's in-memory transport. */
export async function connect(server: McpServer): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "nursecare-mcp-tests", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

export type CallResult = {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content: { type: string; text?: string }[];
};
export const textOf = (r: CallResult) => r.content.map((c) => c.text ?? "").join("\n");
