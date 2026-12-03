/**
 * Validates `tracking:*` wire results into domain values (docs/06 §7), with
 * the same rules as the iOS `DomainMapping`: finite numbers, coordinate
 * ranges, plausible timestamps, nonnegative accuracy, safe whole revisions.
 * A bad result becomes a `MappingError` (shown as a recoverable failure),
 * never "no trip" or an empty route.
 */
import {
  ACCESS_UNAVAILABLE_REASONS,
  TRIP_UPDATE_TYPES,
  type AccessUnavailableReason,
  GPS_STATUSES,
  type GpsStatus,
  MAX_FUTURE_SKEW_MS,
  RUN_REPORT_CATEGORIES,
  RUN_STATES,
  type ReportedDelay,
  type RunState,
  SCHEMA_VERSION,
  STOP_STATUSES,
  type StopStatus,
} from "@itssb/contracts";
import type {
  AlertsSnapshot,
  AlertItem,
  AssignedStop,
  AssignmentsSnapshot,
  Coordinate,
  EndedRun,
  LivePosition,
  Preference,
  PreferenceSnapshot,
  RouteSnapshot,
  RunEta,
  RunSnapshot,
  ServiceNotice,
  TrackedRun,
  TripNotices,
} from "./model";

export class MappingError extends Error {
  constructor(readonly field: string) {
    super(`Invalid tracking field: ${field}`);
    this.name = "MappingError";
  }
}

type Json = Record<string, unknown>;

function obj(value: unknown, field: string): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new MappingError(field);
  return value as Json;
}

function str(value: unknown, field: string): string {
  if (typeof value !== "string") throw new MappingError(field);
  return value;
}

function num(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new MappingError(field);
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new MappingError(field);
  }
  return value as T;
}

export function timestamp(value: unknown, field: string): number {
  const ms = num(value, field);
  if (ms <= 0 || ms > Number.MAX_SAFE_INTEGER) throw new MappingError(field);
  return ms;
}

function safeWhole(value: unknown, field: string): number {
  const n = num(value, field);
  if (n < 0 || !Number.isSafeInteger(n)) throw new MappingError(field);
  return n;
}

export function coordinate(latitude: unknown, longitude: unknown): Coordinate {
  const lat = num(latitude, "latitude");
  const lon = num(longitude, "longitude");
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw new MappingError("coordinate");
  return { latitude: lat, longitude: lon };
}

function checkVersion(value: Json) {
  if (value.schemaVersion !== SCHEMA_VERSION) throw new MappingError("schemaVersion");
}

function reason(value: Json): AccessUnavailableReason {
  return oneOf(value.reason, ACCESS_UNAVAILABLE_REASONS, "reason");
}

function nullableFinite(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return undefined;
}

/**
 * Null for anything that is not a believable observation, so a bad point
 * never becomes a bus marker. The rest of the run stays usable.
 */
export function position(raw: unknown, serverNowMs: number): LivePosition | null {
  try {
    const p = obj(raw, "lastPosition");
    const { latitude, longitude } = coordinate(p.latitude, p.longitude);
    const capturedAtMs = timestamp(p.capturedAtMs, "capturedAtMs");
    const receivedAtMs = timestamp(p.receivedAtMs, "receivedAtMs");
    if (capturedAtMs > serverNowMs + MAX_FUTURE_SKEW_MS) return null;
    const speedMps = nullableFinite(p.speedMps);
    const headingDegrees = nullableFinite(p.headingDegrees);
    const horizontalAccuracyM = nullableFinite(p.horizontalAccuracyM);
    if (speedMps === undefined || headingDegrees === undefined || horizontalAccuracyM === undefined) return null;
    if ((speedMps ?? 0) < 0 || (horizontalAccuracyM ?? 0) < 0) return null;
    if (headingDegrees !== null && (headingDegrees < 0 || headingDegrees >= 360)) return null;
    return {
      eventId: str(p.eventId, "eventId"),
      latitude,
      longitude,
      speedMps,
      headingDegrees,
      horizontalAccuracyM,
      capturedAtMs,
      receivedAtMs,
    };
  } catch {
    return null;
  }
}

/** Null for a missing or unbelievable estimate; the rest of the run stays usable. */
export function eta(raw: unknown): RunEta | null {
  if (raw === null || raw === undefined) return null;
  try {
    const e = obj(raw, "eta");
    const arrivalAtMs = timestamp(e.arrivalAtMs, "eta.arrivalAtMs");
    const generatedAtMs = timestamp(e.generatedAtMs, "eta.generatedAtMs");
    const validUntilMs = timestamp(e.validUntilMs, "eta.validUntilMs");
    if (validUntilMs <= generatedAtMs) return null;
    return {
      arrivalAtMs,
      generatedAtMs,
      validUntilMs,
      algorithmVersion: str(e.algorithmVersion, "eta.algorithmVersion"),
      sourceEventId: str(e.sourceEventId, "eta.sourceEventId"),
    };
  } catch {
    return null;
  }
}

