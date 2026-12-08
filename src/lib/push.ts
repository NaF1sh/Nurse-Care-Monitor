/**
 * Firebase Cloud Messaging (HTTP v1) message construction. Payloads deliberately carry NO message
 * text or nurse details: they appear on lock screens and pass through Google/Apple. The app loads
 * the content after sign-in using the opaque notification_id.
 */
export type NotificationPriority = "normal" | "urgent" | "critical";

export interface PushTarget {
  push_token: string;
  priority: NotificationPriority;
}

export interface FcmMessage {
  token: string;
  notification: { title: string; body: string };
  data: { notification_id: string };
  android: { priority: "HIGH" | "NORMAL"; notification: { channel_id: "urgent" | "default" } };
  apns: { headers: { "apns-priority": "10" | "5" }; payload: { aps: { sound: "default" } } };
}

export const GENERIC_PUSH_BODY = "Open NurseCare Monitor to read it.";

export function buildPushMessages(notificationId: string, targets: PushTarget[]): FcmMessage[] {
  return targets.map((t) => {
    const urgent = t.priority !== "normal";
    return {
      token: t.push_token,
      notification: {
        title: urgent ? "Urgent message from your supervisor" : "New message from your supervisor",
        body: GENERIC_PUSH_BODY,
      },
      data: { notification_id: notificationId },
      android: {
        priority: urgent ? "HIGH" : "NORMAL",
        notification: { channel_id: urgent ? "urgent" : "default" },
      },
      apns: {
        headers: { "apns-priority": urgent ? "10" : "5" },
        payload: { aps: { sound: "default" } },
      },
    };
  });
}

/** FCM's signal that a token is gone for good (app uninstalled / token rotated). */
export function isUnregisteredTokenError(status: number, body: unknown): boolean {
  if (status === 404) return true;
  const details = (body as { error?: { details?: { errorCode?: string }[] } } | null)?.error
    ?.details;
  return Array.isArray(details) && details.some((d) => d?.errorCode === "UNREGISTERED");
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
