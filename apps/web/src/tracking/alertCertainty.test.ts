import { POSITION_STALE_AFTER_MS } from "@itssb/contracts";
import { myRunReady, myRunCancelledReplacementPending, myRunNoService } from "@itssb/contracts/fixtures";
import { describe, expect, it } from "vitest";
import { alertCurrency, tripNow } from "./alertDetail";
import { type Instant, type ServerClock } from "./clock";
import { runSnapshot } from "./mapping";
import type { AlertItem, TrackedRun } from "./model";
import { capturedTime, etaView, noTripCopy } from "./presentation";
import type { TrackState } from "./store";

const snapshot = runSnapshot(myRunReady);
if (snapshot.kind !== "ready") throw new Error("fixture is not ready");
const run = snapshot.run;
const start = run.position!.capturedAtMs;
const initial: Instant = { wallMs: start, monoMs: 1_000 };
const clock: ServerClock = { kind: "verified", serverNowMs: start, at: initial, uncertaintyMs: 0 };
const alert: AlertItem = {
  alertId: "fictional-alert", assignmentId: snapshot.assignmentId, runId: run.runId,
  stopLabel: run.assignedStop.label, createdAtMs: run.eta!.generatedAtMs,
  predictedArrivalAtMs: run.eta!.arrivalAtMs, predictionGeneratedAtMs: run.eta!.generatedAtMs,
};
const state = (value: TrackedRun = run, time: ServerClock = clock): TrackState => ({
  kind: "tracking", context: { assignment: { assignmentId: alert.assignmentId, relationship: "self", studentDisplayName: "Sam Example",
    routeLabel: "Route 17", stopLabel: "Oak & Pine" }, route: null, notices: { endedRun: null, serviceNotice: null } },
  run: value, clock: time,
});
const at = (elapsed: number): Instant => ({ wallMs: start + elapsed, monoMs: initial.monoMs + elapsed });
const currency = (value: TrackedRun, now = at(5_000), time: ServerClock = clock) =>
  alertCurrency(alert, tripNow(state(value, time), false), now);

describe("alert certainty uses Track admission without another subscription event", () => {
  it("expires exactly at validUntil on the same snapshot and clock", () => {
    const trip = tripNow(state(), false);
    const elapsed = run.eta!.validUntilMs - start;
    expect(alertCurrency(alert, trip, at(elapsed - 1)).kind).toBe("latest");
    expect(alertCurrency(alert, trip, at(elapsed)).kind).toBe("expired");
  });

  it.each([
    ["no GPS fix", { ...run, gpsStatus: "no_fix", lastDeviceContactAtMs: start }],
    ["missing receiver", { ...run, gpsStatus: "receiver_missing", lastDeviceContactAtMs: start }],
    ["no position", { ...run, position: null }],
    ["source changed", { ...run, eta: { ...run.eta!, sourceEventId: "another-event" } }],
    ["stop reached", { ...run, assignedStop: { ...run.assignedStop, status: "at_stop" } }],
    ["no estimate", { ...run, eta: null }],
  ] as const)("withholds the current estimate for %s", (_name, value) => {
    expect(etaView(value, clock, at(5_000))).toBeNull();
    expect(currency(value).kind).toBe("running_no_estimate");
  });

  it("rejects stale position and unverified time even with extended validity", () => {
    const long = { ...run, eta: { ...run.eta!, validUntilMs: start + 600_000 } };
    expect(currency(long, at(POSITION_STALE_AFTER_MS)).kind).toBe("running_no_estimate");
    expect(currency(run, at(5_000), { kind: "query", serverNowMs: start, receivedAtWallMs: start }).kind)
      .toBe("running_no_estimate");
  });

  it("keeps offline, later-run, completed-run and mismatched-assignment boundaries", () => {
    expect(alertCurrency(alert, tripNow(state(), true), at(5_000)).kind).toBe("unconfirmed");
    expect(currency({ ...run, runId: "later-run" }).kind).toBe("trip_ended");
    expect(currency({ ...run, state: "completed" }).kind).toBe("trip_ended");
    expect(alertCurrency(alert, { kind: "no_active_run", assignmentId: "other-child" }, at(5_000)).kind).toBe("unknown");
  });

  it("does not claim an older or different arrival estimate is the alert's estimate", () => {
    const older = { ...run, eta: { ...run.eta!, generatedAtMs: alert.predictionGeneratedAtMs - 1_000 } };
    expect(currency(older).kind).toBe("unknown");
    const changed = { ...run, eta: { ...run.eta!, arrivalAtMs: alert.predictedArrivalAtMs + 60_000 } };
    expect(currency(changed).kind).toBe("unknown");
  });
});

describe("offline no-trip certainty", () => {
  it("retains the original cancellation time and qualifies the replacement as history", () => {
    const snap = runSnapshot(myRunCancelledReplacementPending);
    if (snap.kind !== "no_active_run") throw new Error("not a no-trip fixture");
    const copy = noTripCopy(snap.notices, "UTC", { connectionLost: true, receivedAtWallMs: start });
    expect(copy.title).toBe("Trip cancelled");
    expect(copy.detail).toContain("had arranged");
    expect(copy.detail).toContain("Reconnecting");
    expect(copy.detail).not.toContain("is sending");
    expect(copy.age).toContain(capturedTime(snap.notices.endedRun!.endedAtMs!, "UTC"));
    expect(copy.age).toContain(capturedTime(start, "UTC"));
  });

  it("qualifies absence and a known school notice without inventing a receipt time", () => {
    const empty = { endedRun: null, serviceNotice: null };
    const copy = noTripCopy(empty, "UTC", { connectionLost: true });
    expect(copy.title).toBe("Can't confirm right now");
    expect(copy.detail).toContain("at the last update");
    expect(copy.age).toBe("Last receipt time unavailable");
    const snap = runSnapshot(myRunNoService);
    if (snap.kind !== "no_active_run") throw new Error("not a no-trip fixture");
    expect(noTripCopy(snap.notices, "UTC", { connectionLost: true }).detail).toContain(snap.notices.serviceNotice!.notice);
    expect(noTripCopy(empty, "UTC", { connectionLost: false }).title).toBe("No trip right now");
  });
});
