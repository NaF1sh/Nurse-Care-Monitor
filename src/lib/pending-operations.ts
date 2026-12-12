/** Opaque recovery markers only: never persist message text, names or measurements. */
export interface PendingOperation {
  requestId: string;
  notificationId?: string;
  predictionId?: string | null;
  actionType?: "checked" | "recommend_rest" | "follow_up" | "other";
}

export function pendingKey(
  kind: "approval" | "request",
  userId: string,
  hospitalId: string,
  nurseId = "",
): string {
  return ["wecare", "pending-v1", kind, userId, hospitalId, nurseId]
    .map(encodeURIComponent)
    .join(":");
}

export function readPending(key: string): PendingOperation | null {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (
    !value ||
    typeof value !== "object" ||
    !("requestId" in value) ||
    typeof value.requestId !== "string" ||
    !value.requestId
  )
    throw new Error("Invalid pending operation. Reconcile notification history before continuing.");
  const v = value as Record<string, unknown>;
  if (
    (v["notificationId"] !== undefined && typeof v["notificationId"] !== "string") ||
    (v["predictionId"] !== undefined &&
      v["predictionId"] !== null &&
      typeof v["predictionId"] !== "string") ||
    (v["actionType"] !== undefined &&
      !["checked", "recommend_rest", "follow_up", "other"].includes(String(v["actionType"])))
  ) {
    throw new Error("Invalid pending operation. Reconcile notification history before continuing.");
  }
  return value as PendingOperation;
}

/** Call only while holding the matching Web Lock. */
export function savePending(key: string, value: PendingOperation): void {
  const existing = readPending(key);
  if (existing && existing.requestId !== value.requestId)
    throw new Error("Another operation needs reconciliation. Reload before continuing.");
  localStorage.setItem(key, JSON.stringify(value));
  if (readPending(key)?.requestId !== value.requestId)
    throw new Error("Could not retain a recovery marker. No request was sent.");
}

/** A late response must never erase a newer operation. */
export function clearPending(key: string, requestId: string): void {
  if (readPending(key)?.requestId === requestId) localStorage.removeItem(key);
}

export async function withPendingLock<T>(key: string, action: () => Promise<T>): Promise<T> {
  if (!navigator.locks)
    throw new Error(
      "Safe requests require browser Web Locks. Use a supported browser on HTTPS; manual action logging remains available.",
    );
  return navigator.locks.request(key, action);
}
