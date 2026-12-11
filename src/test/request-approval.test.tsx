import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ notify: vi.fn(), send: vi.fn() }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => mocks.send }));
vi.mock("@/lib/notifications.functions", () => ({ sendNurseNotifications: () => {} }));
vi.mock("@/lib/queries", () => ({
  useNurses: () => ({ data: [], isLoading: false, isError: false }),
  useLatestPredictions: () => ({ data: new Map(), isError: false }),
  useSentNotifications: () => ({ data: [], refetch: vi.fn() }),
}));
vi.mock("@/lib/store", () => ({
  useStore: () => ({
    isDemoMode: true,
    user: { id: "demo", isDemo: true },
    org: { status: "demo" },
    addNotification: mocks.notify,
  }),
  WARDS: ["ICU", "Emergency", "General", "Surgery", "Pediatrics"],
  isStale: () => false,
}));
import { Route } from "@/routes/request";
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
