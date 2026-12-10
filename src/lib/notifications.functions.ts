import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildPushMessages, type PushTarget } from "./push";

export const NOTIFICATION_CATEGORIES = [
  "check_in",
  "assistance",
  "break_coverage",
  "announcement",
  "supervisor_msg",
] as const;
export const NOTIFICATION_PRIORITIES = ["normal", "urgent", "critical"] as const;

export interface SendNotificationsInput {
  nurse_ids: string[];
  category: (typeof NOTIFICATION_CATEGORIES)[number];
  priority: (typeof NOTIFICATION_PRIORITIES)[number];
  subject: string;
  message: string;
  requires_ack: boolean;
}

export interface SendNotificationsResult {
  stored: number;
  rejected: number;
  /** Ids of the messages stored, in recipient order, so the sender can follow replies. */
  notification_ids: string[];
  devices_notified: number;
  push_status: "sent" | "no_devices" | "unavailable" | "failed";
  /** Why push is unavailable; names the problem only, never any part of the secret. */
  push_problem?: "missing" | "not_json" | "missing_fields";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateSendInput(d: SendNotificationsInput): SendNotificationsInput {
  if (!d || !Array.isArray(d.nurse_ids) || d.nurse_ids.length < 1 || d.nurse_ids.length > 50)
    throw new Error("Select 1-50 nurses");
  if (!d.nurse_ids.every((id) => typeof id === "string" && UUID.test(id)))
    throw new Error("Invalid nurse id");
  if (!NOTIFICATION_CATEGORIES.includes(d.category)) throw new Error("Invalid category");
  if (!NOTIFICATION_PRIORITIES.includes(d.priority)) throw new Error("Invalid priority");
  const subject = typeof d.subject === "string" ? d.subject.trim() : "";
  const message = typeof d.message === "string" ? d.message.trim() : "";
  if (subject.length < 1 || subject.length > 120)
    throw new Error("Subject must be 1-120 characters");
  if (message.length < 1 || message.length > 1000)
    throw new Error("Message must be 1-1000 characters");
  return {
    nurse_ids: [...new Set(d.nurse_ids)],
    category: d.category,
    priority: d.priority,
    subject,
    message,
    requires_ack: d.requires_ack !== false,
  };
}

type RpcFn = (
  fn: string,
  args?: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

/**
 * Stores one message per nurse through the user's own (RLS-enforced) session, so the database decides
 * who may message whom. Only after that succeeds does the service role look up the recipient's push
 * tokens, restricted to messages this same sender just created. Push payloads carry no content.
 */
export const sendNurseNotifications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateSendInput)
  .handler(async ({ data, context }): Promise<SendNotificationsResult> => {
    const userRpc = context.supabase.rpc.bind(context.supabase) as unknown as RpcFn;
    const created: string[] = [];
    for (const nurseId of data.nurse_ids) {
      const { data: id, error } = await userRpc("send_nurse_notification", {
        _nurse_id: nurseId,
        _category: data.category,
        _priority: data.priority,
        _subject: data.subject,
        _message: data.message,
        _requires_ack: data.requires_ack,
      });
      if (!error && typeof id === "string") created.push(id);
    }
    const result: SendNotificationsResult = {
      stored: created.length,
      rejected: data.nurse_ids.length - created.length,
      notification_ids: created,
      devices_notified: 0,
      push_status: "no_devices",
    };
    if (created.length === 0) return result;

    const { readServiceAccount, sendFcm } = await import("./fcm.server");
    const key = readServiceAccount(process.env["FIREBASE_SERVICE_ACCOUNT_JSON"]);
    if (!key.ok) {
      console.error(JSON.stringify({ event: "push_unavailable", problem: key.problem }));
      return { ...result, push_status: "unavailable", push_problem: key.problem }; // stored; shown on next app open
    }
    const serviceAccount = key.account;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const adminRpc = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as RpcFn;
      const messages = [];
      for (const id of created) {
        const { data: targets, error } = await adminRpc("notification_push_targets", {
          _notification_id: id,
          _sender_id: context.userId,
        });
        if (!error && Array.isArray(targets))
          messages.push(...buildPushMessages(id, targets as PushTarget[], data.category));
      }
      if (messages.length === 0) return result;
      const { delivered, dead } = await sendFcm(serviceAccount, messages);
      if (dead.length) await adminRpc("revoke_push_tokens", { _tokens: dead });
      return {
        ...result,
        devices_notified: delivered,
        push_status: delivered > 0 ? "sent" : "failed",
      };
    } catch {
      return { ...result, push_status: "failed" };
    }
  });
