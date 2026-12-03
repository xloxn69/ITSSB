import {
  type EndRunRequest,
  localDate,
  MAX_FUTURE_SKEW_MS,
  SCHEMA_VERSION,
  type StartRunRequest,
  type TripEventAccepted,
  type TripEventErrorCode,
  validateTripEventRequest,
} from "@itssb/contracts";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { END_AFTER_GRANT_EXPIRY_MS, grantForDevice, MAX_START_AGE_MS } from "./driverGrants";
import { rosterForRun } from "./deviceRoster";
import { stillAuthorized } from "./lib/deviceAuth";
import { captureRunRoster } from "./lib/attendance";
import { isApprovedForNewRuns } from "./lib/routeVersions";
import { reconcileDueRouteRevision } from "./routeMigrations";
import { stopJobsForRun } from "./notificationJobs";
import { linkReplacement } from "./runOps";
import { cancelledAt } from "./telemetry";

async function rememberBusName(ctx: MutationCtx, label: string): Promise<void> {
  const known = await ctx.db.query("tripBusNames").withIndex("by_label", q => q.eq("label", label)).first();
  if (!known) await ctx.db.insert("tripBusNames", { label });
}

/** Populate the staff search catalog for starts already saved before the catalog existed. */
export const backfillTripBusNames = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("runs")
      .withIndex("by_accepted_bus_receipt", q => q.gt("tripIdentity.busLabel", null))
      .paginate({ cursor: cursor ?? null, numItems: 100 });
    const labels = new Set(page.page.flatMap(run => run.tripIdentity?.busLabel ? [run.tripIdentity.busLabel] : []));
    for (const label of labels) await rememberBusName(ctx, label);
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.tripEvents.backfillTripBusNames, { cursor: page.continueCursor });
    }
  },
});

/**
 * Online run start and end (docs/07 §8, docs/08 §6), committed in one
 * transaction per request. The HTTP action authenticates the device and
 * parses the body; this mutation rechecks the device, the driver grant, the
 * run scope, and the single-active-run rule against current state.
 */

export type TripEventOutcome =
  | { ok: true; body: TripEventAccepted }
  | {
      ok: false;
      status: 400 | 403 | 409;
      code: TripEventErrorCode;
      message: string;
      /** Only with RUN_NOT_ACTIVE for a run staff cancelled (docs/08 §6). */
      cancelled?: { runState: "cancelled"; cancelledAtMs: number | null };
    };

const fail = (
  status: 400 | 403 | 409,
  code: TripEventErrorCode,
  message: string,
): TripEventOutcome => ({ ok: false, status, code, message });

const GRANT_DENIED = fail(403, "GRANT_NOT_AUTHORIZED", "The driver operating grant does not allow this.");
// Unknown runs and other devices' runs get the same answer (docs/08 §5).
const RUN_DENIED = fail(403, "RUN_NOT_AUTHORIZED", "This device is not authorized for that run.");

/**
 * The accepted response for a start or end, rebuilt from the stored receipt
 * fields, so a retry gets what the first attempt got: a start always answers
 * `active` with `endedAtMs: null`, even if the run has ended since. Only
 * `serverNowMs` is current; it is the server clock, not part of the receipt.
 */
function accepted(
  run: Doc<"runs">,
  operation: "startRun" | "endRun",
  requestId: string,
  nowMs: number,
): TripEventOutcome {
  return {
    ok: true,
    body: {
      schemaVersion: SCHEMA_VERSION,
      requestId,
      status: "accepted",
      runId: run._id,
      state: operation === "startRun" ? "active" : "completed",
      startedAtMs: run.startedAtMs ?? run._creationTime,
      endedAtMs: operation === "startRun" ? null : (run.endedAtMs ?? null),
      serverNowMs: nowMs,
      ...(operation === "startRun" && run.tripIdentity ? { tripIdentity: run.tripIdentity } : {}),
    },
  };
}

/**
 * Every run on this device whose start or end used `requestId`. One
 * requestId names one command: reusing it for another operation or another
 * run is a conflict.
 */
