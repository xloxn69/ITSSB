import { localDate, type TelemetryEvent } from "@itssb/contracts";
import { demoTelemetryEvent } from "@itssb/contracts/fixtures";
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { END_AFTER_GRANT_EXPIRY_MS } from "./driverGrants";
import type { Id } from "./_generated/dataModel";
import { sha256Hex } from "./lib/deviceAuth";
import schema from "./schema";

/**
 * One credentialed Pi starts, reports, and completes one authorized run
 * through the real HTTP routes (docs/15 §5), and every wrong scope is refused.
 * Times are relative to the real clock because the routes use `Date.now()`.
 */

const modules = import.meta.glob("./**/*.ts");
const SECRET_A = "a".repeat(64);
const SECRET_B = "b".repeat(64);
const GRANT_A = "g".repeat(64);
const GRANT_B = "h".repeat(64);
const TZ = "America/New_York";
const GUARDIAN = "test|guardian";
const STRANGER = "test|stranger";
const HOUR = 60 * 60 * 1000;

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const driver = await ctx.db.insert("users", { tokenIdentifier: "test|driver", role: "driver", displayName: "Dana" });
    const family = await ctx.db.insert("users", { tokenIdentifier: "test|family-driver", role: "family", displayName: "X" });
    const guardian = await ctx.db.insert("users", { tokenIdentifier: GUARDIAN, role: "family", displayName: "Pat" });
    await ctx.db.insert("users", { tokenIdentifier: STRANGER, role: "family", displayName: "Lee" });
    const routeA = await ctx.db.insert("routeVersions", { label: "Route 17 Morning", path: [] });
    const routeB = await ctx.db.insert("routeVersions", { label: "Route 4 Morning", path: [] });
    const stopId = await ctx.db.insert("stops", { routeVersionId: routeA, label: "Oak & Pine", latitude: 34.1, longitude: -83.98 });
    const studentId = await ctx.db.insert("students", { displayName: "Sam Example" });
    const assignmentId = await ctx.db.insert("assignments", { studentId, routeVersionId: routeA, stopId, status: "approved" });
    await ctx.db.insert("guardianLinks", { guardianUserId: guardian, studentId, status: "approved" });
    const deviceA = await ctx.db.insert("devices", { label: "Pi A", credentialHash: await sha256Hex(SECRET_A), revoked: false });
    const deviceB = await ctx.db.insert("devices", { label: "Pi B", credentialHash: await sha256Hex(SECRET_B), revoked: false });
    const grant = (tokenHash: string, deviceId: Id<"devices">, routeVersionIds: Id<"routeVersions">[], driverUserId = driver) =>
      ctx.db.insert("driverGrants", {
        tokenHash,
        deviceId,
        driverUserId,
        routeVersionIds,
        issuedAtMs: Date.now(),
        expiresAtMs: Date.now() + 8 * HOUR,
        revoked: false,
      });
    const grantA = await grant(await sha256Hex(GRANT_A), deviceA, [routeA]);
    await grant(await sha256Hex(GRANT_B), deviceB, [routeB]);
    return { driver, family, routeA, routeB, assignmentId, deviceA, deviceB, grantA };
  });
  return { t, ...ids };
}

type T = Awaited<ReturnType<typeof setup>>["t"];

async function post(t: T, path: string, secret: string | null, body: unknown) {
  const res = await t.fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> & { error?: { code: string } } };
}

const startBody = (routeVersionId: string, overrides: Record<string, unknown> = {}) => {
  const capturedAtMs = Date.now() - 1000;
  return {
    schemaVersion: 1,
    requestId: "64869872-aaf9-4e4f-99df-621722bbac06",
    type: "startRun",
    driverOperatingGrant: GRANT_A,
    routeVersionId,
    serviceDate: localDate(capturedAtMs, TZ),
    serviceTimezone: TZ,
    capturedAtMs,
    ...overrides,
  };
};

const endBody = (runId: string, overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  requestId: "9b1f3c2e-5d4a-4e6b-8c7d-0a1b2c3d4e5f",
  type: "endRun",
  driverOperatingGrant: GRANT_A,
  runId,
  capturedAtMs: Date.now() - 500,
  lastRunSequence: 920,
  ...overrides,
});

let eventCounter = 0;
const telemetry = (runId: string, overrides: Partial<TelemetryEvent> = {}): TelemetryEvent => {
  eventCounter += 1;
  return {
    ...demoTelemetryEvent,
    eventId: `5fe2a60d-7c11-45b9-995d-${String(eventCounter).padStart(12, "0")}`,
    runId,
    capturedAtMs: Date.now() - 2000,
    ...overrides,
  };
};

const sendTelemetry = (t: T, secret: string, events: TelemetryEvent[]) =>
  post(t, "/device/v1/telemetry", secret, { schemaVersion: 1, events });

const runCount = (t: T) => t.run(async (ctx) => (await ctx.db.query("runs").collect()).length);

