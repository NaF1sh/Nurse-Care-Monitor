import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ add: vi.fn(), approve: vi.fn() }));
vi.mock("@/lib/queries", () => ({
  useAddAction: () => ({ mutate: mocks.add, isPending: false }),
  useApproveIntervention: () => ({ mutate: mocks.approve, isPending: false }),
}));
vi.mock("@/lib/store", () => ({ ACTION_LABELS: { checked: "Checked", recommend_rest: "Rest" } }));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
import { ActionForm } from "@/components/action-form";
beforeEach(() =>
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  ),
);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it("keeps manual logging independent of notification approval", () => {
  render(<ActionForm nurseId="nurse-a" predictionId={null} />);
  fireEvent.click(screen.getByRole("button", { name: "actionform.save" }));
  expect(mocks.add).toHaveBeenCalledTimes(1);
  expect(mocks.approve).not.toHaveBeenCalled();
});
it("requires a nurse-facing note and reuses the same approval on retry", () => {
  render(<ActionForm nurseId="nurse-a" predictionId={null} />);
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByRole("button", { name: "Approve support and notify" })).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Please check in." } });
  fireEvent.click(screen.getByRole("button", { name: "Approve support and notify" }));
  fireEvent.click(screen.getByRole("button", { name: "Approve support and notify" }));
  expect(mocks.approve).toHaveBeenCalledTimes(2);
  expect(mocks.approve.mock.calls[0]?.[0]).toEqual(mocks.approve.mock.calls[1]?.[0]);
  expect(mocks.add).not.toHaveBeenCalled();
});
