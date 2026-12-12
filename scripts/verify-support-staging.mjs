import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { parseEnv } from "node:util";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// Explicit, resumable integration check for the designated test project only.
// No service-role credentials, resets, deletes, or push delivery calls.
const ref = "eouhtfpaijseeloqhfyg";
const url = `https://${ref}.supabase.co`;
const receiptPath = new URL("../validation/support-staging.local", import.meta.url);
let stage = "configuration";
function check(value) { if (!value) throw new Error("Check failed"); }
function result(response) {
  if (response.error) throw new Error("API check failed");
  return response.data;
}
async function main() {
  check(process.argv.includes("--write-test-record"));
  const env = parseEnv(readFileSync(new URL("../.env.test.local", import.meta.url), "utf8"));
  check(env.SUPABASE_URL === url && env.VITE_SUPABASE_URL === url);
  check(env.SUPABASE_PROJECT_ID === ref && env.VITE_SUPABASE_PROJECT_ID === ref);
  check(env.DEMO_SUPERVISOR_EMAIL === "supervisor@demo.nursecare.test");
  check(env.DEMO_NURSE_EMAIL === "nurse@demo.nursecare.test");
  const client = () => createClient(url, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(20000) }) },
  });
  const supervisor = client();
  const nurse = client();
  stage = "supervisor test login";
  const supAuth = result(await supervisor.auth.signInWithPassword({ email: env.DEMO_SUPERVISOR_EMAIL, password: env.DEMO_SUPERVISOR_PASSWORD }));
  stage = "nurse test login";
  const nurseAuth = result(await nurse.auth.signInWithPassword({ email: env.DEMO_NURSE_EMAIL, password: env.DEMO_NURSE_PASSWORD }));
  check(supAuth.user.email === env.DEMO_SUPERVISOR_EMAIL && nurseAuth.user.email === env.DEMO_NURSE_EMAIL);
  stage = "test hospital and account membership";
  const hospital = result(await supervisor.from("hospitals").select("id").eq("slug", "demo-general").eq("status", "active").single());
  result(await supervisor.from("hospital_memberships").select("id").eq("hospital_id", hospital.id).eq("user_id", supAuth.user.id).eq("role", "supervisor").eq("status", "active").single());
  const membership = result(await nurse.from("hospital_memberships").select("id").eq("hospital_id", hospital.id).eq("user_id", nurseAuth.user.id).eq("role", "nurse").eq("status", "active").single());
  const subject = result(await nurse.from("nurses").select("id").eq("hospital_id", hospital.id).eq("membership_id", membership.id).eq("is_active", true).single());
  result(await supervisor.from("manual_actions").select("intervention_request_id,notification_id").limit(0));
  console.log("PASS: test target, both accounts, active demo memberships and support columns verified");

  const receipt = existsSync(receiptPath)
    ? JSON.parse(readFileSync(receiptPath, "utf8"))
    : { projectRef: ref, hospitalId: hospital.id, nurseId: subject.id, requestId: randomUUID() };
  check(receipt.projectRef === ref && receipt.hospitalId === hospital.id && receipt.nurseId === subject.id);
  // Save before writing remotely so an interrupted run retries the same request.
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  const args = { _request_id: receipt.requestId, _nurse_id: subject.id, _prediction_id: null, _action_type: "checked", _note: `Integration test only: verify support approval and acknowledgement (${receipt.requestId}). No clinical action requested.` };
  stage = "support approval (retry uses persisted request ID)";
  const id = result(await supervisor.rpc("approve_support_intervention", args));
  check(typeof id === "string");
  receipt.notificationId = id;
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  stage = "idempotent replay";
  check(result(await supervisor.rpc("approve_support_intervention", args)) === id);
  const actions = result(await supervisor.from("manual_actions").select("id,notification_id").eq("hospital_id", hospital.id).eq("created_by", supAuth.user.id).eq("intervention_request_id", receipt.requestId));
  check(actions.length === 1 && actions[0].notification_id === id);
  const inbox = result(await nurse.from("nurse_notifications").select("id,response").eq("hospital_id", hospital.id).eq("nurse_id", subject.id).eq("sender_id", supAuth.user.id).eq("message", args._note));
  check(inbox.length === 1 && inbox[0].id === id);
  console.log("PASS: approval replay returns one action and one nurse inbox message");
  stage = "nurse acknowledgement of this test record only";
  if (inbox[0].response === null) result(await nurse.rpc("respond_to_notification", { _notification_id: id, _response: "acknowledged" }));
  else check(inbox[0].response === "acknowledged");
  stage = "supervisor acknowledgement visibility";
  const acknowledged = result(await supervisor.from("nurse_notifications").select("response,acknowledged_at").eq("id", id).eq("hospital_id", hospital.id).single());
  check(acknowledged.response === "acknowledged" && acknowledged.acknowledged_at);
  receipt.verifiedAt = new Date().toISOString();
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  console.log("PASS: nurse acknowledgement visible to supervisor");
  console.log("API integration passed. Test records retained. Browser rendering, cross-tab locks and push delivery are separate checks.");
}
main().catch(() => {
  console.error(`STOP at ${stage}. No raw API errors or credentials printed. Any saved request ID is retained for reconciliation.`);
  process.exitCode = 1;
});