async function receiptsFor(ctx: MutationCtx, device: Doc<"devices">, requestId: string) {
  const [start, end] = await Promise.all([
    ctx.db
      .query("runs")
      .withIndex("by_device_start_request", (q) =>
        q.eq("deviceId", device._id).eq("startRequestId", requestId),
      )
      .unique(),
    ctx.db
      .query("runs")
      .withIndex("by_device_end_request", (q) => q.eq("deviceId", device._id).eq("endRequestId", requestId))
      .unique(),
  ]);
  return { start, end };
}

const REQUEST_CONFLICT = fail(409, "REQUEST_ID_CONFLICT", "This requestId was already used for a different command.");

export const apply = internalMutation({
  args: {
    deviceId: v.id("devices"),
    /** Hash of the credential the request authenticated with; see stillAuthorized. */
    credentialHash: v.optional(v.string()),
    grantHash: v.string(),
    // Parsed JSON from the HTTP body; validated below with the shared contract.
    request: v.any(),
    nowMs: v.number(),
  },
  handler: async (ctx, { deviceId, credentialHash, grantHash, request, nowMs }): Promise<TripEventOutcome> => {
    const device = await ctx.db.get(deviceId);
    if (!device || !stillAuthorized(device, credentialHash)) {
      throw new ConvexError({ code: "DEVICE_NOT_AUTHORIZED" });
    }
    const checked = validateTripEventRequest(request);
    if (!checked.ok) return fail(400, checked.code, checked.message);
    const r = checked.request;
    return r.type === "startRun"
      ? await startRun(ctx, device, grantHash, r, nowMs)
      : await endRun(ctx, device, grantHash, r, nowMs);
  },
});

