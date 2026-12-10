import { createSign } from "node:crypto";
import { chunk, isUnregisteredTokenError, type FcmMessage } from "./push";

/** Server-only FCM HTTP v1 sender. Credentials come from FIREBASE_SERVICE_ACCOUNT_JSON (a secret). */
export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export type ServiceAccountProblem = "missing" | "not_json" | "missing_fields";

/** Accepts the raw JSON, the JSON wrapped in quotes, or the JSON base64-encoded (survives copy-paste). */
export function readServiceAccount(
  raw: string | undefined,
): { ok: true; account: ServiceAccount } | { ok: false; problem: ServiceAccountProblem } {
  let text = (raw ?? "").trim();
  if (!text) return { ok: false, problem: "missing" };
  if (/^(['"]).*\1$/s.test(text) && !text.startsWith('{"')) text = text.slice(1, -1).trim();
  if (!text.startsWith("{")) {
    const decoded = Buffer.from(text, "base64").toString("utf8").trim();
    if (decoded.startsWith("{")) text = decoded;
  }
  let j: Partial<ServiceAccount>;
  try {
    j = JSON.parse(text) as Partial<ServiceAccount>;
  } catch {
    return { ok: false, problem: "not_json" };
  }
  if (
    !j ||
    typeof j.project_id !== "string" ||
    typeof j.client_email !== "string" ||
    typeof j.private_key !== "string"
  ) {
    return { ok: false, problem: "missing_fields" };
  }
  return {
    ok: true,
    account: { project_id: j.project_id, client_email: j.client_email, private_key: j.private_key },
  };
}

export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  const r = readServiceAccount(raw);
  return r.ok ? r.account : null;
}

const b64url = (s: string) => Buffer.from(s).toString("base64url");

/** Self-signed JWT exchanged for a short-lived OAuth token (Google service-account flow). */
export function buildAssertion(sa: ServiceAccount, nowSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${signer.sign(sa.private_key).toString("base64url")}`;
}

let cached: { token: string; expiresAt: number } | null = null;

async function accessToken(sa: ServiceAccount): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: buildAssertion(sa, Math.floor(Date.now() / 1000)),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`FCM auth failed: HTTP ${res.status}`);
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new Error("FCM auth failed: no token");
  cached = { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return body.access_token;
}

export async function sendFcm(
  sa: ServiceAccount,
  messages: FcmMessage[],
): Promise<{ delivered: number; dead: string[] }> {
  const token = await accessToken(sa);
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`;
  let delivered = 0;
  const dead: string[] = [];
  for (const batch of chunk(messages, 20)) {
    await Promise.all(
      batch.map(async (message) => {
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ message }),
            signal: AbortSignal.timeout(10_000),
          });
          if (res.ok) delivered++;
          else if (isUnregisteredTokenError(res.status, await res.json().catch(() => null)))
            dead.push(message.token);
        } catch {
          // network failure for one device: message stays stored, app shows it on next open
        }
      }),
    );
  }
  return { delivered, dead };
}