describe("startRun", () => {
  it("retains the accepted bus name when staff reassign the device and the bus retries", async () => {
    const { t, routeA, deviceA } = await setup();
    const routeId = await t.run(async ctx => {
      await ctx.db.insert("users", { tokenIdentifier: "test|history-office", role: "staff", displayName: "Riley Office" });
      await ctx.db.patch(deviceA, { busLabel: "Bus 12" });
      const id = await ctx.db.insert("routes", {
        label: "Route 17 Morning", direction: "to_school", createdAtMs: 1, currentVersionId: routeA,
      });
      await ctx.db.patch(routeA, { routeId: id });
      return id;
    });
    const office = t.withIdentity({ tokenIdentifier: "test|history-office" });
    const request = startBody(routeA);
    const result = await post(t, "/device/v1/trip-events", SECRET_A, request);
    expect(result.status).toBe(200);
    expect(await office.mutation(api.fleet.setBusLabel, { deviceId: deviceA, busLabel: "Bus 99" })).toMatchObject({ status: "ok" });
    const replay = await post(t, "/device/v1/trip-events", SECRET_A, request);
    expect(replay.body.runId).toEqual(result.body.runId);
    await t.run(ctx => ctx.db.patch(routeId, { label: "Current Route 17" }));
    const detail = await office.query(api.checkIns.runAttendance, { runId: String(result.body.runId) });
    expect(detail).toMatchObject({
      status: "ready",
      routeLabel: "Route 17 Morning",
      startedAtMs: result.body.startedAtMs,
      startCapturedAtMs: request.capturedAtMs,
      history: [{ kind: "started", busLabel: "Bus 12", atMs: request.capturedAtMs }],
    });
    expect(result.body.startedAtMs).not.toBe(request.capturedAtMs);
    const names = await office.query(api.checkIns.tripBusChoices, { text: "12" });
    expect(names).toMatchObject({ status: "ready", names: [{ label: "Bus 12" }], nextCursor: null });
    const page = await office.query(api.checkIns.tripPage, { busLabelAtAcceptance: "Bus 12", routeVersionId: routeA,
      fromServiceDate: request.serviceDate, order: "service" });
    expect(page).toMatchObject({ status: "ready", runs: [
      { runId: result.body.runId, busLabelAtAcceptance: "Bus 12", busLabel: "Bus 99" },
    ] });
    expect(await office.query(api.checkIns.tripPage, { busLabelAtAcceptance: "Bus 99" }))
      .toMatchObject({ status: "ready", runs: [] });
  });
  it("finds names from starts saved before the historical bus catalog, across pages and retries", async () => {
    vi.useFakeTimers();
    try {
      const { t, routeA, deviceA } = await setup();
      const ids = await t.run(async ctx => {
        await ctx.db.insert("users", { tokenIdentifier: "test|history-office", role: "staff", displayName: "Riley Office" });
        await ctx.db.patch(deviceA, { busLabel: "Bus 99" });
        return Promise.all(Array.from({ length: 102 }, (_, i) => ctx.db.insert("runs", {
          deviceId: deviceA, routeVersionId: routeA, state: "completed", startRequestId: `prior-start-${i}`,
          tripIdentity: { routeVersionId: routeA, routeLabel: "Fictional Route", direction: null,
            busLabel: i < 101 ? "Bus 12" : "Bus 34", serviceDate: "2026-12-01", serviceTimezone: "America/New_York", startedAtMs: 1 },
        })));
      });
      const office = t.withIdentity({ tokenIdentifier: "test|history-office" });
      expect(await office.query(api.checkIns.tripPage, { busLabelAtAcceptance: "Bus 34" }))
        .toMatchObject({ status: "ready", runs: [{ runId: ids[101], busLabel: "Bus 99", busLabelAtAcceptance: "Bus 34" }] });
      expect(await office.query(api.checkIns.tripBusChoices, {})).toMatchObject({ status: "ready", names: [] });
      for (const _ of [1, 2]) {
        await t.mutation(internal.tripEvents.backfillTripBusNames, {});
        await t.finishAllScheduledFunctions(vi.runAllTimers);
      }
      expect(await office.query(api.checkIns.tripBusChoices, {}))
        .toMatchObject({ status: "ready", names: [{ label: "Bus 12" }, { label: "Bus 34" }], nextCursor: null });
    } finally {
      vi.useRealTimers();
    }
  });
  it("starts one active run and returns the server-issued runId", async () => {
    const { t, routeA } = await setup();
    const r = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "accepted", state: "active", endedAtMs: null });
    expect(typeof r.body.runId).toBe("string");
  });

  it("a retried start returns the same run and start time, and creates nothing new", async () => {
    const { t, routeA } = await setup();
    const body = startBody(routeA);
    const first = await post(t, "/device/v1/trip-events", SECRET_A, body);
    const retry = await post(t, "/device/v1/trip-events", SECRET_A, body);
    expect(retry.status).toBe(200);
    expect(retry.body.runId).toBe(first.body.runId);
    expect(retry.body.startedAtMs).toBe(first.body.startedAtMs);
    expect(await runCount(t)).toBe(1);
  });

  it("preserves the accepted trip identity on exact recovery after a rename and grant expiry", async () => {
    const { t, deviceA, grantA, routeA } = await setup();
    await t.run(async (ctx) => {
      const route = await ctx.db.insert("routes", {
        label: "Route 17", direction: "from_school", currentVersionId: routeA, createdAtMs: Date.now(),
      });
      await ctx.db.patch(routeA, { routeId: route, label: "Route 17 Afternoon" });
      await ctx.db.patch(deviceA, { busLabel: "Bus 12" });
    });
    const body = startBody(routeA);
    const first = await post(t, "/device/v1/trip-events", SECRET_A, body);
    expect(first.status).toBe(200);
    expect(first.body.tripIdentity).toEqual({
      routeVersionId: routeA, routeLabel: "Route 17 Afternoon", direction: "from_school", busLabel: "Bus 12",
      serviceDate: body.serviceDate, serviceTimezone: TZ, startedAtMs: first.body.startedAtMs,
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(deviceA, { busLabel: "Replacement bus" });
      await ctx.db.patch(grantA, { expiresAtMs: Date.now() - 1 });
    });
    const retry = await post(t, "/device/v1/trip-events", SECRET_A, body);
    expect(retry.status).toBe(200);
    expect(retry.body.tripIdentity).toEqual(first.body.tripIdentity);
    expect(retry.body).not.toHaveProperty("preparedRoster");
    const refused = await post(t, "/device/v1/trip-events", SECRET_B, body);
    expect(refused.status).toBe(403);
    expect(refused.body).not.toHaveProperty("tripIdentity");
    expect(await runCount(t)).toBe(1);
  });

  it("the same requestId with different content is a conflict, not the old run", async () => {
    const { t, routeA } = await setup();
    const body = startBody(routeA);
    await post(t, "/device/v1/trip-events", SECRET_A, body);
    const r = await post(t, "/device/v1/trip-events", SECRET_A, { ...body, capturedAtMs: body.capturedAtMs + 1 });
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe("REQUEST_ID_CONFLICT");
    expect(r.body).not.toHaveProperty("runId");
  });

  it("another device reusing a requestId never receives the first device's run", async () => {
    const { t, routeA, routeB } = await setup();
    const a = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA));
    const b = await post(t, "/device/v1/trip-events", SECRET_B, startBody(routeB, { driverOperatingGrant: GRANT_B }));
    expect(b.status).toBe(200);
    expect(b.body.runId).not.toBe(a.body.runId);
  });

  it("a device credential without a valid grant cannot start a run", async () => {
    const { t, routeA } = await setup();
    const missing = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA, { driverOperatingGrant: undefined }));
    expect(missing.status).toBe(400);
    const forged = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA, { driverOperatingGrant: "f".repeat(64) }));
    expect(forged.status).toBe(403);
    expect(forged.body.error?.code).toBe("GRANT_NOT_AUTHORIZED");
    expect(await runCount(t)).toBe(0);
  });

  it("wrong device: another Pi cannot use this Pi's grant", async () => {
    const { t, routeA } = await setup();
    const r = await post(t, "/device/v1/trip-events", SECRET_B, startBody(routeA));
    expect(r.status).toBe(403);
    expect(r.body.error?.code).toBe("GRANT_NOT_AUTHORIZED");
    expect(await runCount(t)).toBe(0);
  });

  it("refuses a route version outside the grant", async () => {
    const { t, routeB } = await setup();
    const r = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeB));
    expect(r.status).toBe(403);
    expect(r.body.error?.code).toBe("GRANT_NOT_AUTHORIZED");
  });

  it("refuses an expired or revoked grant", async () => {
    const { t, routeA, grantA } = await setup();
    await t.run((ctx) => ctx.db.patch(grantA, { expiresAtMs: Date.now() - 1 }));
    expect((await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA))).status).toBe(403);
    await t.run((ctx) => ctx.db.patch(grantA, { expiresAtMs: Date.now() + HOUR, revoked: true }));
    expect((await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA))).status).toBe(403);
    expect(await runCount(t)).toBe(0);
  });

  it("refuses a grant whose holder is no longer a driver", async () => {
    const { t, routeA, driver } = await setup();
    await t.run((ctx) => ctx.db.patch(driver, { role: "family" }));
    expect((await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA))).status).toBe(403);
  });

  it("allows only one active run per device", async () => {
    const { t, routeA } = await setup();
    await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA));
    const r = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA, { requestId: "11111111-2222-4333-8444-555555555555" }));
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe("ACTIVE_RUN_CONFLICT");
    expect(await runCount(t)).toBe(1);
  });

  it("refuses a service date that is not today in the service time zone", async () => {
    const { t, routeA } = await setup();
    const r = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA, { serviceDate: "2020-01-01" }));
    expect(r.status).toBe(400);
    expect(r.body.error?.code).toBe("SERVICE_DATE_OUT_OF_RANGE");
  });

  it("refuses a capture time far from the server clock", async () => {
    const { t, routeA } = await setup();
    const r = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA, { capturedAtMs: Date.now() + HOUR }));
    expect(r.body.error?.code).toBe("CLOCK_OUT_OF_RANGE");
  });

  it("refuses a missing, unknown, or revoked device credential", async () => {
    const { t, routeA, deviceA } = await setup();
    expect((await post(t, "/device/v1/trip-events", null, startBody(routeA))).status).toBe(401);
    expect((await post(t, "/device/v1/trip-events", "c".repeat(64), startBody(routeA))).status).toBe(401);
    await t.run((ctx) => ctx.db.patch(deviceA, { revoked: true }));
    expect((await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA))).status).toBe(401);
    expect(await runCount(t)).toBe(0);
  });

  it("refuses a revoked device inside the committing mutation", async () => {
    const { t, routeA, deviceA } = await setup();
    await t.run((ctx) => ctx.db.patch(deviceA, { revoked: true }));
    await expect(
      t.mutation(internal.tripEvents.apply, {
        deviceId: deviceA,
        grantHash: await sha256Hex(GRANT_A),
        request: startBody(routeA),
        nowMs: Date.now(),
      }),
    ).rejects.toThrow(/DEVICE_NOT_AUTHORIZED/);
  });

  it("rejects malformed JSON and unknown event types", async () => {
    const { t, routeA } = await setup();
    expect((await post(t, "/device/v1/trip-events", SECRET_A, "{")).body.error?.code).toBe("MALFORMED_JSON");
    expect((await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA, { type: "patchRow" }))).status).toBe(400);
  });
});

