import type { RosterResponse } from "./checkIns.js";
import type { RunState } from "./index.js";

/**
 * Online run start and end from the Pi (docs/08 §6):
 * `POST /device/v1/trip-events`.
 *
 * The device is identified by its bearer credential. The body carries a
 * server-issued driver operating grant; a device credential alone never
 * starts or ends a run. `requestId` is persisted on the Pi before sending
 * and reused on every retry, so a retry returns the original result.
 */

/** Upper bound for one trip-event body. */
export const MAX_TRIP_EVENT_BODY_BYTES = 8 * 1024;

export interface StartRunRequest {
  schemaVersion: 1;
  requestId: string;
  type: "startRun";
  driverOperatingGrant: string;
  routeVersionId: string;
  /** Local service date in `serviceTimezone`, `YYYY-MM-DD`. */
  serviceDate: string;
  /** IANA time zone, e.g. `America/New_York`. */
  serviceTimezone: string;
  capturedAtMs: number;
}

export interface EndRunRequest {
  schemaVersion: 1;
  requestId: string;
  type: "endRun";
  driverOperatingGrant: string;
  runId: string;
  capturedAtMs: number;
  /** Highest `runSequence` the Pi recorded for this run; `null` if none. */
  lastRunSequence: number | null;
}

export type TripEventRequest = StartRunRequest | EndRunRequest;

/** Display context captured when the school accepts this start. */
export interface StartedTripIdentity {
  routeVersionId: string;
  routeLabel: string;
  direction: "to_school" | "from_school" | null;
  busLabel: string | null;
  serviceDate: string;
  serviceTimezone: string;
  startedAtMs: number;
}

/**
 * HTTP 200 for a start or end the server accepted, now or on an earlier
 * attempt with the same `requestId` (the stored result is returned as is).
 */
export interface TripEventAccepted {
  schemaVersion: 1;
  requestId: string;
  status: "accepted";
  runId: string;
  state: RunState;
  /** Server time the run started. */
  startedAtMs: number;
  /** Server time the run ended; `null` while active. */
  endedAtMs: number | null;
  serverNowMs: number;
  /** Optional on older servers. Only an active, currently authorized start includes this. */
  preparedRoster?: RosterResponse;
  /** Only on starts recorded with display context. Exact retries preserve it. */
  tripIdentity?: StartedTripIdentity;
}

/**
 * Request-level failure codes for trip events, sent in the shared
 * `RequestError` body (docs/08 §5) with this HTTP status:
 *
 * - 400 `INVALID_REQUEST`, `MALFORMED_JSON`, `UNSUPPORTED_SCHEMA_VERSION`,
 *   `CLOCK_OUT_OF_RANGE` (capture time implausible for the server clock or
 *   the run), `SERVICE_DATE_OUT_OF_RANGE` (not today in `serviceTimezone`)
 * - 401 `UNAUTHENTICATED` (device credential)
 * - 403 `GRANT_NOT_AUTHORIZED` (unknown, expired, revoked, another device's,
 *   or route outside the grant), `RUN_NOT_AUTHORIZED` (unknown or another
 *   device's run; deliberately indistinguishable)
 * - 409 `REQUEST_ID_CONFLICT` (same `requestId`, different content),
 *   `ACTIVE_RUN_CONFLICT` (device or route already has an active run),
 *   `RUN_NOT_ACTIVE` (end of a run already ended by another request, or
 *   cancelled by staff: then the error adds `runState: "cancelled"` and
 *   `cancelledAtMs`)
 * - 413 `BODY_TOO_LARGE`
 */
export type TripEventErrorCode =
  | "INVALID_REQUEST"
  | "MALFORMED_JSON"
  | "UNSUPPORTED_SCHEMA_VERSION"
  | "UNAUTHENTICATED"
  | "GRANT_NOT_AUTHORIZED"
  | "RUN_NOT_AUTHORIZED"
  | "SERVICE_DATE_OUT_OF_RANGE"
  | "CLOCK_OUT_OF_RANGE"
  | "REQUEST_ID_CONFLICT"
  | "ACTIVE_RUN_CONFLICT"
  | "RUN_NOT_ACTIVE"
  | "BODY_TOO_LARGE";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GRANT = /^[A-Za-z0-9._~+/=-]{32,512}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 128;
