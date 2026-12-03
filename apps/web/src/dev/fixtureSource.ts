/**
 * Development-only tracking source built from the canonical fictional
 * fixtures in `@itssb/contracts`. Imported only behind `import.meta.env.DEV`,
 * so a production build cannot show an invented position.
 *
 * Times are shifted to "now" so each scenario shows its state as it would
 * look live, and the age keeps advancing on screen.
 */
import { localDate } from "@itssb/contracts";
import type { MyAssignmentsResult, MyRunResult } from "@itssb/contracts";
import {
  myAlertsEmpty,
  myAlertsReady,
  myAssignmentsReady,
  myAssignmentsFamilyLabels,
  myPreferenceDefault,
  myPreferenceReady,
  myRouteReady,
  myRunCancelled,
  myRunCancelledReplacementPending,
  myRunCompleted,
  myRunLateStart,
  myRunNoService,
  myRunReady,
} from "@itssb/contracts/fixtures";
import { SessionExpiredError, type TrackingSource } from "../tracking/store";

export const FIXTURE_SCENARIOS = [
  "live",
  "eta",
  "at-stop",
  "at-stop-stale",
  "offline-at-stop",
  "at-stop-no-fix",
  "passed",
  "aging",
  "stale",
  "no-fix",
  "receiver-missing",
  "awaiting",
  "completed",
  "cancelled",
  "no-run",
  "trip-cancelled",
  "replacement-pending",
  "trip-completed",
  "no-service",
  "late-start",
  "late-start-live",
  "no-access",
  "signed-out",
  "error",
  "loading",
  "two-students",
  "school-family-labels",
  "offline-no-run",
  "offline-live",
  "reported-delay",
  "offline-trip-cancelled",
  "offline-replacement-pending",
  "offline-no-service",
  "offline-late-start",
  "alert-valid",
  "alert-expiring",
  "alert-expired",
  "alert-no-fix",
  "offline-alert",
  "alert-stale",
  "alert-new-run",
  "alert-completed",
  "alert-unverified",
] as const;
export type FixtureScenario = (typeof FIXTURE_SCENARIOS)[number];

const readyRun = myRunReady as Extract<MyRunResult, { status: "ready" }>;
const readyAssignments = myAssignmentsReady as Extract<MyAssignmentsResult, { status: "ready" }>;

const AGE_MS: Partial<Record<FixtureScenario, number>> = {
  live: 3_000,
  eta: 3_000,
  "at-stop": 3_000,
  "at-stop-stale": 6 * 60_000,
  passed: 3_000,
  "two-students": 3_000,
  "late-start-live": 3_000,
  aging: 45_000,
  stale: 6 * 60_000,
  "no-fix": 20_000,
};

/** Today's ended trip or calendar notice (docs/08 §8), shifted to now and valid until tomorrow. */
const NOTICE_FIXTURES: Partial<Record<FixtureScenario, MyRunResult>> = {
  "trip-cancelled": myRunCancelled,
  "offline-trip-cancelled": myRunCancelled,
  "offline-replacement-pending": myRunCancelledReplacementPending,
  "offline-no-service": myRunNoService,
  "offline-late-start": myRunLateStart,
  "replacement-pending": myRunCancelledReplacementPending,
  "trip-completed": myRunCompleted,
  "no-service": myRunNoService,
  "late-start": myRunLateStart,
};

function shiftedNotices(fixture: MyRunResult, now: number) {
  if (fixture.status !== "no_active_run") throw new Error("fixture");
  const validUntilMs = now + 24 * 60 * 60_000;
  return {
    endedRun: fixture.endedRun && { ...fixture.endedRun, endedAtMs: now - 25 * 60_000, validUntilMs },
    serviceNotice: fixture.serviceNotice && { ...fixture.serviceNotice, serviceDate: localDate(now, fixture.serviceNotice.timezone ?? "America/New_York"), validUntilMs },
  };
}

function runFor(scenario: FixtureScenario, assignmentId: string): unknown {
  const now = Date.now();
  const notice = NOTICE_FIXTURES[scenario];
  if (notice) return { ...notice, serverNowMs: now, assignmentId, ...shiftedNotices(notice, now) };
  if (scenario === "no-run" || scenario === "offline-no-run") {
    return { schemaVersion: 1, status: "no_active_run", serverNowMs: now, assignmentId, routeVersionId: readyRun.routeVersionId, run: null };
  }
  if (scenario === "no-access") {
    return { schemaVersion: 1, status: "access_unavailable", serverNowMs: now, reason: "not_permitted" };
  }
  const captured = now - (AGE_MS[scenario] ?? 3_000);
  const position = readyRun.run.lastPosition && {
    ...readyRun.run.lastPosition,
    capturedAtMs: captured,
    receivedAtMs: captured + 400,
  };
  const run = { ...readyRun.run, lastDeviceContactAtMs: captured + 400, lastPosition: position, eta: null };
  switch (scenario) {
    case "eta": {
      // The canonical estimate, shifted to now: 6 minutes out, made 2 s ago.
      const e = readyRun.run.eta!;
      Object.assign(run, {
        eta: {
          ...e,
          arrivalAtMs: captured + 6 * 60_000,
          generatedAtMs: now - 2_000,
          validUntilMs: captured + 60_000,
          sourceEventId: position?.eventId ?? e.sourceEventId,
        },
      });
      break;
    }
    case "at-stop":
    case "at-stop-stale":
    case "offline-at-stop":
    case "at-stop-no-fix":
    case "passed":
      Object.assign(run, {
        assignedStop: { ...readyRun.run.assignedStop, status: scenario === "passed" ? "passed" : "at_stop" },
        ...(scenario === "at-stop-no-fix" ? { gpsStatus: "no_fix", lastDeviceContactAtMs: now } : {}),
      });
      break;
    case "no-fix":
      Object.assign(run, { gpsStatus: "no_fix", lastDeviceContactAtMs: now - 2_000 });
      break;
    case "receiver-missing":
      Object.assign(run, { gpsStatus: "receiver_missing", lastPosition: null, liveRevision: 0, lastDeviceContactAtMs: now - 2_000 });
      break;
    case "awaiting":
      Object.assign(run, { gpsStatus: null, lastPosition: null, liveRevision: 0, lastDeviceContactAtMs: null });
      break;
    case "completed":
    case "cancelled":
      Object.assign(run, { state: scenario });
      break;
    case "reported-delay":
      // The driver reported traffic three minutes ago; no ETA is available.
      Object.assign(run, {
        reportedDelay: { category: "traffic", minutes: 10, reportedAtMs: now - 3 * 60_000, validUntilMs: now + 57 * 60_000, source: "driver" },
      });
      break;
  }
  const serviceNotice = scenario === "late-start-live" ? shiftedNotices(myRunLateStart, now).serviceNotice : null;
  return { ...readyRun, serverNowMs: now, assignmentId, run, serviceNotice };
}