async function startRun(
  ctx: MutationCtx,
  device: Doc<"devices">,
  grantHash: string,
  r: StartRunRequest,
  nowMs: number,
): Promise<TripEventOutcome> {
  const grant = await grantForDevice(ctx, grantHash, device);
  if (!grant) return GRANT_DENIED;

  // Idempotency is per device: another device reusing this requestId never
  // sees this device's run.
  const prior = await receiptsFor(ctx, device, r.requestId);
  if (prior.end) return REQUEST_CONFLICT;
  if (prior.start) {
    const same =
      prior.start.routeVersionId === r.routeVersionId &&
      prior.start.serviceDate === r.serviceDate &&
      prior.start.serviceTimezone === r.serviceTimezone &&
      prior.start.startCapturedAtMs === r.capturedAtMs &&
      prior.start.startGrantId === grant._id;
    if (!same) return REQUEST_CONFLICT;
    // An exact retry, with the same grant, returns the stored result even if
    // that grant expired since.
    const result = accepted(prior.start, "startRun", r.requestId, nowMs);
    // Receipt replay does not grant a fresh read after expiry or completion.
    if (result.ok && grant.expiresAtMs > nowMs && prior.start.state === "active") {
      result.body.preparedRoster = await rosterForRun(ctx, device, prior.start, nowMs);
    }
    return result;
  }

  if (grant.expiresAtMs <= nowMs) return GRANT_DENIED;
  const routeVersionId = ctx.db.normalizeId("routeVersions", r.routeVersionId);
  if (!routeVersionId || !grant.routeVersionIds.includes(routeVersionId)) return GRANT_DENIED;
  const version = await ctx.db.get(routeVersionId);
  if (!version) return GRANT_DENIED;
  // A version superseded by a later approval can't start a new run, even if
  // an older grant still names it (docs/08 §11).
  if (!(await isApprovedForNewRuns(ctx, routeVersionId))) return GRANT_DENIED;

  if (r.capturedAtMs > nowMs + MAX_FUTURE_SKEW_MS || r.capturedAtMs < nowMs - MAX_START_AGE_MS) {
    return fail(400, "CLOCK_OUT_OF_RANGE", "capturedAtMs is too far from the server clock.");
  }
  const today = localDate(nowMs, r.serviceTimezone);
  if (r.serviceDate !== today && r.serviceDate !== localDate(r.capturedAtMs, r.serviceTimezone)) {
    return fail(400, "SERVICE_DATE_OUT_OF_RANGE", "serviceDate is not today in serviceTimezone.");
  }

  // A due revision and a new trip must agree on which version owns the roster.
  const reconciled = await reconcileDueRouteRevision(ctx, version);
  if (reconciled && !(await isApprovedForNewRuns(ctx, routeVersionId))) return GRANT_DENIED;
  const replacement = reconciled?.replacement;
  if (replacement && (replacement.replacementDeviceId !== device._id || replacement.serviceDate !== r.serviceDate)) {
    return fail(409, "ACTIVE_RUN_CONFLICT", "The school has a replacement planned for this route. Contact the office before starting.");
  }

  const [deviceActive, routeActive] = await Promise.all([
    ctx.db
      .query("runs")
      .withIndex("by_device_state", (q) => q.eq("deviceId", device._id).eq("state", "active"))
      .first(),
    ctx.db
      .query("runs")
      .withIndex("by_route_version_state", (q) =>
        q.eq("routeVersionId", routeVersionId).eq("state", "active"),
      )
      .first(),
  ]);
  if (deviceActive || routeActive) {
    return fail(409, "ACTIVE_RUN_CONFLICT", "This bus or route already has an active run.");
  }

  const route = version.routeId ? await ctx.db.get(version.routeId) : null;
  const runId = await ctx.db.insert("runs", {
    deviceId: device._id,
    routeVersionId,
    state: "active",
    startRequestId: r.requestId,
    startedAtMs: nowMs,
    driverUserId: grant.driverUserId,
    startGrantId: grant._id,
    serviceDate: r.serviceDate,
    serviceTimezone: r.serviceTimezone,
    startCapturedAtMs: r.capturedAtMs,
    tripIdentity: {
      routeVersionId,
      routeLabel: version.label,
      direction: route?.direction ?? null,
      busLabel: device.busLabel ?? null,
      serviceDate: r.serviceDate,
      serviceTimezone: r.serviceTimezone,
      startedAtMs: nowMs,
    },
  });
  if (device.busLabel) await rememberBusName(ctx, device.busLabel);
  await captureRunRoster(ctx, runId, routeVersionId, nowMs);
  await ctx.db.insert("auditLog", {
    actor: { kind: "device", deviceId: device._id },
    action: "runs.start",
    resourceType: "runs",
    resourceId: runId,
    result: "allowed",
    atMs: nowMs,
  });
  const run = await ctx.db.get(runId);
  if (!run) throw new Error("run vanished inside its own transaction");
  // Staff sent this bus to replace a cancelled run on this route today.
  await linkReplacement(ctx, run, replacement);
  const result = accepted(run, "startRun", r.requestId, nowMs);
  if (result.ok) result.body.preparedRoster = await rosterForRun(ctx, device, run, nowMs);
  return result;
}

/**
 * The saved answer to an exact retry of an end this device already got
 * accepted with this grant, after the grant was withdrawn (or its driver or
 * delivery no longer qualifies). The trip has already ended; a bus whose
 * answer was lost must learn that to stop recording it. Anything else,
 * including a different end, stays refused: nothing new is authorized, and
 * only the device that sent this exact command can see its answer.
 */
async function acceptedEndRetry(
  ctx: MutationCtx,
  device: Doc<"devices">,
  grantHash: string,
  r: EndRunRequest,
  nowMs: number,
): Promise<TripEventOutcome | null> {
  const grant = await ctx.db.query("driverGrants").withIndex("by_token_hash", (q) => q.eq("tokenHash", grantHash)).unique();
  if (!grant || grant.deviceId !== device._id) return null;
  const { end: run } = await receiptsFor(ctx, device, r.requestId);
  if (!run || run.state !== "completed" || run._id !== r.runId) return null;
  const same = run.endCapturedAtMs === r.capturedAtMs && run.lastRunSequence === r.lastRunSequence && run.endGrantId === grant._id;
  return same ? accepted(run, "endRun", r.requestId, nowMs) : null;
}

