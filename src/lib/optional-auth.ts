import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { SIM_NURSES } from "./simulation";

/** Subjects a visitor without a session may send to the model: the five synthetic showcase nurses. */
export const DEMO_SUBJECT_IDS: ReadonlySet<string> = new Set(SIM_NURSES.map((n) => n.code));

export const SIGN_IN_REQUIRED_MESSAGE = "Sign in to use the model with subjects other than the demo nurses.";

/**
 * Signed-in callers may use any valid subject; visitors without a session only the demo nurses.
 * Gradio credentials never leave the server either way.
 */
export function assertSubjectAllowed(userId: string | null, subjectId: string): void {
  if (userId === null && !DEMO_SUBJECT_IDS.has(subjectId)) throw new Error(SIGN_IN_REQUIRED_MESSAGE);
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
  if (!authHeader) return next({ context: { userId: null as string | null } });

  if (!authHeader.startsWith("Bearer ")) throw new Error("Unauthorized: Only Bearer tokens are supported");
  const token = authHeader.slice("Bearer ".length);
  if (token.split(".").length !== 3) throw new Error("Unauthorized: Invalid token");

  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("Missing Supabase environment variable(s): SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY");

  const supabase = createClient<Database>(url, key, {
    global: { fetch: createSupabaseFetch(key), headers: { Authorization: `Bearer ${token}` } },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getClaims(token);
  if (error || !data?.claims?.sub) throw new Error("Unauthorized: Invalid token");
  return next({ context: { userId: data.claims.sub as string | null } });
});
