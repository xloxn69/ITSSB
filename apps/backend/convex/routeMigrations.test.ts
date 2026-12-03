import { localDate } from "@itssb/contracts";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_START_AGE_MS } from "./driverGrants";
import { sha256Hex } from "./lib/deviceAuth";
import schema from "./schema";

/**
 * Revising a route with enrolled children (docs/08 §11): staff map every
 * enrolled stop to a revision stop or remove its children with a reason; one
 * transaction moves the assignments in place and logs every change. Fictional
 * people and places only.
 */

const modules = import.meta.glob("./**/*.ts");
const STAFF = "test|office";
const GUARDIAN = "test|guardian";
const SECRET = "a".repeat(64);
const GRANT = "g".repeat(64);
const TZ = "America/New_York";
const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

/** The children each test's plan shows; set by setup(). */
let reviewed: string[] = [];
let reviewedStops: { assignmentId: string; stopId: string }[] = [];

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const staff = await ctx.db.insert("users", { tokenIdentifier: STAFF, role: "staff", displayName: "Riley Office" });
    const driver = await ctx.db.insert("users", { tokenIdentifier: "test|driver", role: "driver", displayName: "Dana Driver" });
    const guardian = await ctx.db.insert("users", { tokenIdentifier: GUARDIAN, role: "family", displayName: "Pat Parent" });
    const routeId = await ctx.db.insert("routes", { label: "Route 17 Morning", direction: "to_school", createdAtMs: Date.now() });
    const v1 = await ctx.db.insert("routeVersions", { label: "Route 17 Morning", routeId, versionNumber: 1,
      path: [{ latitude: 34.1, longitude: -83.98 }, { latitude: 34.11, longitude: -83.98 }] });
    await ctx.db.patch(routeId, { currentVersionId: v1 });
    const oak = await ctx.db.insert("stops", { routeVersionId: v1, label: "Oak & Pine", latitude: 34.1, longitude: -83.98, sequence: 0 });
    const elm = await ctx.db.insert("stops", { routeVersionId: v1, label: "Elm Court", latitude: 34.105, longitude: -83.98, sequence: 1 });
    const sam = await ctx.db.insert("students", { displayName: "Sam Example" });
    const alex = await ctx.db.insert("students", { displayName: "Alex Example" });
    const samAssignment = await ctx.db.insert("assignments", { studentId: sam, routeVersionId: v1, stopId: oak, status: "approved",
      seatLabel: "4A", driverNote: "Sits near the front" });
    const alexAssignment = await ctx.db.insert("assignments", { studentId: alex, routeVersionId: v1, stopId: elm, status: "approved" });
    await ctx.db.insert("guardianLinks", { guardianUserId: guardian, studentId: sam, status: "approved" });
    const deviceId = await ctx.db.insert("devices", { label: "Pi A", credentialHash: await sha256Hex(SECRET), revoked: false });
    await ctx.db.insert("driverGrants", { tokenHash: await sha256Hex(GRANT), deviceId, driverUserId: driver,
      routeVersionIds: [v1], issuedAtMs: Date.now() - HOUR, expiresAtMs: Date.now() + 8 * HOUR, revoked: false });
    // The revision keeps Oak & Pine (same name, moved slightly) and replaces Elm Court with Maple Court.
    const draftId = await ctx.db.insert("routeDrafts", { routeId, label: "Route 17 Morning", direction: "to_school", status: "submitted",
      submittedAtMs: Date.now(), path: [{ latitude: 34.1, longitude: -83.98 }, { latitude: 34.1005, longitude: -83.98 }, { latitude: 34.11, longitude: -83.98 }],
      stops: [{ label: "Oak & Pine", latitude: 34.1001, longitude: -83.98 }, { label: "Maple Court", latitude: 34.11, longitude: -83.98 }] });
    return { staff, routeId, v1, oak, elm, sam, samAssignment, alexAssignment, deviceId, draftId };
  });
  reviewed = [ids.samAssignment, ids.alexAssignment];
  reviewedStops = [{ assignmentId: ids.samAssignment, stopId: ids.oak }, { assignmentId: ids.alexAssignment, stopId: ids.elm }];
  return { t, ...ids, office: t.withIdentity({ tokenIdentifier: STAFF }) };
}
type T = Awaited<ReturnType<typeof setup>>["t"];

