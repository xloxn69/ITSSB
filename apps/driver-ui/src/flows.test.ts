import { describe, expect, it } from "vitest";
import {
  afterShiftAnswered,
  afterShiftCounts,
  afterShiftOutcome,
  cancelledBanner,
  draftFrozen,
  positionsText,
  positionSummary,
  preflightChecks,
  shiftDuration,
  shiftEndingLine,
  shiftLeft,
  SHIFT_ENDING_MS,
  SHIFT_SHORT_MS,
  startBlockers,
  SENT_STATES,
  submissionLabel,
  submissionStatus,
  submitBlocked,
  summaryChecks,
} from "./flows.js";
import { selectScreen } from "./screens.js";
import type { DraftSummary, SubmissionDetail } from "./snapshot.js";
import { observed, snapshot } from "./testing.js";

const base = { runId: "demo_run_001", endedAtMs: 0, endSync: "accepted", endError: null, endAttempts: 1 } as const;

describe("trip summary positions", () => {
  it("never says all accepted when some were rejected", () => {
    const t = positionsText({ ...base, positionsRecorded: 5, positionsWaiting: 0, positionsAccepted: 4, positionsRejected: 1 });
    expect(t).toContain("1 rejected");
    expect(t).not.toContain("all accepted");
  });

  it("names waiting positions", () => {
    const t = positionsText({ ...base, positionsRecorded: 3, positionsWaiting: 2, positionsAccepted: 1, positionsRejected: 0 });
    expect(t).toBe("3 recorded; 1 accepted by the school server; 2 saved here, awaiting confirmation.");
  });
});

