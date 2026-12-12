import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { isDemoSubjectId } from "./simulation";

export const SIGN_IN_REQUIRED_MESSAGE = "Sign in to use the model with subjects other than the demo nurses.";

/**
 * Signed-in callers may use any valid subject. Visitors without a session may only use a
 * per-browser copy of one of the five demo nurses (e.g. "N-001-k3f9x2ab7q"), never the bare
 * shared codes, so they cannot feed or reset anyone else's subject.
 * Gradio credentials never leave the server either way.
 */
export function assertSubjectAllowed(userId: string | null, subjectId: string): void {
  if (userId === null && !isDemoSubjectId(subjectId)) throw new Error(SIGN_IN_REQUIRED_MESSAGE);
}

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

// Same request shim as the generated auth middleware: new Supabase keys are not bearer JWTs.
function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined);
    if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    if (isNewSupabaseApiKey(supabaseKey) && headers.get("Authorization") === `Bearer ${supabaseKey}`) headers.delete("Authorization");
    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

/**
 * Like requireSupabaseAuth, but a request with no Authorization header continues as a visitor
 * (userId null) instead of failing. A token that is present must still be valid.
 */
export const optionalSupabaseAuth = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const authHeader = getRequest()?.headers?.get("authorization") ?? null;
  if (!authHeader) return next({ context: { userId: null as string | null, supabase: null as SupabaseClient<Database> | null } });

  if (!authHeader.startsWith("Bearer ")) throw new Error("Unauthorized: Only Bearer tokens are supported");
  const token = authHeader.slice("Bearer ".length);
  if (token.split(".").length !== 3) throw new Error("Unauthorized: Invalid token");

  // Fall back to the build-time public values when the host provides no runtime env.
  const url = process.env["SUPABASE_URL"] || import.meta.env["VITE_SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"] || import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("Missing Supabase environment variable(s): SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY");

  const supabase = createClient<Database>(url, key, {
    global: { fetch: createSupabaseFetch(key), headers: { Authorization: `Bearer ${token}` } },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getClaims(token);
  if (error || !data?.claims?.sub) throw new Error("Unauthorized: Invalid token");
  // The caller's own RLS-enforced client, for server functions that read tenant data as that user.
  return next({ context: { userId: data.claims.sub as string | null, supabase: supabase as SupabaseClient<Database> | null } });
});
