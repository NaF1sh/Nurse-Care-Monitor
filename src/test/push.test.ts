// @vitest-environment node
import { generateKeyPairSync, createVerify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GENERIC_PUSH_BODY, buildPushMessages, chunk, isUnregisteredTokenError, pushTitle } from "@/lib/push";
import { buildAssertion, parseServiceAccount } from "@/lib/fcm.server";
import { validateSendInput, type SendNotificationsInput } from "@/lib/notifications.functions";

const NURSE = "40000000-0000-4000-8000-000000000004";

describe("FCM push payloads", () => {
  it("carry no message content and map priority to Android/APNs", () => {
    const [normal, urgent] = buildPushMessages("n1", [
      { push_token: "tok-a", priority: "normal" },
      { push_token: "tok-b", priority: "critical" },
    ]);
    expect(normal).toMatchObject({
      token: "tok-a",
      data: { notification_id: "n1" },
      android: { priority: "NORMAL", notification: { channel_id: "default" } },
      apns: { headers: { "apns-priority": "5" } },
    });
    expect(urgent).toMatchObject({
      android: { priority: "HIGH" },
      apns: { headers: { "apns-priority": "10" } },
    });
    expect([normal?.notification.body, urgent?.notification.body]).toEqual([
      GENERIC_PUSH_BODY,
      GENERIC_PUSH_BODY,
    ]);
    expect(Object.keys(normal?.data ?? {})).toEqual(["notification_id"]);
    expect(normal?.android.notification).toMatchObject({ icon: "ic_stat_notify", tag: "n1" });
  });
  it("titles name the request kind and urgency, never the message", () => {
    expect(pushTitle("check_in", "normal")).toBe("Check-in request");
    expect(pushTitle("assistance", "urgent")).toBe("Urgent: Assistance requested");
    expect(pushTitle("break_coverage", "critical")).toBe("Critical: Break coverage request");
    expect(pushTitle(undefined, "normal")).toBe("New message from your supervisor");
    const [m] = buildPushMessages("n2", [{ push_token: "t", priority: "urgent" }], "check_in");
    expect(m?.notification.title).toBe("Urgent: Check-in request");
  });
  it("detects unregistered tokens and chunks batches", () => {
    expect(isUnregisteredTokenError(404, null)).toBe(true);
    expect(
      isUnregisteredTokenError(400, { error: { details: [{ errorCode: "UNREGISTERED" }] } }),
    ).toBe(true);
    expect(isUnregisteredTokenError(500, { error: { details: [{ errorCode: "INTERNAL" }] } })).toBe(
      false,
    );
    expect(chunk([1, 2, 3, 4, 5], 2).map((c) => c.length)).toEqual([2, 2, 1]);
  });
});

describe("FCM service account auth", () => {
  it("rejects malformed credentials and signs a verifiable RS256 assertion", () => {
    expect(parseServiceAccount(undefined)).toBeNull();
    expect(parseServiceAccount("{not json")).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ project_id: "p" }))).toBeNull();
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const sa = parseServiceAccount(
      JSON.stringify({
        project_id: "demo-project",
        client_email: "sender@demo-project.iam.gserviceaccount.com",
        private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      }),
    );
    expect(sa).not.toBeNull();
    const jwt = buildAssertion(sa!, 1_700_000_000);
    const [h, c, sig] = jwt.split(".");
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${h}.${c}`);
    expect(verifier.verify(publicKey, Buffer.from(sig!, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(c!, "base64url").toString())).toMatchObject({
      iss: "sender@demo-project.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      exp: 1_700_003_600,
    });
  });
});

describe("send input validation", () => {
  const base: SendNotificationsInput = {
    nurse_ids: [NURSE],
    category: "check_in",
    priority: "normal",
    subject: " Hi ",
    message: " Check in ",
    requires_ack: true,
  };
  it("trims, dedupes and accepts valid input", () => {
    expect(validateSendInput({ ...base, nurse_ids: [NURSE, NURSE] })).toEqual({
      ...base,
      nurse_ids: [NURSE],
      subject: "Hi",
      message: "Check in",
    });
  });
  it("rejects bad ids, enums and lengths", () => {
    expect(() => validateSendInput({ ...base, nurse_ids: ["nurse-001"] })).toThrow(
      /Invalid nurse id/,
    );
    expect(() => validateSendInput({ ...base, nurse_ids: [] })).toThrow();
    expect(() => validateSendInput({ ...base, category: "spam" as never })).toThrow(/category/);
    expect(() => validateSendInput({ ...base, message: "x".repeat(1001) })).toThrow(/Message/);
  });
});

import { readServiceAccount } from "@/lib/fcm.server";

describe("readServiceAccount", () => {
  const json = JSON.stringify({ project_id: "p", client_email: "e@p.iam.gserviceaccount.com", private_key: "k" });
  it("names the problem without exposing the value", () => {
    expect(readServiceAccount(undefined)).toEqual({ ok: false, problem: "missing" });
    expect(readServiceAccount("  ")).toEqual({ ok: false, problem: "missing" });
    expect(readServiceAccount("{not json")).toEqual({ ok: false, problem: "not_json" });
    expect(readServiceAccount(JSON.stringify({ project_info: {} }))).toEqual({ ok: false, problem: "missing_fields" });
  });
  it("accepts raw, quoted and base64-encoded keys", () => {
    for (const v of [json, `'${json}'`, `\n${json}\n`, Buffer.from(json).toString("base64")]) {
      const r = readServiceAccount(v);
      expect(r.ok && r.account.project_id).toBe("p");
    }
  });
});