const isSafeNonNegativeInt = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0;

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0 || tz.length > 64) return false;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
}

export function isCalendarDate(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = DATE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** The `YYYY-MM-DD` local date of `atMs` in `timeZone`. */
export function localDate(atMs: number, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(atMs));
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * The UTC instant `date` (`YYYY-MM-DD`) ends in `timeZone`: the first
 * instant whose local date is later. Found by bisection on the local date,
 * so it is right on 23- and 25-hour days and where local midnight is
 * skipped (a change at 00:00) or repeated.
 */
export function endOfLocalDayMs(date: string, timeZone: string): number {
  const m = DATE.exec(date);
  if (!m) throw new Error(`Not a YYYY-MM-DD date: ${date}`);
  const nextMidnightAsUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const after = (atMs: number) => format.format(new Date(atMs)) > date;
  // Every zone `isValidTimeZone` accepts, IANA names and numeric offsets
  // alike, is less than 24 h from UTC (Intl rejects ±24:00). So local time
  // here is still `date` or earlier...
  let lo = nextMidnightAsUtc - 25 * HOUR_MS;
  // ...and here is already a later date.
  let hi = nextMidnightAsUtc + 25 * HOUR_MS;
  if (after(lo) || !after(hi)) throw new Error(`No end of ${date} found in ${timeZone}`);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (after(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

export type TripEventValidation =
  | { ok: true; request: TripEventRequest }
  | { ok: false; code: "INVALID_REQUEST" | "UNSUPPORTED_SCHEMA_VERSION"; message: string };

const invalid = (message: string): TripEventValidation => ({ ok: false, code: "INVALID_REQUEST", message });

/** Validates a trip-event body against the v1 contract. Pure; no clock. */
export function validateTripEventRequest(input: unknown): TripEventValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return invalid("Body must be an object.");
  }
  const r = input as Record<string, unknown>;
  if (r.schemaVersion !== 1) {
    return { ok: false, code: "UNSUPPORTED_SCHEMA_VERSION", message: "Unsupported protocol version." };
  }
  if (typeof r.requestId !== "string" || !UUID.test(r.requestId)) return invalid("requestId must be a UUID.");
  if (typeof r.driverOperatingGrant !== "string" || !GRANT.test(r.driverOperatingGrant)) {
    return invalid("driverOperatingGrant is required.");
  }
  if (!isSafeNonNegativeInt(r.capturedAtMs)) return invalid("capturedAtMs must be epoch milliseconds.");

  if (r.type === "startRun") {
    if (!isId(r.routeVersionId)) return invalid("routeVersionId is required.");
    if (!isCalendarDate(r.serviceDate)) return invalid("serviceDate must be YYYY-MM-DD.");
    if (!isValidTimeZone(r.serviceTimezone)) return invalid("serviceTimezone must be an IANA time zone.");
    return {
      ok: true,
      request: {
        schemaVersion: 1,
        requestId: r.requestId,
        type: "startRun",
        driverOperatingGrant: r.driverOperatingGrant,
        routeVersionId: r.routeVersionId,
        serviceDate: r.serviceDate,
        serviceTimezone: r.serviceTimezone,
        capturedAtMs: r.capturedAtMs,
      },
    };
  }
  if (r.type === "endRun") {
    if (!isId(r.runId)) return invalid("runId is required.");
    if (r.lastRunSequence !== null && !isSafeNonNegativeInt(r.lastRunSequence)) {
      return invalid("lastRunSequence must be a non-negative safe integer or null.");
    }
    return {
      ok: true,
      request: {
        schemaVersion: 1,
        requestId: r.requestId,
        type: "endRun",
        driverOperatingGrant: r.driverOperatingGrant,
        runId: r.runId,
        capturedAtMs: r.capturedAtMs,
        lastRunSequence: r.lastRunSequence,
      },
    };
  }
  return invalid("type must be startRun or endRun.");
}
