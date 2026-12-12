import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPending,
  pendingKey,
  readPending,
  savePending,
  withPendingLock,
} from "@/lib/pending-operations";
beforeEach(() => localStorage.clear());
describe("opaque pending operations", () => {
  it("scopes markers to user, hospital, nurse and operation", () => {
    const keys = [
      pendingKey("approval", "u", "h", "n"),
      pendingKey("approval", "other", "h", "n"),
      pendingKey("approval", "u", "other", "n"),
      pendingKey("approval", "u", "h", "other"),
      pendingKey("request", "u", "h", "n"),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    savePending(keys[0]!, { requestId: "one" });
    expect(readPending(keys[1]!)).toBeNull();
  });
  it("never overwrites unresolved markers or clears a newer operation", () => {
    savePending("test", { requestId: "one" });
    expect(() => savePending("test", { requestId: "two" })).toThrow(/reconciliation/);
    clearPending("test", "two");
    expect(readPending("test")?.requestId).toBe("one");
    savePending("test", { requestId: "one", notificationId: "receipt" });
    expect(readPending("test")?.notificationId).toBe("receipt");
  });
  it("fails closed on corrupt persistence", () => {
    localStorage.setItem("test", "{broken");
    expect(() => readPending("test")).toThrow();
    expect(() => savePending("test", { requestId: "new" })).toThrow();
  });
  it("does not invoke a write without Web Locks", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    const action = vi.fn();
    await expect(withPendingLock("test", action)).rejects.toThrow(/Web Locks/);
    expect(action).not.toHaveBeenCalled();
  });
});