async function started() {
  const s = await setup();
  const r = await post(s.t, "/device/v1/trip-events", SECRET_A, startBody(s.routeA));
  return { ...s, runId: r.body.runId as string };
}

describe("endRun", () => {
  it("completes the run once; a retry returns the same result", async () => {
    const { t, runId } = await started();
    const body = endBody(runId);
    const first = await post(t, "/device/v1/trip-events", SECRET_A, body);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: "accepted", runId, state: "completed" });
    expect(typeof first.body.endedAtMs).toBe("number");
    const retry = await post(t, "/device/v1/trip-events", SECRET_A, body);
    expect(retry.body.endedAtMs).toBe(first.body.endedAtMs);
  });

  it("a second, different end of a completed run is a conflict", async () => {
    const { t, runId } = await started();
    await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId));
    const r = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId, { requestId: "22222222-3333-4444-8555-666666666666" }));
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe("RUN_NOT_ACTIVE");
  });

  it("wrong run: another device cannot end it, and cannot tell it exists", async () => {
    const { t, runId } = await started();
    const other = await post(t, "/device/v1/trip-events", SECRET_B, endBody(runId, { driverOperatingGrant: GRANT_B }));
    const unknown = await post(t, "/device/v1/trip-events", SECRET_B, endBody("not_a_run", { driverOperatingGrant: GRANT_B }));
    expect(other.status).toBe(403);
    expect(other.body).toEqual(unknown.body);
    const state = await t.run(async (ctx) => (await ctx.db.query("runs").first())?.state);
    expect(state).toBe("active");
  });

  it("needs a grant: the device credential alone cannot end a run", async () => {
    const { t, runId } = await started();
    const r = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId, { driverOperatingGrant: "f".repeat(64) }));
    expect(r.status).toBe(403);
    expect(r.body.error?.code).toBe("GRANT_NOT_AUTHORIZED");
  });

  it("refuses a final sequence below telemetry already accepted", async () => {
    const { t, runId } = await started();
    await sendTelemetry(t, SECRET_A, [telemetry(runId, { runSequence: 50 })]);
    const r = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId, { lastRunSequence: 49 }));
    expect(r.status).toBe(400);
  });
});