/** Null for a missing or malformed report; the rest of the run stays usable. Category only, never text. */
export function reportedDelay(raw: unknown): ReportedDelay | null {
  if (raw === null || raw === undefined) return null;
  try {
    const d = obj(raw, "reportedDelay");
    const reportedAtMs = timestamp(d.reportedAtMs, "reportedDelay.reportedAtMs");
    const validUntilMs = timestamp(d.validUntilMs, "reportedDelay.validUntilMs");
    if (validUntilMs <= reportedAtMs || d.source !== "driver") return null;
    const minutes = d.minutes === null ? null : safeWhole(d.minutes, "reportedDelay.minutes");
    return {
      category: oneOf(d.category, RUN_REPORT_CATEGORIES, "reportedDelay.category"),
      minutes,
      reportedAtMs,
      validUntilMs,
      source: "driver",
    };
  } catch {
    return null;
  }
}

function stop(raw: unknown, requireStatus: boolean): AssignedStop {
  const s = obj(raw, "assignedStop");
  let status: StopStatus = "unknown";
  if (s.status !== undefined) status = oneOf(s.status, STOP_STATUSES, "assignedStop.status");
  else if (requireStatus) throw new MappingError("assignedStop.status");
  return {
    ...(s.instructions === undefined ? {} : { instructions: str(s.instructions, "assignedStop.instructions") }),
    stopId: str(s.stopId, "assignedStop.stopId"),
    label: str(s.label, "assignedStop.label"),
    ...coordinate(s.latitude, s.longitude),
    status,
  };
}

function run(raw: unknown, serverNowMs: number): TrackedRun {
  const r = obj(raw, "run");
  const state: RunState = oneOf(r.state, RUN_STATES, "run.state");
  const gpsStatus: GpsStatus | null =
    r.gpsStatus === null ? null : oneOf(r.gpsStatus, GPS_STATUSES, "run.gpsStatus");
  return {
    runId: str(r.runId, "run.runId"),
    state,
    liveRevision: safeWhole(r.liveRevision, "run.liveRevision"),
    busLabel: str(r.busLabel, "run.busLabel"),
    lastDeviceContactAtMs:
      r.lastDeviceContactAtMs === null ? null : timestamp(r.lastDeviceContactAtMs, "run.lastDeviceContactAtMs"),
    gpsStatus,
    position: r.lastPosition === null ? null : position(r.lastPosition, serverNowMs),
    assignedStop: stop(r.assignedStop, true),
    nextStopId: typeof r.nextStopId === "string" ? r.nextStopId : null,
    eta: eta(r.eta),
    reportedDelay: reportedDelay(r.reportedDelay),
  };
}

const SERVICE_DATE = /^\d{4}-\d{2}-\d{2}$/;

function serviceDate(value: unknown, field: string): string {
  const date = str(value, field);
  if (!SERVICE_DATE.test(date)) throw new MappingError(field);
  return date;
}

/**
 * A missing key is an older deployment and means none. A present but
 * malformed entry is a mapping error: dropping it would show "no trip"
 * in place of a cancellation.
 */
function endedRun(raw: unknown): EndedRun | null {
  if (raw === null || raw === undefined) return null;
  const e = obj(raw, "endedRun");
  return {
    runId: str(e.runId, "endedRun.runId"),
    state: oneOf(e.state, ["completed", "cancelled"] as const, "endedRun.state"),
    serviceDate: serviceDate(e.serviceDate, "endedRun.serviceDate"),
    endedAtMs: e.endedAtMs === null ? null : timestamp(e.endedAtMs, "endedRun.endedAtMs"),
    replacement: e.replacement === null ? null : oneOf(e.replacement, ["pending"] as const, "endedRun.replacement"),
    validUntilMs: timestamp(e.validUntilMs, "endedRun.validUntilMs"),
  };
}

