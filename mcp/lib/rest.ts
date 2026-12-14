// Read-only PostgREST access for the MCP servers. Only GET and HEAD are ever sent, so no tool can
// write. Row visibility is decided by the database's row-level security for the key or user token.
import type { McpConfig } from "./config";
import { ToolError } from "./tool";

export type Auth = "public" | "user";

export interface RestResult<T> {
  rows: T[];
  count: number | null;
  status: number;
  ms: number;
}

function headers(cfg: McpConfig, auth: Auth, count: boolean): Record<string, string> {
  if (!cfg.supabaseUrl || !cfg.publishableKey) {
    throw new ToolError(
      "not_configured",
      "Supabase is not configured for this MCP server (needs the project URL and publishable key).",
    );
  }
  if (auth === "user" && !cfg.accessToken) {
    throw new ToolError(
      "auth_required",
      "Hospital data needs NURSECARE_ACCESS_TOKEN: your own signed-in session token. Without it only the public demo data is readable.",
    );
  }
  const bearer = auth === "user" ? cfg.accessToken! : cfg.publishableKey;
  return {
    apikey: cfg.publishableKey,
    Authorization: `Bearer ${bearer}`,
    Accept: "application/json",
    ...(count ? { Prefer: "count=exact" } : {}),
  };
}

/** GET /rest/v1/<path>. Throws ToolError with a safe message (no URL, key or response body). */
export async function restGet<T>(
  cfg: McpConfig,
  path: string,
  opts: { auth?: Auth; count?: boolean; timeoutMs?: number } = {},
): Promise<RestResult<T>> {
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${cfg.supabaseUrl}/rest/v1/${path}`, {
      method: "GET",
      headers: headers(cfg, opts.auth ?? "public", opts.count ?? false),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
  } catch (e) {
    if (e instanceof ToolError) throw e;
    throw new ToolError(
      "database_unreachable",
      "The database could not be reached (network error or timeout).",
    );
  }
  if (!res.ok) {
    throw new ToolError(
      res.status === 401 || res.status === 403 ? "access_denied" : "database_error",
      `The database refused the read (HTTP ${res.status}). Row-level security or column grants may not allow it for this caller.`,
    );
  }
  const rows = (await res.json()) as T[];
  return {
    rows,
    count: parseCount(res.headers.get("content-range")),
    status: res.status,
    ms: Date.now() - started,
  };
}

/** Row count only (HEAD with count=exact); never throws: returns the HTTP outcome for health probes. */
export async function restCount(
  cfg: McpConfig,
  table: string,
  auth: Auth = "public",
  select = "*",
): Promise<{ status: number | null; count: number | null; ms: number }> {
  const started = Date.now();
  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/${table}?select=${select}`, {
      method: "HEAD",
      headers: { ...headers(cfg, auth, true), Range: "0-0" },
      signal: AbortSignal.timeout(10_000),
    });
    return {
      status: res.status,
      count: res.ok ? parseCount(res.headers.get("content-range")) : null,
      ms: Date.now() - started,
    };
  } catch (e) {
    if (e instanceof ToolError) throw e;
    return { status: null, count: null, ms: Date.now() - started };
  }
}

function parseCount(range: string | null): number | null {
  const m = range ? /\/(\d+)$/.exec(range) : null;
  return m ? Number(m[1]) : null;
}

/** The `sub` claim of the caller's own token, used only to filter to their own membership rows. */
export function tokenSubject(token: string | undefined): string | null {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const sub = (
      JSON.parse(
        Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"),
      ) as { sub?: unknown }
    ).sub;
    return typeof sub === "string" && /^[0-9a-f-]{36}$/i.test(sub) ? sub : null;
  } catch {
    return null;
  }
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Confirms the caller has an active membership in the hospital before any hospital-scoped read. RLS
 * remains the security boundary; this only turns "zero rows" into a clear "not a member" answer.
 */
export async function requireMembership(
  cfg: McpConfig,
  hospitalId: string,
): Promise<{ role: string }> {
  if (!UUID_RE.test(hospitalId))
    throw new ToolError("invalid_input", "hospital_id must be a UUID.");
  headers(cfg, "user", false); // throws auth_required without a session token
  const sub = tokenSubject(cfg.accessToken);
  if (!sub)
    throw new ToolError("auth_required", "NURSECARE_ACCESS_TOKEN is not a valid session token.");
  const { rows } = await restGet<{ role: string; status: string }>(
    cfg,
    `hospital_memberships?select=role,status&hospital_id=eq.${hospitalId}&user_id=eq.${sub}&status=eq.active`,
    { auth: "user" },
  );
  if (!rows[0])
    throw new ToolError(
      "not_a_member",
      "Your account has no active membership in this hospital, so its data is not visible (hospital isolation).",
    );
  return { role: rows[0].role };
}
