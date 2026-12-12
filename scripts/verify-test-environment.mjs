import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Read-only preflight. Never fall back to .env or print credentials/API bodies.
const expectedRef = "eouhtfpaijseeloqhfyg";
const expectedUrl = `https://${expectedRef}.supabase.co`;
const env = parseEnv(readFileSync(new URL("../.env.test.local", import.meta.url), "utf8"));
const mobile = JSON.parse(readFileSync(new URL("../mobile/config/test.json", import.meta.url), "utf8"));
const defaultEnv = parseEnv(readFileSync(new URL("../.env", import.meta.url), "utf8"));
function requireCheck(condition, label) {
  if (!condition) throw new Error(`Preflight failed: ${label}`);
  console.log(`PASS: ${label}`);
}

async function main() {
  requireCheck(env.SUPABASE_URL === expectedUrl && env.VITE_SUPABASE_URL === expectedUrl && mobile.SUPABASE_URL === expectedUrl, "website/server/mobile use the expected test URL");
  requireCheck(env.SUPABASE_PROJECT_ID === expectedRef && env.VITE_SUPABASE_PROJECT_ID === expectedRef, "test project references match");
  console.log(`Default .env also references this project: ${defaultEnv.SUPABASE_URL === expectedUrl || defaultEnv.VITE_SUPABASE_URL === expectedUrl}`);
  requireCheck(env.DEMO_SUPERVISOR_EMAIL === "supervisor@demo.nursecare.test" && env.DEMO_NURSE_EMAIL === "nurse@demo.nursecare.test", "designated test account emails match");
  console.log(`Test project reference: ${expectedRef}`);
  console.log(`SQL connection configured: ${Boolean(env.LOVABLE_DB_MIGRATION_URL || process.env.LOVABLE_DB_MIGRATION_URL)}`);
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const key = serviceKey || env.SUPABASE_PUBLISHABLE_KEY;
  requireCheck(Boolean(key), "test API credential is configured");
  if (key.split(".").length === 3) {
    const claims = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8"));
    requireCheck(claims.ref === expectedRef, "API credential project claim matches test project");
  }
  async function get(path) {
    const response = await fetch(`${expectedUrl}${path}`, {
      method: "GET",
      headers: { apikey: key, ...(serviceKey ? { Authorization: `Bearer ${key}` } : {}) },
      signal: AbortSignal.timeout(20000),
    });
    const body = await response.json().catch(() => null);
    return { status: response.status, ok: response.ok, body };
  }
  const settings = await get("/auth/v1/settings");
  requireCheck(settings.ok, `configured test auth endpoint reachable (HTTP ${settings.status})`);
  if (!serviceKey) {
    console.log("No service-role key: privileged schema/account inspection skipped.");
    console.log("Project name is documented locally; no management API identity check was available.");
    console.log("Completed GET-only preflight. No login, migration, notification, or record mutation performed.");
    return;
  }
  const accounts = await get("/auth/v1/admin/users?page=1&per_page=1000");
  requireCheck(accounts.ok, `test auth API reachable (HTTP ${accounts.status})`);
  for (const email of [env.DEMO_SUPERVISOR_EMAIL, env.DEMO_NURSE_EMAIL]) {
    requireCheck(accounts.body.users.some((user) => user.email === email), `designated account exists: ${email}`);
  }
  const schema = await get("/rest/v1/manual_actions?select=intervention_request_id,notification_id&limit=0");
  console.log(`Support linkage column probe: HTTP ${schema.status}`);
  if (schema.ok) console.log("Support linkage columns exist; SQL inspection is still required to verify the function and grants.");
  else if (schema.body?.code === "42703" || schema.body?.code === "PGRST204") console.log("Support linkage columns are missing; migration 0008 is not fully applied.");
  else throw new Error("Schema probe inconclusive; no writes performed.");
  console.log("Completed GET-only preflight. No login, migration, notification, or record mutation performed.");
}

main().catch((error) => {
  // Fetch/SQL errors may embed connection details; do not print raw exceptions.
  console.error(error.message.startsWith("Preflight failed:") ? error.message : "Preflight could not complete; check connectivity/configuration. No writes performed.");
  process.exitCode = 1;
});