describe("narrow completion after the driver shift expires (docs/08 §6)", () => {
  const MIN = 60 * 1000;
  async function startedThenExpired() {
    const s = await setup();
    // Started 30 minutes ago with a current shift that expired 5 minutes ago.
    const runId = (await post(s.t, "/device/v1/trip-events", SECRET_A, startBody(s.routeA, { capturedAtMs: Date.now() - 30 * MIN }))).body.runId as string;
    const expiresAtMs = Date.now() - 5 * MIN;
    await s.t.run((ctx) => ctx.db.patch(s.grantA, { expiresAtMs }));
    return { ...s, runId, expiresAtMs };
  }
  const runOf = (t: T, runId: string) => t.run((ctx) => ctx.db.get(runId as Id<"runs">));

  it("the expired grant can still end the run it started, once, and the record says so", async () => {
    const { t, runId, grantA, expiresAtMs } = await startedThenExpired();
    // Saved on the bus before expiry, received after it: both times are kept.
    const capturedAtMs = expiresAtMs - 10 * MIN;
    const end = endBody(runId, { capturedAtMs, lastRunSequence: null });
    const first = await post(t, "/device/v1/trip-events", SECRET_A, end);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: "accepted", state: "completed", runId });
    const run = await runOf(t, runId);
    expect(run).toMatchObject({ state: "completed", endGrantId: grantA, endGrantExpiredAtMs: expiresAtMs, endCapturedAtMs: capturedAtMs });
    expect(run!.endedAtMs!).toBeGreaterThan(expiresAtMs);
    const audit = await t.run((ctx) => ctx.db.query("auditLog").withIndex("by_resource", (q) => q.eq("resourceType", "runs").eq("resourceId", runId)).collect());
    expect(audit.map((a) => a.action)).toEqual(["runs.start", "runs.endAfterShiftExpiry"]);
    expect(audit[1]).toMatchObject({ capturedAtMs, actor: { kind: "device" } });
    // An exact retry is the same answer, not a second completion.
    const retry = await post(t, "/device/v1/trip-events", SECRET_A, end);
    expect(retry.body).toMatchObject({ status: "accepted", runId, endedAtMs: first.body.endedAtMs });
  });

  it("an expired grant still cannot start a run, read or change a roster, or end a run it did not start", async () => {
    const { t, runId, routeA, routeB, deviceA, driver, assignmentId } = await startedThenExpired();
    // Every other device action keeps refusing the expired grant.
    expect((await post(t, "/device/v1/roster", SECRET_A, { schemaVersion: 1, driverOperatingGrant: GRANT_A, runId })).status).toBe(403);
    const action = await post(t, "/device/v1/roster-actions", SECRET_A, { schemaVersion: 1, requestId: "c1d2e3f4-0000-4000-8000-000000000001",
      driverOperatingGrant: GRANT_A, capturedAtMs: Date.now() - 1000, type: "recordAttendance", runId, assignmentId, status: "boarded" });
    expect(action.body).toMatchObject({ status: "rejected", code: "grant_not_authorized" });
    expect((await post(t, "/device/v1/route-roster", SECRET_A, { schemaVersion: 1, driverOperatingGrant: GRANT_A, routeVersionId: routeA })).status).toBe(403);
    // Another current grant on the same bus started a different run: the expired grant cannot end it.
    const grantC = "c".repeat(64);
    await t.run(async (ctx) => {
      await ctx.db.patch(runId as Id<"runs">, { state: "cancelled", endedAtMs: Date.now(), cancelledAtMs: Date.now() });
      await ctx.db.insert("driverGrants", { tokenHash: await sha256Hex(grantC), deviceId: deviceA, driverUserId: driver,
        routeVersionIds: [routeA, routeB], issuedAtMs: Date.now(), expiresAtMs: Date.now() + HOUR, revoked: false });
    });
    const other = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA, { requestId: "21111111-2222-4333-8444-555555555555", driverOperatingGrant: grantC }));
    expect(other.status).toBe(200);
    const notMine = await post(t, "/device/v1/trip-events", SECRET_A, endBody(other.body.runId as string, { requestId: "31111111-2222-4333-8444-555555555555" }));
    expect(notMine.status).toBe(403);
    expect(notMine.body.error?.code).toBe("GRANT_NOT_AUTHORIZED");
    expect((await runOf(t, other.body.runId as string))?.state).toBe("active");
    // Nor start anything new.
    expect((await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeB, { requestId: "41111111-2222-4333-8444-555555555555" }))).status).toBe(403);
  });

  it("an accepted end keeps its answer after the shift is withdrawn, so a bus that lost it can finish", async () => {
    const { t, runId, grantA } = await startedThenExpired();
    const end = endBody(runId, { capturedAtMs: Date.now() - MIN, lastRunSequence: null });
    const first = await post(t, "/device/v1/trip-events", SECRET_A, end);
    expect(first.body).toMatchObject({ status: "accepted", state: "completed", runId });
    await t.run((ctx) => ctx.db.patch(grantA, { revoked: true }));
    // The bus lost that answer and resends the exact end: the same answer.
    const retry = await post(t, "/device/v1/trip-events", SECRET_A, end);
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ status: "accepted", runId, endedAtMs: first.body.endedAtMs });
    // Anything else with the withdrawn grant is still refused.
    const other = await post(t, "/device/v1/trip-events", SECRET_A, { ...end, requestId: "61111111-2222-4333-8444-555555555555" });
    expect(other.status).toBe(403);
    expect(other.body.error?.code).toBe("GRANT_NOT_AUTHORIZED");
    const changed = await post(t, "/device/v1/trip-events", SECRET_A, { ...end, capturedAtMs: (end.capturedAtMs as number) - 1000 });
    expect(changed.status).toBe(403);
  });

  it("a withdrawn grant, or one past the completion window, cannot end even its own run", async () => {
    const { t, runId, grantA } = await startedThenExpired();
    await t.run((ctx) => ctx.db.patch(grantA, { revoked: true }));
    const withdrawn = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId));
    expect(withdrawn.status).toBe(403);
    await t.run((ctx) => ctx.db.patch(grantA, { revoked: false, expiresAtMs: Date.now() - END_AFTER_GRANT_EXPIRY_MS - MIN }));
    const late = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId, { requestId: "51111111-2222-4333-8444-555555555555" }));
    expect(late.status).toBe(403);
    expect(late.body.error?.code).toBe("GRANT_NOT_AUTHORIZED");
    expect((await runOf(t, runId))?.state).toBe("active");
  });

  it("a run the school cancelled says so to an expired grant instead of completing", async () => {
    const { t, runId } = await startedThenExpired();
    const cancelledAtMs = Date.now() - MIN;
    await t.run((ctx) => ctx.db.patch(runId as Id<"runs">, { state: "cancelled", endedAtMs: cancelledAtMs, cancelledAtMs }));
    const r = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId));
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe("RUN_NOT_ACTIVE");
    expect((await runOf(t, runId))?.state).toBe("cancelled");
  });

  it("staff keep seeing, and can revoke, an expired shift that can still end its trip", async () => {
    const { t, runId, grantA, expiresAtMs } = await startedThenExpired();
    await t.run((ctx) => ctx.db.insert("users", { tokenIdentifier: "test|office", role: "staff", displayName: "Riley Office" }));
    const office = t.withIdentity({ tokenIdentifier: "test|office" });
    const listed = await office.query(api.driverGrants.listForStaff, {});
    if (listed.status !== "ready") throw Error("Grant list failed");
    expect(listed.grants.find((g) => g.grantId === grantA)).toMatchObject({ expiresAtMs,
      finishingTrip: { runId, routeLabel: expect.any(String), endableUntilMs: expiresAtMs + END_AFTER_GRANT_EXPIRY_MS } });
    expect(await office.mutation(api.driverGrants.revokeForStaff, { grantId: grantA })).toMatchObject({ status: "ok" });
    // Revoked: the bus can no longer end the trip with it, and the list drops it.
    const end = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId));
    expect(end.status).toBe(403);
    expect(end.body.error?.code).toBe("GRANT_NOT_AUTHORIZED");
    expect((await runOf(t, runId))?.state).toBe("active");
    const after = await office.query(api.driverGrants.listForStaff, {});
    expect(after.status === "ready" && after.grants.some((g) => g.grantId === grantA)).toBe(false);
  });

  it("no number of other expired shifts hides one that can still end its trip", async () => {
    const { t, runId, grantA, deviceA, driver, routeA } = await startedThenExpired();
    // 500 other shifts expired earlier in the completion window, with no trip left to end.
    await t.run(async (ctx) => {
      for (let i = 0; i < 500; i++) {
        await ctx.db.insert("driverGrants", { tokenHash: `expired-${i}`, deviceId: deviceA, driverUserId: driver, routeVersionIds: [routeA],
          issuedAtMs: Date.now() - 8 * HOUR, expiresAtMs: Date.now() - 5 * HOUR + i, revoked: false });
      }
      await ctx.db.insert("users", { tokenIdentifier: "test|office", role: "staff", displayName: "Riley Office" });
    });
    const listed = await t.withIdentity({ tokenIdentifier: "test|office" }).query(api.driverGrants.listForStaff, {});
    if (listed.status !== "ready") throw Error("Grant list failed");
    expect(listed.grants.filter((g) => g.finishingTrip).map((g) => [g.grantId, g.finishingTrip?.runId])).toEqual([[grantA, runId]]);
  });

  it("lists a finishing shift however many other trips are running", async () => {
    const s = await setup();
    // 500 trips already running on other buses and routes, started before this one.
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 500; i++) {
        const deviceId = await ctx.db.insert("devices", { label: `Bus ${i}`, credentialHash: `other-${i}`, revoked: false });
        const routeVersionId = await ctx.db.insert("routeVersions", { label: `Route ${i}`, path: [] });
        await ctx.db.insert("runs", { deviceId, routeVersionId, state: "active", startRequestId: `other-start-${i}`, startedAtMs: Date.now() - HOUR });
      }
      await ctx.db.insert("users", { tokenIdentifier: "test|office", role: "staff", displayName: "Riley Office" });
    });
    const start = await post(s.t, "/device/v1/trip-events", SECRET_A, startBody(s.routeA, { capturedAtMs: Date.now() - 30 * MIN }));
    expect(start.status).toBe(200);
    const runId = start.body.runId as string;
    await s.t.run((ctx) => ctx.db.patch(s.grantA, { expiresAtMs: Date.now() - 5 * MIN }));
    const listed = await s.t.withIdentity({ tokenIdentifier: "test|office" }).query(api.driverGrants.listForStaff, {});
    if (listed.status !== "ready") throw Error("Grant list failed");
    expect(listed.grants.find((g) => g.grantId === s.grantA)?.finishingTrip?.runId).toBe(runId);
  });

  it("an expired shift is not listed once it has no trip left to end", async () => {
    const { t, runId, grantA } = await startedThenExpired();
    await t.run((ctx) => ctx.db.insert("users", { tokenIdentifier: "test|office", role: "staff", displayName: "Riley Office" }));
    const office = t.withIdentity({ tokenIdentifier: "test|office" });
    const listedIds = async () => {
      const r = await office.query(api.driverGrants.listForStaff, {});
      if (r.status !== "ready") throw Error("Grant list failed");
      return r.grants.map((g) => g.grantId);
    };
    // Past the completion window: the server would refuse the end, so nothing to revoke.
    await t.run((ctx) => ctx.db.patch(grantA, { expiresAtMs: Date.now() - END_AFTER_GRANT_EXPIRY_MS - MIN }));
    expect(await listedIds()).not.toContain(grantA);
    // Inside the window but its trip already ended.
    await t.run((ctx) => ctx.db.patch(grantA, { expiresAtMs: Date.now() - MIN }));
    expect(await listedIds()).toContain(grantA);
    expect((await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId))).body).toMatchObject({ status: "accepted", state: "completed" });
    expect(await listedIds()).not.toContain(grantA);
  });

  it("staff are told only the office can end a trip the bus could no longer end with its shift", async () => {
    const cases: [string, (t: T, ids: { grantA: Id<"driverGrants">; deviceA: Id<"devices">; driver: Id<"users"> }) => Promise<unknown>][] = [
      ["bus revoked", (t, { deviceA }) => t.run((ctx) => ctx.db.patch(deviceA, { revoked: true }))],
      ["driver removed", (t, { driver }) => t.run((ctx) => ctx.db.patch(driver, { role: "family" }))],
      ["shift installed under a replaced bus credential", (t, { grantA, deviceA }) => t.run((ctx) => ctx.db.insert("driverSessions", {
        deviceId: deviceA, credentialHash: "an-earlier-credential", requestId: "fictional-shift-request", candidateHash: "c", pairingHash: "p",
        createdAtMs: Date.now() - HOUR, pairingExpiresAtMs: Date.now() - HOUR, grantId: grantA, installedAtMs: Date.now() - HOUR }))],
    ];
    for (const [label, change] of cases) {
      const { t, runId, grantA, deviceA, driver } = await startedThenExpired();
      await t.run((ctx) => ctx.db.insert("users", { tokenIdentifier: "test|office", role: "staff", displayName: "Riley Office" }));
      const office = t.withIdentity({ tokenIdentifier: "test|office" });
      await change(t, { grantA, deviceA, driver });
      // The bus's own end request is refused…
      expect({ label, accepted: (await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId))).status === 200 }).toEqual({ label, accepted: false });
      // …so staff see no end deadline and no finishing shift to revoke.
      const fleet = await office.query(api.fleet.listDevices, {});
      if (fleet.status !== "ready") throw Error("Fleet failed");
      expect({ label, endableUntilMs: fleet.devices.find((d) => d.activeRun?.runId === runId)?.activeRun?.startShift?.endableUntilMs })
        .toEqual({ label, endableUntilMs: undefined });
      const grants = await office.query(api.driverGrants.listForStaff, {});
      if (grants.status !== "ready") throw Error("Grant list failed");
      expect({ label, finishing: grants.grants.some((g) => g.finishingTrip) }).toEqual({ label, finishing: false });
    }
  });

  it("staff see which active trip outlived its driver shift", async () => {
    const { t, runId, expiresAtMs } = await startedThenExpired();
    await t.run((ctx) => ctx.db.insert("users", { tokenIdentifier: "test|office", role: "staff", displayName: "Riley Office" }));
    const fleet = await t.withIdentity({ tokenIdentifier: "test|office" }).query(api.fleet.listDevices, {});
    if (fleet.status !== "ready") throw Error("Fleet failed");
    expect(fleet.devices.find((d) => d.activeRun?.runId === runId)?.activeRun?.startShift)
      .toEqual({ expiresAtMs, withdrawn: false, endableUntilMs: expiresAtMs + END_AFTER_GRANT_EXPIRY_MS });
  });
});

