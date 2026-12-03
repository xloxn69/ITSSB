/**
 * Whether an inbox alert still describes its trip (docs/06 I21, web
 * parity). An alert is a past estimate: it is never called current unless
 * the live run confirms it. Mirrors the iOS `AlertCurrency`.
 */
import { ageClockMs, readInstant, type Instant, type ServerClock } from "./clock";
import { etaView } from "./presentation";
import { isTripUpdate } from "./model";
import type { AlertItem, TrackedRun } from "./model";
import type { TrackState } from "./store";

/** What the page knows about the alert's assignment right now. */
export type TripNow =
  | { kind: "checking" }
  | { kind: "unknown" }
  /** The connection dropped: the last answer may be out of date (I25). */
  | { kind: "disconnected" }
  | { kind: "no_active_run"; assignmentId: string }
  | { kind: "run"; assignmentId: string; run: TrackedRun; clock: ServerClock };

export type AlertCurrency =
  | { kind: "checking" }
  | { kind: "unknown" }
  | { kind: "recorded_update" }
  | { kind: "trip_ended" }
  | { kind: "superseded"; newerEstimateAtMs: number }
  | { kind: "latest" }
  | { kind: "expired" }
  | { kind: "running_no_estimate" }
  | { kind: "unconfirmed" };

export function alertCurrency(alert: AlertItem, trip: TripNow, now: Instant = readInstant()): AlertCurrency {
  switch (trip.kind) {
    case "checking":
    case "unknown":
      return { kind: trip.kind };
    case "disconnected":
      return { kind: "unconfirmed" };
    case "no_active_run":
      return trip.assignmentId === alert.assignmentId ? { kind: isTripUpdate(alert) ? "recorded_update" : "trip_ended" } : { kind: "unknown" };
    case "run": {
      if (trip.assignmentId !== alert.assignmentId) return { kind: "unknown" };
      if (isTripUpdate(alert)) return { kind: "recorded_update" };
      // `myRun` reports only an active run; another run or state means this one is over.
      if (trip.run.runId !== alert.runId || trip.run.state !== "active") return { kind: "trip_ended" };
      const eta = trip.run.eta;
      if (!eta) return { kind: "running_no_estimate" };
      if (trip.clock.kind === "verified" && ageClockMs(trip.clock, now) >= eta.validUntilMs) return { kind: "expired" };
      if (!etaView(trip.run, trip.clock, now)) return { kind: "running_no_estimate" };
      if (eta.generatedAtMs > alert.predictionGeneratedAtMs) return { kind: "superseded", newerEstimateAtMs: eta.generatedAtMs };
      if (eta.generatedAtMs !== alert.predictionGeneratedAtMs || eta.arrivalAtMs !== alert.predictedArrivalAtMs) {
        return { kind: "unknown" };
      }
      return { kind: "latest" };
    }
  }
}

export function alertCurrencyText(c: AlertCurrency, time: (ms: number) => string, operational = false): { title: string; detail: string } {
  switch (c.kind) {
    case "checking":
      return { title: "Checking this trip…", detail: operational ? "Checking the trip for this earlier update." : "This alert shows an earlier estimate." };
    case "unknown":
      return { title: "Couldn't check this trip", detail: operational ? "This is an earlier update. Current trip status is unavailable." : "This alert shows an earlier estimate. It may be out of date." };
    case "recorded_update":
      return { title: "Earlier trip update", detail: "This records a past change. View the current trip for today’s status and location age." };
    case "trip_ended":
      return { title: "This trip has ended", detail: "This alert is from a trip that's no longer running." };
    case "superseded":
      return { title: "There's a newer estimate", detail: `This alert is out of date. The trip above shows the estimate made at ${time(c.newerEstimateAtMs)}.` };
    case "latest":
      return { title: "This estimate is still valid", detail: "The current trip still supports this estimate. Arrival times can change." };
    case "expired":
      return { title: "This estimate has expired", detail: "This was an earlier estimate for this trip. It is no longer valid. View the current trip for updates." };
    case "running_no_estimate":
      return { title: "No current estimate", detail: "This alert is historical. The current location, GPS, stop or time cannot support an estimate right now." };
    case "unconfirmed":
      return { title: "Can't confirm right now", detail: "The connection was lost, so this trip's status can't be checked. Reconnecting…" };
  }
}

/** What the alert details may say about the trip: never cached state while the connection is lost. */
export function tripNow(state: TrackState, connectionLost: boolean): TripNow {
  if (connectionLost) return { kind: "disconnected" };
  if (state.kind === "tracking") return { kind: "run", assignmentId: state.context.assignment.assignmentId, run: state.run, clock: state.clock };
  if (state.kind === "no_active_run") return { kind: "no_active_run", assignmentId: state.context.assignment.assignmentId };
  return { kind: "unknown" };
}