function serviceNotice(raw: unknown): ServiceNotice | null {
  if (raw === null || raw === undefined) return null;
  const n = obj(raw, "serviceNotice");
  const status = oneOf(n.status, ["no_service", "late_start"] as const, "serviceNotice.status");
  const minutes = n.lateStartMinutes === null ? null : safeWhole(n.lateStartMinutes, "serviceNotice.lateStartMinutes");
  if ((status === "late_start") !== (minutes !== null && minutes > 0)) {
    throw new MappingError("serviceNotice.lateStartMinutes");
  }
  return {
    serviceDate: serviceDate(n.serviceDate, "serviceNotice.serviceDate"),
    ...(n.timezone === undefined ? {} : { timezone: str(n.timezone, "serviceNotice.timezone") }),
    status,
    lateStartMinutes: minutes,
    notice: str(n.notice, "serviceNotice.notice"),
    validUntilMs: timestamp(n.validUntilMs, "serviceNotice.validUntilMs"),
  };
}

function optional<T>(map: () => T | null): T | null {
  try {
    return map();
  } catch {
    return null;
  }
}

function notices(env: Json): TripNotices {
  return { endedRun: endedRun(env.endedRun), serviceNotice: serviceNotice(env.serviceNotice) };
}

export function runSnapshot(raw: unknown): RunSnapshot {
  const env = obj(raw, "myRun");
  checkVersion(env);
  switch (env.status) {
    case "ready": {
      const serverNowMs = timestamp(env.serverNowMs, "serverNowMs");
      return {
        kind: "ready",
        assignmentId: str(env.assignmentId, "assignmentId"),
        routeVersionId: str(env.routeVersionId, "routeVersionId"),
        run: run(env.run, serverNowMs),
        serverNowMs,
        // A running trip has no ended run of its own; only the calendar applies.
        // A bad notice is dropped, like a bad estimate: the live trip stays usable.
        notices: { endedRun: null, serviceNotice: optional(() => serviceNotice(env.serviceNotice)) },
      };
    }
    case "no_active_run":
      return {
        kind: "no_active_run",
        assignmentId: str(env.assignmentId, "assignmentId"),
        routeVersionId: str(env.routeVersionId, "routeVersionId"),
        serverNowMs: timestamp(env.serverNowMs, "serverNowMs"),
        notices: notices(env),
      };
    case "access_unavailable":
      return { kind: "access_unavailable", reason: reason(env) };
    default:
      throw new MappingError("status");
  }
}

export function routeSnapshot(raw: unknown): RouteSnapshot {
  const env = obj(raw, "myRoute");
  checkVersion(env);
  switch (env.status) {
    case "ready": {
      if (!Array.isArray(env.path)) throw new MappingError("path");
      const change = env.stopChange;
      const stopChange = change && typeof change === "object" &&
        "previousStopLabel" in change && typeof change.previousStopLabel === "string" && change.previousStopLabel.trim() &&
        "effectiveAtMs" in change && typeof change.effectiveAtMs === "number" && Number.isFinite(change.effectiveAtMs) &&
        change.effectiveAtMs >= 0 && change.effectiveAtMs <= 8.64e15
        ? { previousStopLabel: change.previousStopLabel, effectiveAtMs: change.effectiveAtMs }
        : null;
      return {
        kind: "ready",
        route: {
          assignmentId: str(env.assignmentId, "assignmentId"),
          routeVersionId: str(env.routeVersionId, "routeVersionId"),
          routeLabel: str(env.routeLabel, "routeLabel"),
          path: env.path.map((p) => {
            const point = obj(p, "path");
            return coordinate(point.latitude, point.longitude);
          }),
          assignedStop: stop(env.assignedStop, false),
          ...(stopChange ? { stopChange } : {}),
        },
      };
    }
    case "access_unavailable":
      return { kind: "access_unavailable", reason: reason(env) };
    default:
      throw new MappingError("status");
  }
}

export function assignmentsSnapshot(raw: unknown): AssignmentsSnapshot {
  const env = obj(raw, "myAssignments");
  checkVersion(env);
  switch (env.status) {
    case "ready": {
      if (!Array.isArray(env.assignments)) throw new MappingError("assignments");
      return {
        kind: "ready",
        assignments: env.assignments.map((a) => {
          const item = obj(a, "assignments");
          return {
            assignmentId: str(item.assignmentId, "assignments.assignmentId"),
            ...(item.studentId === undefined ? {} : { studentId: str(item.studentId, "assignments.studentId") }),
            ...(item.direction === undefined ? {} : { direction: oneOf(item.direction, ["to_school", "from_school"] as const, "assignments.direction") }),
            relationship: oneOf(item.relationship, ["self", "guardian"] as const, "assignments.relationship"),
            studentDisplayName: str(item.studentDisplayName, "assignments.studentDisplayName"),
            ...(typeof item.familyLabel === "string" && item.familyLabel ? { familyLabel: item.familyLabel } : {}),
            routeLabel: str(item.routeLabel, "assignments.routeLabel"),
            stopLabel: str(item.stopLabel, "assignments.stopLabel"),
          };
        }),
      };
    }
    case "access_unavailable":
      return { kind: "access_unavailable", reason: reason(env) };
    default:
      throw new MappingError("status");
  }
}