describe("one authorized run, end to end", () => {
  it("start, report, read as guardian, complete, reconcile late history", async () => {
    const { t, routeA, assignmentId } = await setup();
    const asGuardian = t.withIdentity({ tokenIdentifier: GUARDIAN });
    const asStranger = t.withIdentity({ tokenIdentifier: STRANGER });

    const start = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA));
    const runId = start.body.runId as string;

    const late = telemetry(runId, { runSequence: 900, capturedAtMs: Date.now() - 10_000 });
    const current = telemetry(runId, { runSequence: 901, capturedAtMs: Date.now() - 3000 });
    const sent = await sendTelemetry(t, SECRET_A, [current]);
    expect(sent.body.results).toEqual([
      expect.objectContaining({ eventId: current.eventId, status: "accepted", liveStateApplied: true }),
    ]);

    // Duplicate delivery cannot duplicate events.
    const again = await sendTelemetry(t, SECRET_A, [current]);
    expect(again.body.results).toEqual([expect.objectContaining({ status: "duplicate" })]);

    // Wrong device: Pi B cannot report into Pi A's run.
    const intruder = await sendTelemetry(t, SECRET_B, [telemetry(runId)]);
    expect(intruder.body.results).toEqual([expect.objectContaining({ status: "rejected", code: "RUN_NOT_AUTHORIZED" })]);

    // Current-state selection: the guardian sees the newest position with its capture time.
    const ready = await asGuardian.query(api.tracking.myRun, { assignmentId });
    expect(ready).toMatchObject({ status: "ready", run: { runId, lastPosition: { capturedAtMs: current.capturedAtMs } } });
    expect(await asGuardian.query(api.runs.live, { runId })).not.toBeNull();
    // Wrong account: an unrelated family account cannot read it.
    expect(await asStranger.query(api.tracking.myRun, { assignmentId })).toMatchObject({ status: "access_unavailable" });
    expect(await asStranger.query(api.runs.live, { runId })).toBeNull();

    const end = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId, { lastRunSequence: 905 }));
    expect(end.body.state).toBe("completed");
    expect(await asGuardian.query(api.tracking.myRun, { assignmentId })).toMatchObject({ status: "no_active_run" });

    // Late history inside the end boundary is kept, but never moves the live position.
    const reconciled = await sendTelemetry(t, SECRET_A, [late]);
    expect(reconciled.body.results).toEqual([
      expect.objectContaining({ status: "accepted", liveStateApplied: false }),
    ]);
    // Completed-run ingest outside the boundary is rejected.
    const pastBoundary = await sendTelemetry(t, SECRET_A, [
      telemetry(runId, { runSequence: 906, capturedAtMs: Date.now() - 4000 }),
      telemetry(runId, { runSequence: 904, capturedAtMs: Date.now() + 1000 }),
    ]);
    expect(pastBoundary.body.results).toEqual([
      expect.objectContaining({ status: "rejected", code: "RUN_NOT_AUTHORIZED" }),
      expect.objectContaining({ status: "rejected", code: "RUN_NOT_AUTHORIZED" }),
    ]);

    const stored = await t.run(async (ctx) => ({
      events: (await ctx.db.query("telemetryEvents").collect()).map((e) => e.eventId).toSorted(),
      live: await ctx.db.query("liveState").first(),
      run: await ctx.db.query("runs").first(),
    }));
    expect(stored.events).toEqual([current.eventId, late.eventId].toSorted());
    expect(stored.live?.eventId).toBe(current.eventId);
    expect(stored.run?.state).toBe("completed");
  });

  it("a completed run that sent no telemetry accepts no late history", async () => {
    const { t, routeA } = await setup();
    const start = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA));
    const runId = start.body.runId as string;
    await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId, { lastRunSequence: null }));
    const r = await sendTelemetry(t, SECRET_A, [telemetry(runId, { runSequence: 0, capturedAtMs: Date.now() - 3000 })]);
    expect(r.body.results).toEqual([expect.objectContaining({ status: "rejected", code: "RUN_NOT_AUTHORIZED" })]);
  });
});

