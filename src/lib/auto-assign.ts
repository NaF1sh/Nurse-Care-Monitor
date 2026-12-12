/**
 * Automatic assignment with fallback.
 *
 * A request goes to the best nurse (from recommendForRequest). If she declines, or does not answer
 * within the timeout, it moves to the next best nurse. When nobody is left, it escalates to the
 * charge nurse. Pure state machine: the page sends the messages and feeds replies back in.
 */

export const ANSWER_TIMEOUT_MS = 2 * 60_000;
/** Stop after this many nurses and hand over to the charge nurse. */
export const MAX_ATTEMPTS = 3;

export type AttemptState = "waiting" | "accepted" | "declined" | "no_answer" | "not_delivered" | "uncertain";

export interface Attempt {
  nurseId: string;
  nurseName: string;
  sentAt: number;
  state: AttemptState;
  /** Message id when stored in the database (live mode). */
  messageId?: string;
  /** True only for local scripted demonstrations; live timeouts must not route onward. */
  simulated?: boolean;
}

export type NextStep =
  | { kind: "send"; nurseId: string }
  | { kind: "wait"; nurseId: string; msLeft: number }
  | { kind: "done"; nurseId: string }
  | { kind: "escalate"; reason: string };

/** Mark the current attempt as unanswered once its time is up. */
export function applyTimeout(attempts: Attempt[], now: number, timeoutMs = ANSWER_TIMEOUT_MS): Attempt[] {
  return attempts.map((a) => (a.state === "waiting" && now - a.sentAt >= timeoutMs ? { ...a, state: "no_answer" } : a));
}

/** Record a reply from the nurse's phone ("accepted" / "declined"); other replies are ignored. */
export function applyReply(attempts: Attempt[], nurseId: string, reply: string | null | undefined): Attempt[] {
  if (reply !== "accepted" && reply !== "declined") return attempts;
  return attempts.map((a) => (a.nurseId === nurseId && (a.state === "waiting" || a.state === "no_answer") ? { ...a, state: reply } : a));
}

/**
 * Decide what to do next.
 * @param rankedNurseIds candidates, best first, from recommendForRequest
 */
export function nextStep(rankedNurseIds: string[], attempts: Attempt[], now: number, timeoutMs = ANSWER_TIMEOUT_MS, maxAttempts = MAX_ATTEMPTS): NextStep {
  const accepted = attempts.find((a) => a.state === "accepted");
  if (accepted) return { kind: "done", nurseId: accepted.nurseId };

  if (attempts.some((a) => a.state === "uncertain" || (a.state === "no_answer" && !a.simulated))) {
    return { kind: "escalate", reason: "Delivery or response is uncertain. Check notification history and contact the nurse before requesting another person; the original request may still be accepted." };
  }

  const waiting = attempts.find((a) => a.state === "waiting");
  if (waiting) return { kind: "wait", nurseId: waiting.nurseId, msLeft: Math.max(0, timeoutMs - (now - waiting.sentAt)) };

  if (attempts.length >= maxAttempts) {
    return { kind: "escalate", reason: `${attempts.length} nurses could not take it. The charge nurse needs to decide.` };
  }
  const tried = new Set(attempts.map((a) => a.nurseId));
  const next = rankedNurseIds.find((id) => !tried.has(id));
  if (!next) {
    return {
      kind: "escalate",
      reason: attempts.length === 0 ? "Nobody on this ward has room. The charge nurse needs to decide (float nurse or overtime)." : "No other nurse on this ward has room. The charge nurse needs to decide.",
    };
  }
  return { kind: "send", nurseId: next };
}
