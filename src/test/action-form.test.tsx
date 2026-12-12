import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ add: vi.fn(), approve: vi.fn(), find: vi.fn() }));
vi.mock("@/lib/queries", () => ({
  useAddAction: () => ({ mutate: mocks.add, isPending: false }),
  useApproveIntervention: () => ({ mutateAsync: mocks.approve, isPending: false }),
  useFindIntervention: () => ({ mutateAsync: mocks.find }),
}));
vi.mock("@/lib/store", () => ({
  ACTION_LABELS: { checked: "Checked", recommend_rest: "Rest" },
  useStore: () => ({
    user: { id: "supervisor" },
    org: { status: "ready", activeHospitalId: "hospital-a" },
    isDemoMode: false,
  }),
}));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key, useUiText: () => (text: string) => text }));
import { ActionForm } from "@/components/action-form";
import { pendingKey, readPending } from "@/lib/pending-operations";
const key = pendingKey("approval", "supervisor", "hospital-a", "nurse-a");
beforeEach(() => {
  localStorage.clear();
  mocks.approve.mockRejectedValue(new Error("Network outcome unknown"));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: async (_key: string, fn: () => Promise<unknown>) => fn() },
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});
it("keeps manual logging independent of notification approval", () => {
  render(<ActionForm nurseId="nurse-a" predictionId={null} />);
  fireEvent.click(screen.getByRole("button", { name: "actionform.save" }));
  expect(mocks.add).toHaveBeenCalledTimes(1);
  expect(mocks.approve).not.toHaveBeenCalled();
});
it("requires a note and preserves the same request across a reload", async () => {
  const view = render(<ActionForm nurseId="nurse-a" predictionId={null} />);
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByRole("button", { name: "Approve support and notify" })).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Please check in." } });
  fireEvent.click(screen.getByRole("button", { name: "Approve support and notify" }));
  await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Check saved approval" })).not.toBeDisabled(),
  );
  expect(localStorage.getItem(key)).not.toContain("Please check in.");
  const original = mocks.approve.mock.calls[0]?.[0];
  view.unmount();
  render(<ActionForm nurseId="nurse-a" predictionId={null} />);
  expect(mocks.approve).toHaveBeenCalledTimes(1); // Never automatically resend on reload.
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Please check in." } });
  fireEvent.click(screen.getByRole("button", { name: "Approve support and notify" }));
  await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(2));
  expect(mocks.approve.mock.calls[1]?.[0]).toEqual(original);
});
it("reconciles a saved approval without sending another notification", async () => {
  localStorage.setItem(
    key,
    JSON.stringify({ requestId: "pending-1", actionType: "checked", predictionId: null }),
  );
  mocks.find.mockResolvedValue("notification-1");
  render(<ActionForm nurseId="nurse-a" predictionId={null} />);
  fireEvent.click(screen.getByRole("button", { name: "Check saved approval" }));
  await waitFor(() => expect(readPending(key)).toBeNull());
  expect(mocks.approve).not.toHaveBeenCalled();
});
it("fails closed when storage cannot retain a marker", async () => {
  const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  render(<ActionForm nurseId="nurse-a" predictionId={null} />);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Check in" } });
  fireEvent.click(screen.getByRole("button", { name: "Approve support and notify" }));
  await waitFor(() => expect(storage).toHaveBeenCalled());
  expect(mocks.approve).not.toHaveBeenCalled();
  storage.mockRestore();
});

it("prevents duplicate immediate clicks and retains a confirmed receipt", async () => {
  let finish: ((id: string) => void) | undefined;
  mocks.approve.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  render(<ActionForm nurseId="nurse-a" predictionId={null} />);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Check in" } });
  const button = screen.getByRole("button", { name: "Approve support and notify" });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(1));
  finish?.("notification-1");
  await waitFor(() => expect(readPending(key)?.notificationId).toBe("notification-1"));
  expect(mocks.approve).toHaveBeenCalledTimes(1);
});

it("still allows manual logging while a notification approval is uncertain", async () => {
  render(<ActionForm nurseId="nurse-a" predictionId={null} />);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Please check in." } });
  fireEvent.click(screen.getByRole("button", { name: "Approve support and notify" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Check saved approval" })).not.toBeDisabled(),
  );
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Contacted ward by phone; awaiting confirmation." },
  });
  fireEvent.click(screen.getByRole("button", { name: "actionform.save" }));
  expect(mocks.add).toHaveBeenCalledTimes(1);
  expect(mocks.approve).toHaveBeenCalledTimes(1);
  expect(readPending(key)?.requestId).toBeTruthy();
});

it("can review newer prediction context without changing the pending request ID", async () => {
  localStorage.setItem(
    key,
    JSON.stringify({
      requestId: "stable-id",
      actionType: "checked",
      predictionId: "old-prediction",
    }),
  );
  render(<ActionForm nurseId="nurse-a" predictionId="new-prediction" />);
  fireEvent.click(screen.getByRole("button", { name: "Review current prediction for retry" }));
  await waitFor(() => expect(readPending(key)?.predictionId).toBe("new-prediction"));
  expect(readPending(key)?.requestId).toBe("stable-id");
  expect(mocks.approve).not.toHaveBeenCalled();
});