describe("driverGrants.issue", () => {
  it("issues a usable grant only to a driver, and stores only its hash", async () => {
    const { t, routeA, deviceA, driver, family } = await setup();
    const { grant } = await t.action(internal.driverGrants.issue, {
      deviceId: deviceA,
      driverUserId: driver,
      routeVersionIds: [routeA],
      ttlMs: HOUR,
    });
    const hashes = await t.run(async (ctx) => (await ctx.db.query("driverGrants").collect()).map((g) => g.tokenHash));
    expect(hashes).toContain(await sha256Hex(grant));
    expect(hashes).not.toContain(grant);
    const r = await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA, { driverOperatingGrant: grant }));
    expect(r.status).toBe(200);
    await expect(
      t.action(internal.driverGrants.issue, { deviceId: deviceA, driverUserId: family, routeVersionIds: [routeA], ttlMs: HOUR }),
    ).rejects.toThrow(/NOT_A_DRIVER/);
  });
});

/** A second driver's grant for the same Pi, scoped to route B, already expired. */
async function otherDriversExpiredGrant(t: T, deviceId: Id<"devices">, routeB: Id<"routeVersions">) {
  const secret = "k".repeat(64);
  await t.run(async (ctx) => {
    const other = await ctx.db.insert("users", { tokenIdentifier: "test|driver2", role: "driver", displayName: "Rae" });
    await ctx.db.insert("driverGrants", {
      tokenHash: await sha256Hex(secret),
      deviceId,
      driverUserId: other,
      routeVersionIds: [routeB],
      issuedAtMs: Date.now() - 2 * HOUR,
      expiresAtMs: Date.now() - HOUR,
      revoked: false,
    });
  });
  return secret;
}

