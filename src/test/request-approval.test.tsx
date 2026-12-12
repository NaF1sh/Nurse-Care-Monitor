import { act, fireEvent, render, screen, cleanup, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ notify: vi.fn(), send: vi.fn(), live: false }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/lib/i18n", () => ({ useUiText: () => (text: string) => text }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => mocks.send }));
vi.mock("@/lib/notifications.functions", () => ({ sendNurseNotifications: () => {} }));
vi.mock("@/lib/queries", () => ({
  useNurses: () => ({
    data: mocks.live
      ? [{ id: "nurse-a", full_name: "Test nurse", ward: "ICU", is_active: true }]
      : [],
    isLoading: false,
    isError: false,
  }),
  useLatestPredictions: () => ({
    data: new Map([
      [
        "nurse-a",
        { api_status: "ok", stress_level: "normal", created_at: new Date().toISOString() },
      ],
    ]),
    isError: false,
  }),
  useSentNotifications: () => ({ data: [], refetch: vi.fn() }),
}));
vi.mock("@/lib/store", () => ({
  useStore: () => ({
    isDemoMode: !mocks.live,
    user: { id: mocks.live ? "supervisor" : "demo", isDemo: !mocks.live },
    org: { status: mocks.live ? "ready" : "demo", activeHospitalId: "hospital-a" },
    addNotification: mocks.notify,
  }),
  WARDS: ["ICU", "Emergency", "General", "Surgery", "Pediatrics"],
  isStale: () => false,
}));
import { Route } from "@/routes/request";
import { pendingKey, readPending } from "@/lib/pending-operations";
beforeEach(() => {
  mocks.live = false;
  localStorage.clear();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: async (_key: string, action: () => Promise<unknown>) => action() },
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("requires explicit approval before a suggested recipient receives a request", () => {
  const Page = Route.options.component as ComponentType;
  render(<Page />);
  fireEvent.click(screen.getByRole("button", { name: "Review suggested recipient" }));
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Approve and notify nurse" }));
  expect(mocks.notify).toHaveBeenCalledTimes(1);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("does not repeat an uncertain live request after reload", async () => {
  mocks.live = true;
  mocks.send.mockRejectedValue(new Error("Network outcome unknown"));
  const Page = Route.options.component as ComponentType;
  const view = render(<Page />);
  fireEvent.click(screen.getByRole("button", { name: "Review suggested recipient" }));
  fireEvent.click(screen.getByRole("button", { name: "Approve and notify nurse" }));
  await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
  const key = pendingKey("request", "supervisor", "hospital-a");
  expect(readPending(key)?.requestId).toBeTruthy();
  expect(localStorage.getItem(key)).not.toContain("Test nurse");
  view.unmount();
  render(<Page />);
  expect(screen.getByRole("button", { name: "Review suggested recipient" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Clear reconciled request" })).toBeDisabled();
  expect(mocks.send).toHaveBeenCalledTimes(1);
});

it("requires a fresh reconciliation confirmation when another tab changes the request", () => {
  mocks.live = true;
  const key = pendingKey("request", "supervisor", "hospital-a");
  localStorage.setItem(key, JSON.stringify({ requestId: "first-request" }));
  const Page = Route.options.component as ComponentType;
  render(<Page />);
  fireEvent.click(screen.getByRole("checkbox", { name: /I checked the stored history/ }));
  expect(screen.getByRole("button", { name: "Clear reconciled request" })).toBeEnabled();

  act(() => {
    localStorage.setItem(key, JSON.stringify({ requestId: "second-request" }));
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });

  expect(screen.getByRole("checkbox", { name: /I checked the stored history/ })).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Clear reconciled request" })).toBeDisabled();
  expect(readPending(key)?.requestId).toBe("second-request");
  expect(mocks.send).not.toHaveBeenCalled();
});

it("preserves a changed receipt when its storage event has not arrived yet", async () => {
  mocks.live = true;
  const key = pendingKey("request", "supervisor", "hospital-a");
  localStorage.setItem(key, JSON.stringify({ requestId: "pending-request" }));
  const Page = Route.options.component as ComponentType;
  render(<Page />);
  fireEvent.click(screen.getByRole("checkbox", { name: /I checked the stored history/ }));
  localStorage.setItem(
    key,
    JSON.stringify({ requestId: "pending-request", notificationId: "new-receipt" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Clear reconciled request" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Could not clear/));
  expect(readPending(key)?.notificationId).toBe("new-receipt");
  expect(mocks.send).not.toHaveBeenCalled();
});
