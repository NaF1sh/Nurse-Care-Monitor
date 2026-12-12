import { describe, expect, it } from "vitest";
import { ANSWER_TIMEOUT_MS, applyReply, applyTimeout, nextStep, type Attempt } from "@/lib/auto-assign";

const T = 1_000_000;
const sent = (nurseId: string, sentAt = T, state: Attempt["state"] = "waiting"): Attempt => ({ nurseId, nurseName: nurseId, sentAt, state, simulated: true });

describe("auto-assign", () => {
  it("sends to the best nurse first", () => expect(nextStep(["a", "b"], [], T)).toEqual({ kind: "send", nurseId: "a" }));

  it("waits while the nurse has time to answer", () => {
    const s = nextStep(["a", "b"], [sent("a")], T + 30_000);
    expect(s).toMatchObject({ kind: "wait", nurseId: "a", msLeft: ANSWER_TIMEOUT_MS - 30_000 });
  });

  it("is done when she accepts", () => {
    expect(nextStep(["a", "b"], applyReply([sent("a")], "a", "accepted"), T)).toEqual({ kind: "done", nurseId: "a" });
  });

  it("moves to the next nurse when she declines", () => {
    expect(nextStep(["a", "b"], applyReply([sent("a")], "a", "declined"), T)).toEqual({ kind: "send", nurseId: "b" });
  });

  it("moves to the next nurse when she does not answer in time", () => {
    const attempts = applyTimeout([sent("a")], T + ANSWER_TIMEOUT_MS);
    expect(attempts[0]?.state).toBe("no_answer");
    expect(nextStep(["a", "b"], attempts, T + ANSWER_TIMEOUT_MS)).toEqual({ kind: "send", nurseId: "b" });
  });

  it("escalates when nobody is left or nobody has room", () => {
    expect(nextStep([], [], T).kind).toBe("escalate");
    expect(nextStep(["a"], [sent("a", T, "declined")], T).kind).toBe("escalate");
  });

  it("escalates after the maximum number of tries", () => {
    const tried = [sent("a", T, "declined"), sent("b", T, "no_answer"), sent("c", T, "declined")];
    expect(nextStep(["a", "b", "c", "d"], tried, T).kind).toBe("escalate");
  });

  it("ignores replies other than accept or decline", () => {
    expect(applyReply([sent("a")], "a", "maybe")[0]?.state).toBe("waiting");
  });
});


describe("live request safety", () => {
  it("pauses after an uncertain send", () => {
    expect(nextStep(["a", "b"], [{ ...sent("a"), state: "uncertain", simulated: false }], T).kind).toBe("escalate");
  });
  it("does not offer another nurse while a timed-out live request remains answerable", () => {
    const attempts = applyTimeout([{ ...sent("a"), simulated: false }], T + ANSWER_TIMEOUT_MS);
    expect(nextStep(["a", "b"], attempts, T + ANSWER_TIMEOUT_MS).kind).toBe("escalate");
    expect(nextStep(["a", "b"], applyReply(attempts, "a", "accepted"), T).kind).toBe("done");
  });
  it("does not overwrite a recorded acceptance", () => {
    expect(applyReply([sent("a", T, "accepted")], "a", "declined")[0]?.state).toBe("accepted");
  });
});