async function post(t: T, path: string, body: unknown, secret = SECRET) {
  const res = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** A real trip on the current version: start (roster captured) and end. */
async function completedTrip(t: T, routeVersionId: string) {
  const capturedAtMs = Date.now() - 30 * MIN;
  const start = await post(t, "/device/v1/trip-events", { schemaVersion: 1, requestId: "64869872-aaf9-4e4f-99df-621722bbac06", type: "startRun",
    driverOperatingGrant: GRANT, routeVersionId, serviceDate: localDate(capturedAtMs, TZ), serviceTimezone: TZ, capturedAtMs });
  const runId = start.body.runId as string;
  await post(t, "/device/v1/trip-events", { schemaVersion: 1, requestId: "9b1f3c2e-5d4a-4e6b-8c7d-0a1b2c3d4e5f", type: "endRun",
    driverOperatingGrant: GRANT, runId, capturedAtMs: Date.now() - 5 * MIN, lastRunSequence: null });
  return runId;
}

describe("revising a route with enrolled children", () => {
  it("plans each enrolled stop with its children, a suggestion, and the shift impact", async () => {
    const { office, draftId, oak, elm } = await setup();
    const plan = await office.query(api.routeMigrations.plan, { draftId });
    if (plan.status !== "ready") throw Error(`Plan failed: ${JSON.stringify(plan)}`);
    expect(plan.stops).toEqual([
      { stopId: oak, label: "Oak & Pine", sequence: 0, students: [{ assignmentId: expect.any(String), studentDisplayName: "Sam Example" }], suggestedSequence: 0 },
      { stopId: elm, label: "Elm Court", sequence: 1, students: [{ assignmentId: expect.any(String), studentDisplayName: "Alex Example" }], suggestedSequence: null },
    ]);
    expect(plan.newStops).toEqual([{ sequence: 0, label: "Oak & Pine" }, { sequence: 1, label: "Maple Court" }]);
    expect(plan).toMatchObject({ activeRunId: null, shiftsNamingCurrentVersion: 1, currentVersionNumber: 1 });
    // The plain approval stays refused for a route with enrolled children.
    expect(await office.mutation(api.routes.approveDraft, { draftId })).toMatchObject({ status: "refused", code: "route_has_assignments" });
  });

  it("moves mapped children in place, removes unmapped ones with a reason, and logs both", async () => {
    const { t, office, draftId, oak, elm, routeId, v1, samAssignment, alexAssignment } = await setup();
    const removeElm = [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: null }];
    expect(await office.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops, stopMapping: removeElm }))
      .toMatchObject({ status: "refused", code: "reason_required" });
    const approved = await office.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops, stopMapping: removeElm, removalReason: "Elm Court stop discontinued", reviewReason: " Reviewed the GPS gap " });
    if (approved.status !== "approved") throw Error(`Approve failed: ${JSON.stringify(approved)}`);
    expect(approved).toMatchObject({ routeId, versionNumber: 2, moved: 1, removed: 1 });
    const state = await t.run(async (ctx) => ({
      route: await ctx.db.get(routeId),
      sam: await ctx.db.get(samAssignment),
      alex: await ctx.db.get(alexAssignment),
      newStops: await ctx.db.query("stops").withIndex("by_route_version", (q) => q.eq("routeVersionId", approved.routeVersionId as Id<"routeVersions">)).collect(),
      log: await ctx.db.query("assignmentMigrations").collect(),
      oldStops: await ctx.db.query("stops").withIndex("by_route_version", (q) => q.eq("routeVersionId", v1)).collect(),
    }));
    const newOak = state.newStops.find((s) => s.sequence === 0)!;
    expect(state.route?.currentVersionId).toBe(approved.routeVersionId);
    expect(await t.run((ctx) => ctx.db.get(draftId))).toMatchObject({ decisionReason: "Reviewed the GPS gap" });
    // Same assignment, new version and stop; its seat and note stay.
    expect(state.sam).toMatchObject({ _id: samAssignment, status: "approved", routeVersionId: approved.routeVersionId, stopId: newOak._id, seatLabel: "4A" });
    expect(state.alex).toMatchObject({ status: "revoked", revokeReason: "Elm Court stop discontinued", routeVersionId: v1 });
    expect(state.log.map((m) => [m.assignmentId, m.action, m.fromRouteVersionId, m.fromStopId, m.toStopId ?? null])).toEqual(expect.arrayContaining([
      [samAssignment, "moved", v1, oak, newOak._id],
      [alexAssignment, "removed", v1, elm, null],
    ]));
    // The old version is immutable: its stops are untouched.
    expect(state.oldStops.map((s) => s.label).toSorted()).toEqual(["Elm Court", "Oak & Pine"]);
    // An exact retry is the same approval, not a second version.
    const retry = await office.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops, stopMapping: removeElm, removalReason: "Elm Court stop discontinued", reviewReason: " Reviewed the GPS gap " });
    expect(retry).toMatchObject({ status: "approved", routeVersionId: approved.routeVersionId, moved: 1, removed: 1 });
    expect(await t.run((ctx) => ctx.db.query("routeVersions").collect())).toHaveLength(2);
  });

  it("replays the saved migration but refuses a different decision for the same draft", async () => {
    const { t, office, draftId, oak, elm, samAssignment, alexAssignment } = await setup();
    const command = {
      draftId,
      reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops,
      stopMapping: [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: null }],
      removalReason: "Elm Court stop discontinued",
      reviewReason: "Reviewed the GPS gap",
    };
    const approved = await office.mutation(api.routeMigrations.approveRevision, command);
    expect(approved).toMatchObject({ status: "approved", moved: 1, removed: 1 });
    await t.run(ctx => ctx.db.insert("users", { tokenIdentifier: "test|other-office", role: "staff", displayName: "Casey Example" }));
    const other = t.withIdentity({ tokenIdentifier: "test|other-office" });
    for (const different of [
      { ...command, stopMapping: [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: 1 }] },
      { ...command, removalReason: "Different removal explanation" },
      { ...command, reviewReason: "Different approval explanation" },
      { ...command, reviewedAssignmentIds: [samAssignment] },
      { ...command, reviewedAssignmentStops: [{ assignmentId: samAssignment, stopId: elm }, { assignmentId: alexAssignment, stopId: oak }] },
      { ...command, stopMapping: [...command.stopMapping, command.stopMapping[0]!] },
    ]) {
      expect(await other.mutation(api.routeMigrations.approveRevision, different))
        .toMatchObject({ status: "refused", code: "already_decided" });
    }
    expect(await other.mutation(api.routes.approveDraft, { draftId, reason: command.reviewReason }))
      .toMatchObject({ status: "refused", code: "already_decided" });
    const { reviewedAssignmentStops: _stops, ...legacyCommand } = command;
    expect(await office.mutation(api.routeMigrations.approveRevision, legacyCommand)).toMatchObject({ status: "approved" });
    const retry = await office.mutation(api.routeMigrations.approveRevision, {
      ...command, reviewedAssignmentIds: command.reviewedAssignmentIds.toReversed(),
      stopMapping: command.stopMapping.toReversed(), removalReason: " Elm Court stop discontinued ",
    });
    expect(retry).toEqual({ ...approved, serverNowMs: retry.serverNowMs });
    expect(await t.run(ctx => ctx.db.get(alexAssignment))).toMatchObject({ status: "revoked", revokeReason: command.removalReason });
    expect(await t.run(ctx => ctx.db.query("routeVersions").collect())).toHaveLength(2);
  });

  it("refuses until every enrolled stop has one valid decision, and changes nothing meanwhile", async () => {
    const { t, office, draftId, oak, elm, v1 } = await setup();
    const missing = await office.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops, stopMapping: [{ stopId: oak, toSequence: 0 }] });
    expect(missing).toMatchObject({ status: "refused", code: "assignment_mapping_required" });
    expect((missing as { message: string }).message).toContain("Elm Court");
    for (const stopMapping of [
      [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: 2 }],
      [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: 1 }, { stopId: elm, toSequence: 0 }],
      [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: 1 }, { stopId: "not_a_stop", toSequence: 1 }],
    ]) {
      expect(await office.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops, stopMapping })).toMatchObject({ status: "refused", code: "assignment_mapping_required" });
    }
    const state = await t.run(async (ctx) => ({ versions: await ctx.db.query("routeVersions").collect(), assignments: await ctx.db.query("assignments").collect() }));
    expect(state.versions).toHaveLength(1);
    expect(state.assignments.every((a) => a.routeVersionId === v1 && a.status === "approved")).toBe(true);
  });

  it("refuses when the enrolled children changed since review, and changes nothing", async () => {
    const { t, office, draftId, oak, elm, v1 } = await setup();
    // A child enrolled at Elm Court after staff read the plan.
    await t.run(async (ctx) => {
      const late = await ctx.db.insert("students", { displayName: "Robin Example" });
      await ctx.db.insert("assignments", { studentId: late, routeVersionId: v1, stopId: elm, status: "approved" });
    });
    const r = await office.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops,
      stopMapping: [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: null }], removalReason: "Elm Court stop discontinued" });
    expect(r).toMatchObject({ status: "refused", code: "assignment_mapping_required" });
    expect((r as { message: string }).message).toContain("changed since you reviewed");
    const state = await t.run(async (ctx) => ({ versions: await ctx.db.query("routeVersions").collect(), assignments: await ctx.db.query("assignments").collect() }));
    expect(state.versions).toHaveLength(1);
    expect(state.assignments.every((a) => a.routeVersionId === v1 && a.status === "approved")).toBe(true);
  });

  it("refuses moved children even when the reviewed assignment and stop sets are unchanged", async () => {
    const { t, office, draftId, oak, elm, samAssignment, alexAssignment } = await setup();
    const command = {
      draftId,
      reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops,
      stopMapping: [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: null }],
      removalReason: "Elm Court stop discontinued",
    };
    await t.run(async ctx => {
      await ctx.db.patch(samAssignment, { stopId: elm });
      await ctx.db.patch(alexAssignment, { stopId: oak });
    });
    expect(await office.mutation(api.routeMigrations.approveRevision, command))
      .toMatchObject({ status: "refused", code: "assignment_mapping_required" });
    expect(await t.run(ctx => ctx.db.get(samAssignment))).toMatchObject({ status: "approved", stopId: elm });
    expect(await t.run(ctx => ctx.db.get(alexAssignment))).toMatchObject({ status: "approved", stopId: oak });
    const { reviewedAssignmentStops: _stops, ...legacyCommand } = command;
    expect(await office.mutation(api.routeMigrations.approveRevision, legacyCommand))
      .toMatchObject({ status: "refused", code: "assignment_mapping_required" });
    expect(await office.mutation(api.routeMigrations.approveRevision, {
      ...command, reviewedAssignmentStops: [{ assignmentId: samAssignment, stopId: elm }, { assignmentId: alexAssignment, stopId: oak }],
    })).toMatchObject({ status: "approved", moved: 1, removed: 1 });
    expect(await t.run(ctx => ctx.db.get(samAssignment))).toMatchObject({ status: "revoked" });
    expect(await t.run(ctx => ctx.db.get(alexAssignment))).toMatchObject({ status: "approved" });
  });

  it("records attendance queued on an earlier trip for a child the revision removed", async () => {
    const { t, office, draftId, oak, elm, v1, alexAssignment } = await setup();
    const runId = await completedTrip(t, v1);
    expect(await office.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops,
      stopMapping: [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: null }], removalReason: "Elm Court stop discontinued" }))
      .toMatchObject({ status: "approved", removed: 1 });
    const queued = (requestId: string, action: object) => post(t, "/device/v1/roster-actions", { schemaVersion: 1, requestId,
      driverOperatingGrant: GRANT, capturedAtMs: Date.now() - 20 * MIN, assignmentId: alexAssignment, ...action });
    const membership = await t.run(async (ctx) => (await ctx.db.query("runRoster").withIndex("by_run", (q) => q.eq("runId", runId as Id<"runs">)).collect())
      .find((row) => row.assignmentId === alexAssignment)!);
    // Not on that trip's frozen roster: refused.
    await t.run((ctx) => ctx.db.delete(membership._id));
    expect((await queued("d1d2e3f4-0000-4000-8000-000000000003", { type: "recordAttendance", runId, status: "not_boarded" })).body)
      .toMatchObject({ status: "rejected", code: "assignment_not_authorized" });
    // On it: the record stands even though the child has since left the route.
    await t.run(async (ctx) => { const { _id, _creationTime, ...row } = membership; void _id; void _creationTime; await ctx.db.insert("runRoster", row); });
    expect((await queued("d1d2e3f4-0000-4000-8000-000000000004", { type: "recordAttendance", runId, status: "not_boarded" })).body)
      .toMatchObject({ status: "accepted", checkIn: { status: "not_boarded" } });
    // Changing the removed child itself is refused.
    expect((await queued("d1d2e3f4-0000-4000-8000-000000000005", { type: "setSeatNote", seatLabel: "2B", driverNote: null })).body)
      .toMatchObject({ status: "rejected", code: "assignment_not_authorized" });
  });

  it("waits for a running trip, which keeps its version and roster", async () => {
    const { t, office, draftId, oak, elm, v1 } = await setup();
    const capturedAtMs = Date.now() - MIN;
    const start = await post(t, "/device/v1/trip-events", { schemaVersion: 1, requestId: "74869872-aaf9-4e4f-99df-621722bbac06", type: "startRun",
      driverOperatingGrant: GRANT, routeVersionId: v1, serviceDate: localDate(capturedAtMs, TZ), serviceTimezone: TZ, capturedAtMs });
    expect(start.status).toBe(200);
    const mapping = [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: 1 }];
    expect(await office.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops, stopMapping: mapping }))
      .toMatchObject({ status: "refused", code: "route_trip_active" });
    expect((await office.query(api.routeMigrations.plan, { draftId }))).toMatchObject({ activeRunId: start.body.runId });
    const roster = await post(t, "/device/v1/roster", { schemaVersion: 1, driverOperatingGrant: GRANT, runId: start.body.runId });
    expect((roster.body.students as unknown[]).length).toBe(2);
  });

  it("keeps earlier trips in the family history and accepts attendance queued on them", async () => {
    const { t, office, draftId, oak, elm, v1, samAssignment } = await setup();
    const runId = await completedTrip(t, v1);
    const approved = await office.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops,
      stopMapping: [{ stopId: oak, toSequence: 0 }, { stopId: elm, toSequence: 1 }] });
    expect(approved).toMatchObject({ status: "approved", moved: 2, removed: 0 });
    // The guardian still sees the trip run on the old version, under its own label.
    const history = await t.withIdentity({ tokenIdentifier: GUARDIAN }).query(api.checkIns.receiptsForAssignment, { assignmentId: samAssignment });
    expect(history).toMatchObject({ status: "ready", receipts: [{ runId, routeLabel: "Route 17 Morning", stopLabel: "Oak & Pine" }] });
    // Attendance saved on the bus during that trip arrives after the revision: still recorded.
    const late = await post(t, "/device/v1/roster-actions", { schemaVersion: 1, requestId: "d1d2e3f4-0000-4000-8000-000000000001",
      driverOperatingGrant: GRANT, capturedAtMs: Date.now() - 20 * MIN, type: "recordAttendance", runId, assignmentId: samAssignment, status: "boarded" });
    expect(late.body).toMatchObject({ status: "accepted", checkIn: { status: "boarded", source: "staff_recorded" } });
    // Changing the child now needs a shift for the new version: the old one only covers its own trip.
    const seat = await post(t, "/device/v1/roster-actions", { schemaVersion: 1, requestId: "d1d2e3f4-0000-4000-8000-000000000002",
      driverOperatingGrant: GRANT, capturedAtMs: Date.now() - MIN, type: "setSeatNote", assignmentId: samAssignment, seatLabel: "4A", driverNote: null });
    expect(seat.body).toMatchObject({ status: "rejected", code: "assignment_not_authorized" });
  });

  it("is staff-only and never touches a route without enrolled children", async () => {
    const { t, office, draftId } = await setup();
    const family = t.withIdentity({ tokenIdentifier: GUARDIAN });
    expect(await family.query(api.routeMigrations.plan, { draftId })).toMatchObject({ status: "access_unavailable" });
    expect(await family.mutation(api.routeMigrations.approveRevision, { draftId, reviewedAssignmentIds: reviewed, reviewedAssignmentStops: reviewedStops, stopMapping: [] })).toMatchObject({ status: "access_unavailable" });
    const fresh = await t.run((ctx) => ctx.db.insert("routeDrafts", { label: "Route 9 Afternoon", direction: "from_school", status: "submitted",
      submittedAtMs: Date.now(), path: [{ latitude: 34.2, longitude: -83.9 }, { latitude: 34.21, longitude: -83.9 }],
      stops: [{ label: "Birch Row", latitude: 34.2, longitude: -83.9 }] }));
    expect(await office.query(api.routeMigrations.plan, { draftId: fresh })).toMatchObject({ status: "not_applicable", reason: "not_a_revision" });
    expect(await office.mutation(api.routeMigrations.approveRevision, { draftId: fresh, reviewedAssignmentIds: [], stopMapping: [] })).toMatchObject({ status: "refused", code: "not_a_revision" });
  });
});