async function endRun(
  ctx: MutationCtx,
  device: Doc<"devices">,
  grantHash: string,
  r: EndRunRequest,
  nowMs: number,
): Promise<TripEventOutcome> {
  // Check the grant before anything that depends on the run, so a device
  // credential alone cannot probe which runs exist.
  const grant = await grantForDevice(ctx, grantHash, device);
  if (!grant) return (await acceptedEndRetry(ctx, device, grantHash, r, nowMs)) ?? GRANT_DENIED;

  const runId = ctx.db.normalizeId("runs", r.runId);
  const run = runId ? await ctx.db.get(runId) : null;
  if (!run || run.deviceId !== device._id) return RUN_DENIED;

  const prior = await receiptsFor(ctx, device, r.requestId);
  if (prior.start || (prior.end && prior.end._id !== run._id)) return REQUEST_CONFLICT;
  if (prior.end) {
    const same =
      run.endCapturedAtMs === r.capturedAtMs &&
      run.lastRunSequence === r.lastRunSequence &&
      run.endGrantId === grant._id;
    if (!same) return REQUEST_CONFLICT;
    return accepted(run, "endRun", r.requestId, nowMs);
  }

  // An expired grant may still end the one run it started (narrow completion);
  // it never starts, reads, records or ends anything else.
  const expired = grant.expiresAtMs <= nowMs;
  if (expired && (run.startGrantId !== grant._id || nowMs > grant.expiresAtMs + END_AFTER_GRANT_EXPIRY_MS)) return GRANT_DENIED;
  const routeVersionId = ctx.db.normalizeId("routeVersions", run.routeVersionId);
  if (!routeVersionId || !grant.routeVersionIds.includes(routeVersionId)) return GRANT_DENIED;
  if (run.state === "cancelled") {
    // The driver ended a run staff had already cancelled: say so, so the Pi
    // shows it as cancelled by the school (docs/13 D14). Own run only (above).
    return {
      ok: false,
      status: 409,
      code: "RUN_NOT_ACTIVE",
      message: "The school cancelled this run.",
      cancelled: { runState: "cancelled", cancelledAtMs: cancelledAt(run) },
    };
  }
  if (run.state !== "active") return fail(409, "RUN_NOT_ACTIVE", "This run has already ended.");

  if (r.capturedAtMs > nowMs + MAX_FUTURE_SKEW_MS || r.capturedAtMs < (run.startCapturedAtMs ?? 0)) {
    return fail(400, "CLOCK_OUT_OF_RANGE", "capturedAtMs is outside this run.");
  }
  const highest = await ctx.db
    .query("telemetryEvents")
    .withIndex("by_run_sequence", (q) => q.eq("runId", run._id))
    .order("desc")
    .first();
  if (highest && (r.lastRunSequence === null || highest.runSequence > r.lastRunSequence)) {
    return fail(400, "INVALID_REQUEST", "lastRunSequence is below telemetry already accepted.");
  }

  await ctx.db.patch(run._id, {
    state: "completed",
    endedAtMs: nowMs,
    endRequestId: r.requestId,
    endCapturedAtMs: r.capturedAtMs,
    lastRunSequence: r.lastRunSequence,
    endedByDriverUserId: grant.driverUserId,
    endGrantId: grant._id,
    ...(expired ? { endGrantExpiredAtMs: grant.expiresAtMs } : {}),
  });
  // A completed run's alerts are obsolete; stop their delivery jobs now.
  await stopJobsForRun(ctx, run._id, nowMs);
  await ctx.db.insert("auditLog", {
    actor: { kind: "device", deviceId: device._id },
    // A distinct action, with the bus capture time, so staff history shows the
    // trip was completed under the narrow rule rather than a current shift.
    action: expired ? "runs.endAfterShiftExpiry" : "runs.end",
    resourceType: "runs",
    resourceId: run._id,
    result: "allowed",
    atMs: nowMs,
    ...(expired ? { capturedAtMs: r.capturedAtMs } : {}),
  });
  const ended = await ctx.db.get(run._id);
  if (!ended) throw new Error("run vanished inside its own transaction");
  return accepted(ended, "endRun", r.requestId, nowMs);
}
