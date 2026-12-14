// Shared configuration for the NurseCare MCP servers. Values come from the process environment,
// falling back to the project's .env file. Secrets are only ever held in memory: no tool returns,
// logs or echoes a key, token or connection string; tools report only whether one is configured.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface McpConfig {
  /** Public Supabase project URL (also shipped in the website bundle). Never returned by a tool. */
  supabaseUrl: string | undefined;
  /** Publishable (anon) key: row-level security limits it to the public demo tables. */
  publishableKey: string | undefined;
  /**
   * Optional: a signed-in user's OWN Supabase session token (NURSECARE_ACCESS_TOKEN). With it, hospital
   * scoped tools query as that user and the database's RLS policies (hospital_memberships,
   * authorize_nurse_action, is_hospital_* helpers) decide what is visible. Never a service key.
   */
  accessToken: string | undefined;
  /** Knowledge server only: Gemini key for query embeddings and service-role access to knowledge_chunks. */
  geminiKey: string | undefined;
  serviceRoleConfigured: boolean;
  /** Push notifications (Firebase) configured for the website; reported as a flag only. */
  firebaseConfigured: boolean;
  /** True when GRADIO_SPACE_URL overrides the default public Space. */
  customGradioSpace: boolean;
}

function readDotEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const file = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".env"),
      "utf8",
    );
    for (const line of file.split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m) out[m[1]!] = m[2]!.replace(/^"|"$/g, "");
    }
  } catch {
    /* no .env: rely on process.env */
  }
  return out;
}

/**
 * Builds the config. Server-side modules reused from src/ (rag.server.ts, simulation.functions.ts)
 * read process.env directly, so the few variables they need are copied there from .env when unset.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, useDotEnv = true): McpConfig {
  const file = useDotEnv ? readDotEnv() : {};
  // Public VITE_ values are inlined at build time (import.meta.env), as the website's own server code
  // reads them; on serverless hosts they are not in process.env and no .env file is shipped.
  const built: Record<string, string | undefined> = {
    VITE_SUPABASE_URL: import.meta.env?.["VITE_SUPABASE_URL"] as string | undefined,
    VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env?.["VITE_SUPABASE_PUBLISHABLE_KEY"] as
      string | undefined,
  };
  const get = (k: string): string | undefined => {
    const v = env[k] ?? file[k] ?? (useDotEnv ? built[k] : undefined);
    return v && v.trim() ? v.trim() : undefined;
  };
  const supabaseUrl =
    get("NURSECARE_SUPABASE_URL") ?? get("SUPABASE_URL") ?? get("VITE_SUPABASE_URL");
  for (const [k, v] of [
    ["SUPABASE_URL", supabaseUrl],
    ["SUPABASE_SERVICE_ROLE_KEY", get("SUPABASE_SERVICE_ROLE_KEY")],
    ["GRADIO_SPACE_URL", get("GRADIO_SPACE_URL")],
    ["HF_API_TOKEN", get("HF_API_TOKEN")],
  ] as const) {
    if (v && !process.env[k]) process.env[k] = v;
  }
  return {
    supabaseUrl,
    publishableKey:
      get("NURSECARE_SUPABASE_KEY") ??
      get("SUPABASE_PUBLISHABLE_KEY") ??
      get("VITE_SUPABASE_PUBLISHABLE_KEY") ??
      get("VITE_SUPABASE_ANON_KEY"),
    accessToken: get("NURSECARE_ACCESS_TOKEN"),
    geminiKey: get("GEMINI_API_KEY"),
    serviceRoleConfigured: !!get("SUPABASE_SERVICE_ROLE_KEY"),
    firebaseConfigured: !!get("FIREBASE_SERVICE_ACCOUNT_JSON"),
    customGradioSpace: !!get("GRADIO_SPACE_URL"),
  };
}

/** The public Hugging Face Space that hosts the stress model (public repository id, not a secret). */
export const MODEL_SPACE_ID = "aahsann/JUSTNOva_Deepfake_Detector";