describe("scheduling an enrolled route revision", () => {
  const before = Date.parse("2026-12-03T03:00:00Z");
  const midnight = Date.parse("2026-12-03T05:00:00Z");
  const requestId = "64869872-aaf9-4e4f-99df-621722bbac06";

  async function scheduling() {
    vi.useFakeTimers();
    vi.setSystemTime(before);
    const s = await setup();
    await s.office.mutation(api.calendar.setServiceTimezone, { timezone: TZ });
    const args = {
      draftId: s.draftId, currentVersionId: s.v1, requestId, effectiveServiceDate: "2026-12-03", serviceTimezone: TZ,
      reviewedAssignmentStops: reviewedStops,
      stopMapping: [{ stopId: s.oak, toSequence: 0 }, { stopId: s.elm, toSequence: 1 }],
    };
    const response = await s.office.mutation(api.routeMigrations.scheduleRevision, args);
    if (response.status !== "ok" || !response.schedule) throw Error(JSON.stringify(response));
    const scheduleId = response.schedule.scheduleId as Id<"routeRevisionSchedules">;
    return { ...s, args, scheduleId, schedule: response.schedule };
  }

  afterEach(() => vi.useRealTimers());

  it("keeps the old assignment until school midnight and applies exactly once", async () => {
    const { t, office, args, schedule, scheduleId, routeId, v1, samAssignment } = await scheduling();
    expect(schedule).toMatchObject({ effectiveAtMs: midnight, state: "scheduled" });
    const retry = await office.mutation(api.routeMigrations.scheduleRevision, { ...args, stopMapping: args.stopMapping.toReversed() });
    expect(retry).toMatchObject({ status: "ok", schedule: { scheduleId, state: "scheduled" } });
    expect(await office.mutation(api.routeMigrations.scheduleRevision, { ...args, effectiveServiceDate: "2026-12-04" }))
      .toMatchObject({ status: "refused", code: "request_conflict" });
    expect(await office.mutation(api.routes.rejectDraft, { draftId: args.draftId, reason: "Needs changes" }))
      .toMatchObject({ status: "refused", code: "already_decided" });
    expect(await t.run(ctx => ctx.db.get(samAssignment))).toMatchObject({ routeVersionId: v1 });
    await vi.advanceTimersByTimeAsync(midnight - before - 1);
    expect(await t.run(ctx => ctx.db.get(routeId))).toMatchObject({ currentVersionId: v1 });
    await vi.advanceTimersByTimeAsync(1);
    await t.finishInProgressScheduledFunctions();
    const route = await t.run(ctx => ctx.db.get(routeId));
    expect(route?.currentVersionId).not.toBe(v1);
    const newVersion = route?.currentVersionId;
    expect(await t.run(ctx => ctx.db.get(samAssignment))).toMatchObject({ routeVersionId: newVersion });
    await t.mutation(internal.routeMigrations.activateScheduledRevision, { scheduleId });
    expect(await t.run(ctx => ctx.db.query("assignmentMigrations").collect())).toHaveLength(2);
    expect(await office.mutation(api.routeMigrations.scheduleRevision, args))
      .toMatchObject({ status: "ok", schedule: { scheduleId, state: "applied", appliedVersionId: newVersion } });
  });

  it("waits for an active trip and refuses a new start on the superseded version", async () => {
    const { t, office, draftId, routeId, v1, samAssignment } = await scheduling();
    const start = await post(t, "/device/v1/trip-events", { schemaVersion: 1, requestId, type: "startRun",
      driverOperatingGrant: GRANT, routeVersionId: v1, serviceDate: localDate(before, TZ), serviceTimezone: TZ, capturedAtMs: before });
    expect(start.status).toBe(200);
    const runId = start.body.runId as Id<"runs">;
    await vi.advanceTimersByTimeAsync(midnight - before);
    await t.finishInProgressScheduledFunctions();
    expect(await office.query(api.routeMigrations.scheduledRevision, { draftId }))
      .toMatchObject({ status: "ready", schedule: { state: "waiting_for_trip" } });
    expect(await t.run(ctx => ctx.db.get(samAssignment))).toMatchObject({ routeVersionId: v1 });
    expect(await t.run(ctx => ctx.db.get(runId))).toMatchObject({ state: "active", routeVersionId: v1 });
    const end = await post(t, "/device/v1/trip-events", {
      schemaVersion: 1, requestId: "9b1f3c2e-5d4a-4e6b-8c7d-0a1b2c3d4e5f", type: "endRun",
      driverOperatingGrant: GRANT, runId, capturedAtMs: midnight, lastRunSequence: null,
    });
    expect(end.status).toBe(200);
    const next = await post(t, "/device/v1/trip-events", {
      schemaVersion: 1, requestId: "4102a977-bdbe-4bff-93f8-207ce7d86ebf", type: "startRun",
      driverOperatingGrant: GRANT, routeVersionId: v1, serviceDate: localDate(midnight, TZ), serviceTimezone: TZ, capturedAtMs: midnight,
    });
    expect(next.status).toBe(403);
    expect(await t.run(ctx => ctx.db.get(runId))).toMatchObject({ state: "completed", routeVersionId: v1 });
    expect((await t.run(ctx => ctx.db.get(routeId)))?.currentVersionId).not.toBe(v1);
  });

  async function arrangeReplacement() {
    const s = await scheduling();
    const path = "/device/v1/trip-events";
    const oldDay = localDate(before, TZ);
    const initial = await post(s.t, path, { schemaVersion: 1, requestId, type: "startRun",
      driverOperatingGrant: GRANT, routeVersionId: s.v1, serviceDate: oldDay, serviceTimezone: TZ, capturedAtMs: before });
    expect(initial.status).toBe(200);
    const runId = initial.body.runId as Id<"runs">;
    const secret = "b".repeat(64);
    const grant = "h".repeat(64);
    const replacementDeviceId = await s.t.run(async ctx => {
      const driverUserId = await ctx.db.insert("users", { role: "driver", tokenIdentifier: "test|second-driver", displayName: "Lee Example" });
      const deviceId = await ctx.db.insert("devices", { label: "Bus B", credentialHash: await sha256Hex(secret), revoked: false });
      await ctx.db.insert("driverGrants", { tokenHash: await sha256Hex(grant), deviceId, driverUserId,
        routeVersionIds: [s.v1], issuedAtMs: before, expiresAtMs: midnight + 8 * HOUR, revoked: false });
      return deviceId;
    });
    await vi.advanceTimersByTimeAsync(midnight - before);
    await s.t.finishInProgressScheduledFunctions();
    expect(await s.office.mutation(api.runOps.replaceDevice, { runId, replacementDeviceId, reason: "Bus out of service" }))
      .toMatchObject({ status: "ok" });
    return { ...s, path, oldDay, runId, secret, grant };
  }

  it("reserves the due version for the planned replacement until that run ends", async () => {
    const s = await arrangeReplacement();
    const start = { schemaVersion: 1, requestId: "4102a977-bdbe-4bff-93f8-207ce7d86ebf", type: "startRun",
      routeVersionId: s.v1, serviceDate: s.oldDay, serviceTimezone: TZ, capturedAtMs: midnight - 1 };
    // An authorized grant on a different bus cannot steal the reserved handoff.
    expect(await post(s.t, s.path, { ...start, driverOperatingGrant: GRANT })).toMatchObject({
      status: 409, body: { error: { code: "ACTIVE_RUN_CONFLICT" } },
    });
    const replacement = await post(s.t, s.path, { ...start, driverOperatingGrant: s.grant }, s.secret);
    expect(replacement.status).toBe(200);
    const replacementId = replacement.body.runId as Id<"runs">;
    expect(await s.t.run(ctx => ctx.db.get(s.runId))).toMatchObject({ state: "cancelled", replacedByRunId: replacementId });
    expect(await s.t.run(ctx => ctx.db.get(replacementId))).toMatchObject({ state: "active", replacesRunId: s.runId, routeVersionId: s.v1 });
    expect(await s.t.run(ctx => ctx.db.get(s.samAssignment))).toMatchObject({ routeVersionId: s.v1 });
    expect(await post(s.t, s.path, { schemaVersion: 1, requestId: "9b1f3c2e-5d4a-4e6b-8c7d-0a1b2c3d4e5f", type: "endRun",
      driverOperatingGrant: s.grant, runId: replacementId, capturedAtMs: midnight, lastRunSequence: null }, s.secret))
      .toMatchObject({ status: 200 });
    await vi.advanceTimersByTimeAsync(5 * MIN);
    await s.t.finishInProgressScheduledFunctions();
    expect((await s.t.run(ctx => ctx.db.get(s.routeId)))?.currentVersionId).not.toBe(s.v1);
  });

  it("does not wait indefinitely for a replacement that never starts", async () => {
    const s = await arrangeReplacement();
    vi.setSystemTime(midnight + MAX_START_AGE_MS);
    await s.t.mutation(internal.routeMigrations.activateScheduledRevision, { scheduleId: s.scheduleId });
    expect(await s.office.query(api.routeMigrations.scheduledRevision, { draftId: s.draftId }))
      .toMatchObject({ status: "ready", schedule: { state: "applied" } });
    expect(await post(s.t, s.path, { schemaVersion: 1, requestId: "4102a977-bdbe-4bff-93f8-207ce7d86ebf", type: "startRun",
      driverOperatingGrant: s.grant, routeVersionId: s.v1, serviceDate: localDate(Date.now(), TZ),
      serviceTimezone: TZ, capturedAtMs: Date.now() }, s.secret)).toMatchObject({ status: 403 });
  });

  it("keeps the current version when a reviewed child changes stops before activation", async () => {
    const { t, office, draftId, routeId, v1, samAssignment, elm } = await scheduling();
    await t.run(ctx => ctx.db.patch(samAssignment, { stopId: elm }));
    await vi.advanceTimersByTimeAsync(midnight - before);
    await t.finishInProgressScheduledFunctions();
    expect(await office.query(api.routeMigrations.scheduledRevision, { draftId }))
      .toMatchObject({ status: "ready", schedule: { state: "needs_review", reviewMessage: expect.any(String) } });
    const route = await t.run(ctx => ctx.db.get(routeId));
    expect(route?.currentVersionId).toBe(v1);
    expect(route?.scheduledRevisionId).toBeUndefined();
    expect(await t.run(ctx => ctx.db.query("assignmentMigrations").collect())).toEqual([]);
  });

  it("keeps scheduled plans private and makes cancellation safe to retry", async () => {
    const { t, office, draftId, routeId, v1, scheduleId, args } = await scheduling();
    const family = t.withIdentity({ tokenIdentifier: GUARDIAN });
    expect(await family.query(api.routeMigrations.scheduledRevision, { draftId })).toMatchObject({ status: "access_unavailable" });
    expect(await family.mutation(api.routeMigrations.scheduleRevision, args)).toMatchObject({ status: "access_unavailable" });
    expect(await family.mutation(api.routeMigrations.cancelScheduledRevision, { scheduleId }))
      .toMatchObject({ status: "access_unavailable" });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await office.mutation(api.routeMigrations.cancelScheduledRevision, { scheduleId }))
        .toMatchObject({ status: "ok", schedule: { state: "cancelled" } });
    }
    await vi.advanceTimersByTimeAsync(midnight - before);
    await t.finishInProgressScheduledFunctions();
    expect(await t.run(ctx => ctx.db.get(routeId))).toMatchObject({ currentVersionId: v1 });
    expect(await office.mutation(api.routeMigrations.scheduleRevision, args))
      .toMatchObject({ status: "ok", schedule: { state: "cancelled" } });
  });
});