export function alertsSnapshot(raw: unknown): AlertsSnapshot {
  const env = obj(raw, "myAlerts");
  checkVersion(env);
  switch (env.status) {
    case "ready": {
      if (!Array.isArray(env.alerts)) throw new MappingError("alerts");
      const estimates: AlertItem[] = env.alerts.map((a) => {
          const item = obj(a, "alerts");
          oneOf(item.type, ["approaching"] as const, "alerts.type");
          return {
            alertId: str(item.alertId, "alerts.alertId"),
            assignmentId: str(item.assignmentId, "alerts.assignmentId"),
            runId: str(item.runId, "alerts.runId"),
            stopLabel: str(item.stopLabel, "alerts.stopLabel"),
            createdAtMs: timestamp(item.createdAtMs, "alerts.createdAtMs"),
            predictedArrivalAtMs: timestamp(item.predictedArrivalAtMs, "alerts.predictedArrivalAtMs"),
            predictionGeneratedAtMs: timestamp(item.predictionGeneratedAtMs, "alerts.predictionGeneratedAtMs"),
          };
        });
      if (env.tripUpdates !== undefined && !Array.isArray(env.tripUpdates)) throw new MappingError("tripUpdates");
      const updates: AlertItem[] = (env.tripUpdates ?? []).map((raw: unknown) => {
        const item = obj(raw, "tripUpdates");
        return {
          type: oneOf(item.type, TRIP_UPDATE_TYPES, "tripUpdates.type"),
          alertId: str(item.alertId, "tripUpdates.alertId"),
          assignmentId: str(item.assignmentId, "tripUpdates.assignmentId"),
          runId: str(item.runId, "tripUpdates.runId"),
          createdAtMs: timestamp(item.createdAtMs, "tripUpdates.createdAtMs"),
          ...(item.serviceDate === undefined ? {} : { serviceDate: str(item.serviceDate, "tripUpdates.serviceDate") }),
          ...(item.serviceTimezone === undefined ? {} : { serviceTimezone: str(item.serviceTimezone, "tripUpdates.serviceTimezone") }),
        };
      });
      return { kind: "ready", alerts: [...estimates, ...updates].toSorted((a, b) =>
        b.createdAtMs - a.createdAtMs || a.alertId.localeCompare(b.alertId)) };
    }
    case "access_unavailable":
      return { kind: "access_unavailable", reason: reason(env) };
    default:
      throw new MappingError("status");
  }
}

function preference(raw: unknown): Preference {
  const p = obj(raw, "preference");
  if (p.tripUpdatesEnabled !== undefined && typeof p.tripUpdatesEnabled !== "boolean") throw new MappingError("preference.tripUpdatesEnabled");
  if (typeof p.approachingEnabled !== "boolean") throw new MappingError("preference.approachingEnabled");
  return {
    assignmentId: str(p.assignmentId, "preference.assignmentId"),
    approachingEnabled: p.approachingEnabled,
    ...(p.tripUpdatesEnabled === undefined ? {} : { tripUpdatesEnabled: p.tripUpdatesEnabled as boolean }),
    approachingMinutes: safeWhole(p.approachingMinutes, "preference.approachingMinutes"),
    updatedAtMs: p.updatedAtMs === null ? null : timestamp(p.updatedAtMs, "preference.updatedAtMs"),
  };
}

/** `notifications:myPreference` and the `saved` result of `notifications:setPreferences`. */
export function preferenceSnapshot(raw: unknown): PreferenceSnapshot {
  const env = obj(raw, "myPreference");
  checkVersion(env);
  switch (env.status) {
    case "ready":
    case "saved":
      return { kind: "ready", preference: preference(env.preference) };
    case "access_unavailable":
      return { kind: "access_unavailable", reason: reason(env) };
    default:
      throw new MappingError("status");
  }
}

/** A mutation acknowledgment must be saved; a query result cannot acknowledge a write. */
export function preferenceSaveSnapshot(raw: unknown): PreferenceSnapshot | { kind: "invalid" } {
  const env = obj(raw, "setPreferences");
  checkVersion(env);
  if (env.status === "invalid") {
    str(env.message, "setPreferences.message");
    return { kind: "invalid" };
  }
  if (env.status !== "saved" && env.status !== "access_unavailable") throw new MappingError("status");
  return preferenceSnapshot(raw);
}