describe("run cancelled by the school (docs/13 D14)", () => {
  const cancelledAtMs = 1_795_611_000_000;
  const cancelled = {
    ...base,
    endedBy: "school",
    cancelledAtMs,
    cancelNotedAtMs: cancelledAtMs + 20_000,
    endedAtMs: cancelledAtMs,
    endSync: "not_needed",
    endAttempts: 0,
    positionsRecorded: 5,
    positionsWaiting: 0,
    positionsAccepted: 3,
    positionsRejected: 2,
  } as const;
  const time = new Date(cancelledAtMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  it("tells the driver on the dashboard, with the time, until another run starts", () => {
    const o = observed(snapshot({ run: null, lastEndedRun: cancelled }));
    expect(cancelledBanner(o)?.text).toBe(`Run cancelled by the school at ${time}. This bus stopped recording it.`);
    expect(cancelledBanner(observed(snapshot({ run: { runId: "demo_run_002", state: "active" }, lastEndedRun: cancelled })))).toBeNull();
    expect(cancelledBanner(observed(snapshot({ run: null, lastEndedRun: { ...base, positionsRecorded: 1, positionsWaiting: 0 } })))).toBeNull();
  });

  it("never calls the cancelled run completed or its end synced", () => {
    const rows = summaryChecks(cancelled);
    expect(rows.map(([label]) => label)).toEqual(["Cancelled by the school", "Positions"]);
    expect(rows[0]?.[2]).toContain(`Run cancelled by the school at ${time}.`);
    expect(rows[1]?.[2]).toContain("2 rejected");
  });

  it("shows the cancellation first when the driver ended it before the bus heard", () => {
    const driverEndedAtMs = cancelledAtMs + 60_000;
    const rows = summaryChecks({ ...cancelled, driverEndedAtMs, endSync: "rejected", endError: "RUN_NOT_ACTIVE" });
    expect(rows.map(([label]) => label)).toEqual(["Cancelled by the school", "Ended on this bus", "Positions"]);
    const ended = new Date(driverEndedAtMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    expect(rows[1]?.[2]).toContain(`You ended it at ${ended}, after the school had cancelled it.`);
  });

  it("still shows a driver-ended run as completed", () => {
    const rows = summaryChecks({ ...base, positionsRecorded: 1, positionsWaiting: 0 });
    expect(rows.map(([label]) => label)).toEqual(["Completed on this device", "End confirmation", "Positions"]);
  });
});

const NOW = 1_795_612_000_000;
const detail = (over: Partial<SubmissionDetail> = {}): SubmissionDetail => ({
  requestId: "4f1e2d3c-5b6a-4978-8a6b-5c4d3e2f1a0b",
  queuedAtMs: NOW - 600_000,
  attempts: 0,
  waitingReason: null,
  code: null,
  problem: null,
  decisionReason: null,
  reviewedAtMs: null,
  reviewCheckedAtMs: null,
  ...over,
});
const draft = (submission: DraftSummary["submission"], over: Partial<SubmissionDetail> | null = {}): DraftSummary => ({
  draftId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
  name: "Maple Loop Morning",
  direction: "to_school",
  status: "finished",
  submission,
  submissionDetail: submission === "not_submitted" || over === null ? null : detail(over),
  startedAtMs: NOW - 3_600_000,
  finishedAtMs: NOW - 1_800_000,
  pointCount: 120,
  gapCount: 0,
  lastPointCapturedAtMs: NOW - 1_800_000,
  stopCount: 4,
});
const parkedUnlocked = (submitRoute: { available: boolean; reason?: string } = { available: true }) =>
  observed(snapshot({ motion: { state: "stopped", parked: true }, session: { unlocked: true }, capabilities: { submitRoute } }));

describe("D10/D11 review wording", () => {
  it("never calls a draft submitted before the school server accepted it", () => {
    for (const state of ["not_submitted", "pending", "refused"] as const) {
      const words = `${submissionLabel(draft(state))} ${submissionStatus(draft(state, { attempts: 2 }), NOW).text}`;
      expect(words).not.toMatch(/Submitted\.|Awaiting approval|Approved/);
      expect(words).toContain("ot submitted");
    }
  });

  it("pending says it is saved here and how often it was tried", () => {
    const s = submissionStatus(draft("pending", { attempts: 3, waitingReason: "The school server did not accept this device's credential." }), NOW);
    expect(s.level).toBe("warn");
    expect(s.text).toContain("Saved on this device. Waiting to send");
    expect(s.text).toContain("Tried 3 times.");
    expect(s.text).toContain("credential");
  });

  it("refused names the server's reason", () => {
    const s = submissionStatus(draft("refused", { problem: "Your driver authorization had ended." }), NOW);
    expect(s).toEqual({ level: "problem", text: "Not submitted. Your driver authorization had ended." });
  });

  it("awaiting approval shows when the status was last read", () => {
    expect(submissionStatus(draft("submitted", { reviewCheckedAtMs: NOW - 180_000 }), NOW).text).toContain("Awaiting approval by school staff (checked 3 min ago)");
    expect(submissionStatus(draft("submitted", { reviewCheckedAtMs: null }), NOW).text).toContain("not checked yet");
    expect(submissionLabel(draft("submitted"))).toBe("Awaiting approval");
  });

  it("approval keeps assignment separate and rejection directs drivers to feedback", () => {
    const ok = submissionStatus(draft("approved", { reviewCheckedAtMs: NOW - 5_000 }), NOW);
    expect(ok.level).toBe("ok");
    expect(ok.text).toContain("a run already started keeps its route");
    const no = submissionStatus(draft("rejected", { reviewCheckedAtMs: NOW, decisionReason: "Stop 2 is on the wrong side of the road." }), NOW);
    expect(no.level).toBe("problem");
    expect(no.text).toContain("Read school feedback");
    expect(no.text).toContain("record a new path to change positions");
    expect(ok.text).toContain("Approval does not assign it to this bus");
  });

  it("only drafts the server holds open D11; anything submitted is frozen", () => {
    expect([...SENT_STATES].toSorted()).toEqual(["approved", "rejected", "submitted", "unknown"]);
    expect(draftFrozen(draft("not_submitted"))).toBe(false);
    expect(draftFrozen(draft("pending"))).toBe(true);
    expect(draftFrozen(draft("refused"))).toBe(true);
  });

  it("D11 needs an unlocked driver", () => {
    expect(selectScreen(observed(snapshot({ session: { unlocked: false } })), "D11")).toBe("D04");
    expect(selectScreen(parkedUnlocked(), "D11")).toBe("D11");
  });
});

describe("Submit for review availability", () => {
  it("is available for a finished draft with stops, unlocked and parked", () => {
    expect(submitBlocked(parkedUnlocked(), draft("not_submitted"))).toBeNull();
  });

  it("says why not, in the order a driver can fix it", () => {
    const reason = "Route review is on the school server, and this device has none set up.";
    expect(submitBlocked(parkedUnlocked({ available: false, reason }), draft("not_submitted"))).toBe(reason);
    expect(submitBlocked(parkedUnlocked(), { ...draft("not_submitted"), stopCount: 0 })).toBe("Mark at least one stop to submit.");
    expect(submitBlocked(parkedUnlocked(), { ...draft("not_submitted"), pointCount: 1 })).toContain("Too few points");
    const moving = observed(snapshot({ motion: { state: "moving", parked: false }, session: { unlocked: true }, capabilities: { submitRoute: { available: true } } }));
    expect(submitBlocked(moving, draft("not_submitted"))).toBe("Stop safely and confirm the bus is parked.");
  });
});

describe("truthful readiness and location scope", () => {
  it("cannot derive active-trip acceptance from an empty device queue", () => {
    expect(positionSummary(null).level).toBe("unknown");
    expect(positionSummary(null).text).toContain("unknown");
  });

  it("keeps older trip totals unknown instead of green when acceptance is omitted", () => {
    expect(summaryChecks({ ...base, positionsRecorded: 4, positionsWaiting: 0 }).find(([label]) => label === "Positions")?.[1]).toBe("unknown");
    expect(positionsText({ ...base, positionsRecorded: 4, positionsWaiting: 0 })).toContain("unknown");
  });

  it("only marks a fully accounted accepted trip green", () => {
    const ended = { ...base, positionsRecorded: 5, positionsWaiting: 0, positionsAccepted: 5, positionsRejected: 0 };
    expect(positionSummary(ended).level).toBe("ok");
    expect(positionSummary({ ...ended, positionsAccepted: 3 }).level).toBe("unknown");
    expect(positionSummary({ ...ended, positionsRejected: 2 }).level).toBe("problem");
    expect(positionSummary({ ...ended, positionsWaiting: 2 }).level).toBe("warn");
  });

  it("preflight never infers roster readiness from a healthy service or student changes", () => {
    const o = observed(snapshot({ capabilities: { startRoute: { available: true } }, studentChanges: { pending: 1, rejected: [] } }));
    const rows = preflightChecks(o, null);
    expect(rows.find(([label]) => label === "Roster")?.[1]).toBe("unknown");
    expect(rows.find(([label]) => label === "Storage")?.[1]).toBe("unknown");
    expect(rows.find(([label]) => label === "Driver")?.[1]).not.toBe("ok");
  });

  it("blocks known active recording, obsolete route selection, and missing grant", () => {
    const d = draft("not_submitted");
    const o = observed(snapshot({ capabilities: { startRoute: { available: true } }, recording: { ...d, status: "recording" } }));
    expect(startBlockers(o, "old_route")).toContain("Finish the route recording first.");
    expect(startBlockers(observed(snapshot({ capabilities: { startRoute: { available: true } } })), "old_route", { csrfToken: "fictional", driver: null, drivers: [], routes: [], lockoutRemainingS: 0 })).toContain("Choose one of your assigned approved routes.");
    expect(startBlockers(observed(snapshot({ capabilities: { startRoute: { available: false, reason: "No operating grant." } } })), "route")).toContain("No operating grant.");
  });
});

describe("shift time before and during a trip (docs/08 §6)", () => {
  const driverSession = { csrfToken: "x", driver: { driverId: "d", displayName: "Dana Example" }, drivers: [], routes: [], lockoutRemainingS: 0 };
  const withShift = (remainingMs: number) => observed(snapshot({
    session: { unlocked: true, driverName: "Dana Example", shiftEndsAtMs: Date.UTC(2026, 11, 1, 15, 30), shiftRemainingMs: remainingMs } }));

  it("names spans of shift time in words, never as a clock", () => {
    expect(shiftDuration(25 * 60_000)).toBe("25 min");
    expect(shiftDuration(2 * 3600_000 + 10 * 60_000)).toBe("2 h 10 min");
    expect(shiftDuration(3600_000)).toBe("1 h");
    expect(shiftDuration(-5)).toBe("0 min");
  });

  it("warns on the start screen when the shift is short, without blocking the start", () => {
    const short = preflightChecks(withShift(SHIFT_SHORT_MS - 60_000), driverSession).find(([label]) => label === "Driver");
    expect(short?.[1]).toBe("warn");
    expect(short?.[2]).toMatch(/shift ends at .* \(59 min left\)\. Renew with the office now if the trip may run longer\./);
    const long = preflightChecks(withShift(3 * 3600_000), driverSession).find(([label]) => label === "Driver");
    expect(long?.[1]).toBe("ok");
    expect(startBlockers(withShift(60_000), "route")).not.toContain(expect.stringMatching(/shift/i));
  });

  it("counts down from the monotonic remaining time, not the wall clock", () => {
    const o = { ...withShift(10 * 60_000), elapsedMs: 4 * 60_000 };
    expect(shiftLeft(o)?.leftMs).toBe(6 * 60_000);
    expect(shiftLeft(observed(snapshot({ session: { unlocked: false } })))).toBeNull();
  });

  const during = (remainingMs: number, motion: "moving" | "stopped") => observed(snapshot({ run: { runId: "r", state: "active" }, motion: { state: motion, parked: false },
    session: { unlocked: true, driverName: "Dana Example", shiftEndsAtMs: Date.UTC(2026, 11, 1, 15, 30), shiftRemainingMs: remainingMs } }));

  it("gives the in-trip notice from the last half hour, wherever the bus is", () => {
    expect(shiftEndingLine(during(SHIFT_ENDING_MS + 60_000, "moving"))).toBeNull();
    expect(shiftEndingLine(during(20 * 60_000, "moving"))?.text).toMatch(/^Your shift ends at .* \(20 min left\)\. You can still end this trip afterward with your shift PIN/);
    expect(shiftEndingLine({ ...during(20 * 60_000, "moving"), snapshot: { ...during(20 * 60_000, "moving").snapshot!, run: null } })).toBeNull();
  });
});

describe("end after the shift: the school's answer comes from the polled trip state (docs/08 §6)", () => {
  const RUN = "fictional_run";
  type End = { status: "pending" | "rejected"; message?: string; sent?: boolean; attempts?: number };
  const active = (end?: End, notSent?: { count: number; latest: boolean; message?: string }) => observed(snapshot({ run: { runId: RUN, state: "active" },
    capabilities: { endAfterShift: { available: true, runId: RUN, ...(end ? { end } : {}), ...(notSent ? { notSent } : {}) } } }));
  const blocked = "Not sent: the bus moved or GPS went stale before the end could leave. Nothing reached the school. Stop safely and end again.";

  it("shows nothing until an end was sent, then follows the latest answer for that trip", () => {
    expect(afterShiftOutcome(active(), RUN)).toBeNull();
    expect(afterShiftOutcome(active({ status: "pending", message: "No answer from the school." }), RUN)).toEqual({ kind: "pending", text: "No answer from the school." });
    expect(afterShiftOutcome(active({ status: "rejected", message: "Ask the office." }), RUN)).toEqual({ kind: "problem", text: "Ask the office." });
    expect(afterShiftOutcome(active({ status: "pending" }), "another_run")).toBeNull();
    // Saved but never sent (the bus moved, or a restart): never "no answer from the school".
    expect(afterShiftOutcome(active({ status: "pending", sent: false }), RUN)?.text).toMatch(/saved on this bus but has not reached the school/);
  });

  it("lets a later answer for the same trip replace a timeout on this screen", () => {
    // The screen sent its end when the trip had 1 send and got no answer from the device.
    const since = { attempts: 1, notSent: 0 };
    expect(afterShiftAnswered(active({ status: "pending", attempts: 1 }), RUN, since)).toBe(false);
    expect(afterShiftAnswered(active(), RUN, { attempts: 0, notSent: 0 })).toBe(false);
    expect(afterShiftAnswered(active({ status: "rejected", attempts: 2 }), RUN, since)).toBe(true);
    expect(afterShiftAnswered(observed(snapshot({ run: null })), RUN, since)).toBe(true); // the trip is over
    expect(afterShiftAnswered(observed(null), RUN, since)).toBe(false); // nothing polled yet
  });

  it("lets a refusal before sending replace a timeout, without reading as sent or answered", () => {
    const since = afterShiftCounts(active({ status: "pending", sent: false, attempts: 0 }, { count: 1, latest: true, message: blocked }), RUN);
    expect(since).toEqual({ attempts: 0, notSent: 1 });
    // The bus refused this attempt too (it moved during a slow reconnect): no send was counted.
    const now = active({ status: "pending", sent: false, attempts: 0 }, { count: 2, latest: true, message: blocked });
    expect(afterShiftAnswered(now, RUN, since)).toBe(true);
    expect(afterShiftOutcome(now, RUN)).toEqual({ kind: "problem", text: blocked });
    // Sent since: the school's answer, not the old refusal, is the latest outcome.
    const sentSince = active({ status: "rejected", sent: true, attempts: 1, message: "Ask the office." }, { count: 2, latest: false, message: blocked });
    expect(afterShiftOutcome(sentSince, RUN)).toEqual({ kind: "problem", text: "Ask the office." });
  });

  it("keeps a receipt once the trip ended, from that trip's own summary only", () => {
    const ended = (over: Partial<import("./snapshot.js").EndedRun>) => observed(snapshot({ run: null,
      lastEndedRun: { runId: RUN, endedBy: "driver", endedAtMs: 0, endSync: "accepted", endError: null, endAttempts: 1, positionsRecorded: 3, positionsWaiting: 0, ...over } }));
    expect(afterShiftOutcome(ended({}), RUN)).toEqual({ kind: "ok", text: "Trip ended and confirmed by the school. Ask the office to approve your next shift." });
    expect(afterShiftOutcome(ended({ endedBy: "school", endSync: "not_needed" }), RUN)?.text).toMatch(/school cancelled this trip/);
    expect(afterShiftOutcome(ended({ runId: "a_later_trip" }), RUN)).toBeNull();
    expect(afterShiftOutcome(ended({}), null)).toBeNull();
  });
});
