/**
 * Firebase Cloud Messaging (HTTP v1) message construction. Payloads deliberately carry NO message
 * text or nurse details: they appear on lock screens and pass through Google/Apple. The title names
 * only the kind of request (e.g. "Check-in request"); the app loads the content after sign-in using
 * the opaque notification_id.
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
  android: {
    priority: "HIGH" | "NORMAL";
    notification: {
      channel_id: "urgent" | "default"; sound: "default";
      icon: "ic_stat_notify";
      color: string;
      tag: string;
      notification_priority: "PRIORITY_MAX" | "PRIORITY_DEFAULT";
    };
  };
  apns: { headers: { "apns-priority": "10" | "5" }; payload: { aps: { sound: "default" } } };
}

export const GENERIC_PUSH_BODY = "Tap to open NurseCare Monitor and read it.";
export const BRAND_COLOR = "#005859";

const CATEGORY_TITLES: Record<string, string> = {
  check_in: "Check-in request",
  assistance: "Assistance requested",
  break_coverage: "Break coverage request",
  announcement: "New announcement",
  supervisor_msg: "Message from your supervisor",
};

/** Lock-screen title: the kind of request and its urgency, never the message itself. */
export function pushTitle(category: string | undefined, priority: NotificationPriority): string {
  const base = (category && CATEGORY_TITLES[category]) || "New message from your supervisor";
  if (priority === "critical") return `Critical: ${base}`;
  if (priority === "urgent") return `Urgent: ${base}`;
  return base;
}

export function buildPushMessages(
  notificationId: string,
  targets: PushTarget[],
  category?: string,
): FcmMessage[] {
  return targets.map((t) => {
    const urgent = t.priority !== "normal";
    return {
      token: t.push_token,
      notification: { title: pushTitle(category, t.priority), body: GENERIC_PUSH_BODY },
      data: { notification_id: notificationId },
      android: {
        priority: urgent ? "HIGH" : "NORMAL",
        notification: {
          channel_id: urgent ? "urgent" : "default", sound: "default",
          icon: "ic_stat_notify",
          color: BRAND_COLOR,
          tag: notificationId,
          notification_priority: urgent ? "PRIORITY_MAX" : "PRIORITY_DEFAULT",
        },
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