function alertRunFor(scenario: FixtureScenario, assignmentId: string, now: number): MyRunResult {
  const captured = now - (scenario === "alert-stale" ? 300_000 : 4_000);
  const position = { ...readyRun.run.lastPosition!, capturedAtMs: captured, receivedAtMs: captured + 400 };
  const validFor = scenario === "alert-expired" ? -1_000 : scenario === "alert-expiring" ? 10_000 : 600_000;
  return {
    ...readyRun, serverNowMs: now, assignmentId,
    run: {
      ...readyRun.run,
      runId: scenario === "alert-new-run" ? "demo_run_002" : readyRun.run.runId,
      state: scenario === "alert-completed" ? "completed" : "active",
      gpsStatus: scenario === "alert-no-fix" ? "no_fix" : "valid",
      lastPosition: position, lastDeviceContactAtMs: now - 2_000,
      assignedStop: { ...readyRun.run.assignedStop, status: "upcoming" },
      eta: { ...readyRun.run.eta!, sourceEventId: position.eventId,
        generatedAtMs: now - 2_000, arrivalAtMs: now + 360_000, validUntilMs: now + validFor },
    },
  };
}

const never = () => () => {};

export function fixtureSource(scenario: FixtureScenario): TrackingSource {
  const isAlert = scenario.startsWith("alert-") || scenario === "offline-alert";
  const anchor = Date.now();
  return {
    assignments(onValue, onError) {
      if (scenario === "loading") return never();
      if (scenario === "error") {
        const t = setTimeout(() => onError(new Error("fixture: network unavailable")), 0);
        return () => clearTimeout(t);
      }
      if (scenario === "signed-out") {
        const t = setTimeout(() => onError(new SessionExpiredError()), 0);
        return () => clearTimeout(t);
      }
      const assignments = scenario === "school-family-labels"
        ? myAssignmentsFamilyLabels.assignments : [...readyAssignments.assignments];
      if (scenario === "two-students") {
        assignments.push({
          assignmentId: "demo_assignment_002",
          relationship: "guardian",
          studentDisplayName: "Jordan Example",
          routeLabel: "Route 17 Morning",
          stopLabel: "Maple & 3rd",
        });
      }
      const t = setTimeout(() => onValue({ ...readyAssignments, serverNowMs: Date.now(), assignments }), 0);
      return () => clearTimeout(t);
    },
    run(assignmentId, onValue) {
      const t = setTimeout(() => onValue(isAlert
        ? alertRunFor(scenario, assignmentId, anchor)
        : runFor(scenario, assignmentId)), 0);
      return () => clearTimeout(t);
    },
    route(assignmentId, onValue) {
      const t = setTimeout(() => onValue({ ...myRouteReady, serverNowMs: Date.now(), assignmentId }), 0);
      return () => clearTimeout(t);
    },
    serverTime: async () => {
      if (scenario === "alert-unverified") throw new Error("fixture: time unavailable");
      return Date.now();
    },
    alerts(onValue) {
      const base = scenario === "eta" || isAlert ? myAlertsReady : myAlertsEmpty;
      const now = isAlert ? anchor : Date.now();
      const alerts =
        base.status === "ready"
          ? base.alerts.map((a) => ({ ...a,
            createdAtMs: now - (isAlert ? 2_000 : 70_000),
            predictionGeneratedAtMs: now - (isAlert ? 2_000 : 70_000),
            predictedArrivalAtMs: now + (isAlert ? 360_000 : 4 * 60_000),
          }))
          : [];
      const t = setTimeout(() => onValue({ ...base, serverNowMs: now, alerts }), 0);
      return () => clearTimeout(t);
    },
    preference(assignmentId, onValue) {
      const base = scenario === "eta" ? myPreferenceReady : myPreferenceDefault;
      const t = setTimeout(() => onValue({ ...base, serverNowMs: Date.now(), preference: { ...(base as { preference: object }).preference, assignmentId } }), 0);
      return () => clearTimeout(t);
    },
    async setPreference(args) {
      // Fixture mode never writes anywhere; it echoes the choice as saved.
      return {
        schemaVersion: 1,
        status: "saved",
        serverNowMs: Date.now(),
        preference: { assignmentId: args.assignmentId, approachingEnabled: args.approachingEnabled, approachingMinutes: args.approachingMinutes, updatedAtMs: Date.now() },
      };
    },
    connection(onChange) {
      if (!scenario.startsWith("offline")) return () => {};
      const t = setTimeout(() => onChange(false), 50);
      return () => clearTimeout(t);
    },
  };
}