describe("review regressions (PR #18)", () => {
  it("a start retry with another driver's grant does not return the run", async () => {
    const { t, routeA, routeB, deviceA } = await setup();
    const body = startBody(routeA);
    await post(t, "/device/v1/trip-events", SECRET_A, body);
    const other = await otherDriversExpiredGrant(t, deviceA, routeB);
    const r = await post(t, "/device/v1/trip-events", SECRET_A, { ...body, driverOperatingGrant: other });
    expect(r.status).toBe(409);
    expect(r.body).not.toHaveProperty("runId");
  });

  it("an end retry with another driver's grant does not return the run", async () => {
    const { t, routeA, routeB, deviceA } = await setup();
    const runId = (await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA))).body.runId as string;
    const end = endBody(runId);
    await post(t, "/device/v1/trip-events", SECRET_A, end);
    const other = await otherDriversExpiredGrant(t, deviceA, routeB);
    const r = await post(t, "/device/v1/trip-events", SECRET_A, { ...end, driverOperatingGrant: other });
    expect(r.status).toBe(409);
  });

  it("one requestId names one command: an end cannot reuse the start's requestId", async () => {
    const { t, routeA } = await setup();
    const start = startBody(routeA);
    const runId = (await post(t, "/device/v1/trip-events", SECRET_A, start)).body.runId as string;
    const r = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId, { requestId: start.requestId }));
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe("REQUEST_ID_CONFLICT");
    expect(await t.run(async (ctx) => (await ctx.db.query("runs").first())?.state)).toBe("active");
  });

  it("one end requestId cannot complete a second run", async () => {
    const { t, routeA } = await setup();
    const first = (await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA))).body.runId as string;
    const end = endBody(first, { lastRunSequence: null });
    await post(t, "/device/v1/trip-events", SECRET_A, end);
    const second = (
      await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA, { requestId: "33333333-4444-4555-8666-777777777777" }))
    ).body.runId as string;
    const r = await post(t, "/device/v1/trip-events", SECRET_A, { ...end, runId: second });
    expect(r.status).toBe(409);
    const states = await t.run(async (ctx) => (await ctx.db.query("runs").collect()).map((x) => x.state));
    expect(states.toSorted()).toEqual(["active", "completed"]);
  });

  it("a start retry after the run ended still returns the original active response", async () => {
    const { t, routeA } = await setup();
    const start = startBody(routeA);
    const first = await post(t, "/device/v1/trip-events", SECRET_A, start);
    await post(t, "/device/v1/trip-events", SECRET_A, endBody(first.body.runId as string, { lastRunSequence: null }));
    const retry = await post(t, "/device/v1/trip-events", SECRET_A, start);
    const { serverNowMs: _a, preparedRoster, ...original } = first.body;
    const { serverNowMs: _b, ...again } = retry.body;
    expect(preparedRoster).toMatchObject({ runId: first.body.runId });
    expect(retry.body).not.toHaveProperty("preparedRoster");
    expect(again).toEqual(original);
    expect(again).toMatchObject({ state: "active", endedAtMs: null });
  });

  it("with an invalid grant, an owned run and an unknown run look the same", async () => {
    const { t, routeA } = await setup();
    const runId = (await post(t, "/device/v1/trip-events", SECRET_A, startBody(routeA))).body.runId as string;
    const forged = { driverOperatingGrant: "f".repeat(64) };
    const owned = await post(t, "/device/v1/trip-events", SECRET_A, endBody(runId, forged));
    const unknown = await post(t, "/device/v1/trip-events", SECRET_A, endBody("not_a_run", forged));
    expect(owned.status).toBe(unknown.status);
    expect(owned.body).toEqual(unknown.body);
  });
});
