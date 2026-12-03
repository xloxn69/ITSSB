import { demoTelemetryEvent, myRouteReady, myRunNoActiveRun, myRunReady } from "@itssb/contracts/fixtures";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const NOW = demoTelemetryEvent.capturedAtMs + 400;

const STUDENT = "test|student";
const GUARDIAN = "test|guardian";
const STRANGER = "test|stranger";

/** Fictional organization: one route version, one stop, one student, one guardian. */
async function setup({ withRun = true, revoked = false } = {}) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const [studentUser, guardianUser] = await Promise.all([
      ctx.db.insert("users", { tokenIdentifier: STUDENT, role: "family", displayName: "Sam" }),
      ctx.db.insert("users", { tokenIdentifier: GUARDIAN, role: "family", displayName: "Pat" }),
      ctx.db.insert("users", { tokenIdentifier: STRANGER, role: "family", displayName: "Lee" }),
    ]);
    const routeVersionId = await ctx.db.insert("routeVersions", {
      label: "Route 17 Morning",
      path: [
        { latitude: 34.092, longitude: -83.995 },
        { latitude: 34.105, longitude: -83.975 },
      ],
    });
    const stopId = await ctx.db.insert("stops", {
      routeVersionId,
      label: "Oak & Pine",
      latitude: 34.105,
      longitude: -83.975,
    });
    const studentId = await ctx.db.insert("students", { displayName: "Sam Example", userId: studentUser });
    const assignmentId = await ctx.db.insert("assignments", {
      studentId,
      routeVersionId,
      stopId,
      status: revoked ? "revoked" : "approved",
    });
    await ctx.db.insert("guardianLinks", { guardianUserId: guardianUser, studentId, status: "approved" });
    const deviceId = await ctx.db.insert("devices", {
      label: "Bench Pi",
      credentialHash: "x",
      revoked: false,
      busLabel: "Bus 12",
    });
    const runId = withRun
      ? await ctx.db.insert("runs", {
          deviceId,
          routeVersionId,
          state: "active",
          startRequestId: "64869872-aaf9-4e4f-99df-621722bbac06",
          startedAtMs: NOW - 60_000,
        })
      : null;
    return { assignmentId, deviceId, runId, routeVersionId, stopId };
  });
  return { t, ...ids };
}

/** Same keys, recursively, as the canonical fixture (values and IDs differ). */
function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.length > 0 ? [shape(value[0])] : [];
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, shape(v)]),
    );
  }
  return value === null ? null : typeof value;
}

describe("tracking.myRun", () => {
  it("returns the student's own run in the docs/08 shape", async () => {
    const { t, assignmentId, deviceId, runId } = await setup();
    await t.mutation(internal.telemetry.ingestBatch, {
      deviceId,
      events: [{ ...demoTelemetryEvent, runId }],
      nowMs: NOW,
    });
    const r = await t.withIdentity({ tokenIdentifier: STUDENT }).query(api.tracking.myRun, { assignmentId });
    expect(r.status).toBe("ready");
    if (r.status !== "ready") return;
    expect(r.run.lastPosition).toMatchObject({
      eventId: demoTelemetryEvent.eventId,
      capturedAtMs: demoTelemetryEvent.capturedAtMs,
      receivedAtMs: NOW,
      latitude: 34.1,
      longitude: -83.98,
      horizontalAccuracyM: null,
    });
    expect(r.run.busLabel).toBe("Bus 12");
    expect(r.run.liveRevision).toBe(1);
    expect(r.run.lastDeviceContactAtMs).toBe(NOW);
    // Never guessed: no health report, and these stops have no travel order, so no progress or ETA.
    expect(r.run.gpsStatus).toBeNull();
    expect(r.run.eta).toBeNull();
    expect(r.run.assignedStop.status).toBe("unknown");
    // Fixture has non-null gpsStatus/eta/nextStopId; compare the rest of the shape.
    // reportedDelay is optional in the fixture (older backends omit it); covered in runReports.test.ts.
    expect(r.run.reportedDelay).toBeNull();
    const { gpsStatus: _g, eta: _e, nextStopId: _n, reportedDelay: _d, ...run } = r.run;
    if (myRunReady.status !== "ready") throw new Error("fixture");
    const { gpsStatus: _fg, eta: _fe, nextStopId: _fn, ...fixtureRun } = myRunReady.run;
    expect(shape({ ...r, run })).toEqual(shape({ ...myRunReady, run: fixtureRun }));
  });

  it("liveRevision advances only when the live position is replaced", async () => {
    const { t, assignmentId, deviceId, runId } = await setup();
    const later = {
      ...demoTelemetryEvent,
      runId,
      eventId: "7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
      sequence: 43,
      runSequence: 919,
      capturedAtMs: demoTelemetryEvent.capturedAtMs + 5000,
    };
    await t.mutation(internal.telemetry.ingestBatch, { deviceId, events: [later], nowMs: NOW + 5000 });
    // Older observation: stored as history, does not replace the live state.
    await t.mutation(internal.telemetry.ingestBatch, {
      deviceId,
      events: [{ ...demoTelemetryEvent, runId }],
      nowMs: NOW + 6000,
    });
    const r = await t.withIdentity({ tokenIdentifier: STUDENT }).query(api.tracking.myRun, { assignmentId });
    if (r.status !== "ready") throw new Error(r.status);
    expect(r.run.liveRevision).toBe(1);
    expect(r.run.lastPosition?.eventId).toBe(later.eventId);
  });

  it("an active run without telemetry has an explicit null position", async () => {
    const { t, assignmentId } = await setup();
    const r = await t.withIdentity({ tokenIdentifier: STUDENT }).query(api.tracking.myRun, { assignmentId });
    if (r.status !== "ready") throw new Error(r.status);
    expect(r.run.lastPosition).toBeNull();
    expect(r.run.lastDeviceContactAtMs).toBeNull();
    expect(r.run.liveRevision).toBe(0);
  });

  it("an approved guardian sees the linked student's run", async () => {
    const { t, assignmentId } = await setup();
    const r = await t.withIdentity({ tokenIdentifier: GUARDIAN }).query(api.tracking.myRun, { assignmentId });
    expect(r.status).toBe("ready");
  });

  it("reports no_active_run without inventing a run", async () => {
    const { t, assignmentId } = await setup({ withRun: false });
    const r = await t.withIdentity({ tokenIdentifier: STUDENT }).query(api.tracking.myRun, { assignmentId });
    expect(r).toMatchObject({ status: "no_active_run", run: null, assignmentId });
    expect(shape(r)).toEqual(shape(myRunNoActiveRun));
  });

  it("denies an unrelated signed-in person with no protected fields", async () => {
    const { t, assignmentId } = await setup();
    const r = await t.withIdentity({ tokenIdentifier: STRANGER }).query(api.tracking.myRun, { assignmentId });
    expect(r).toEqual({
      schemaVersion: 1,
      status: "access_unavailable",
      serverNowMs: expect.any(Number),
      reason: "not_permitted",
    });
  });

  it("denies a signed-out caller", async () => {
    const { t, assignmentId } = await setup();
    const r = await t.query(api.tracking.myRun, { assignmentId });
    expect(r).toMatchObject({ status: "access_unavailable", reason: "unauthenticated" });
  });

  it("denies a revoked assignment and a malformed ID identically", async () => {
    const { t, assignmentId } = await setup({ revoked: true });
    const student = t.withIdentity({ tokenIdentifier: STUDENT });
    const revoked = await student.query(api.tracking.myRun, { assignmentId });
    const malformed = await student.query(api.tracking.myRun, { assignmentId: "demo_assignment_001" });
    expect(revoked).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
    expect(malformed).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
  });
});

describe("a signed-in identity not linked to any person", () => {
  const UNLINKED = "test|signed-in-but-unlinked";

  it("is not_permitted on every family query, not unauthenticated", async () => {
    const { t, assignmentId } = await setup();
    const caller = t.withIdentity({ tokenIdentifier: UNLINKED });
    for (const r of [
      await caller.query(api.tracking.myAssignments, {}),
      await caller.query(api.tracking.myRun, { assignmentId }),
      await caller.query(api.tracking.myRoute, { assignmentId }),
    ]) {
      expect(r).toEqual({
        schemaVersion: 1,
        status: "access_unavailable",
        serverNowMs: expect.any(Number),
        reason: "not_permitted",
      });
    }
  });
});

describe("tracking.serverTime", () => {
  it("returns the current server time without sign-in", async () => {
    const t = convexTest(schema, modules);
    const before = Date.now();
    const r = await t.mutation(api.tracking.serverTime, {});
    expect(r.schemaVersion).toBe(1);
    expect(r.serverNowMs).toBeGreaterThanOrEqual(before);
    expect(r.serverNowMs).toBeLessThanOrEqual(Date.now());
  });
});

describe("tracking.myRoute", () => {
  it("keeps school stop guidance after approval without exposing it after access loss", async () => {
    const { t, assignmentId, stopId } = await setup();
    await t.run(ctx => ctx.db.patch(stopId, { instructions: "North corner beside the fictional library" }));
    for (const tokenIdentifier of [STUDENT, GUARDIAN]) {
      const result = await t.withIdentity({ tokenIdentifier }).query(api.tracking.myRoute, { assignmentId });
      expect(result).toMatchObject({ status: "ready", assignedStop: {
        instructions: "North corner beside the fictional library",
      } });
    }
    await t.run(ctx => ctx.db.patch(assignmentId, { status: "revoked" }));
    const denied = await t.withIdentity({ tokenIdentifier: GUARDIAN }).query(api.tracking.myRoute, {
      assignmentId, readKey: "reconnect",
    });
    expect(denied.status).toBe("access_unavailable");
    expect(denied).not.toHaveProperty("assignedStop");
  });

  it("leaves missing school guidance absent", async () => {
    const { t, assignmentId } = await setup();
    const result = await t.withIdentity({ tokenIdentifier: STUDENT }).query(api.tracking.myRoute, { assignmentId });
    expect(result.status).toBe("ready");
    expect(result).not.toHaveProperty("assignedStop.instructions");
  });

  it("returns the approved path and stop in the docs/08 shape", async () => {
    const { t, assignmentId, routeVersionId, stopId } = await setup();
    await t.run(ctx => ctx.db.patch(stopId, { instructions: "North corner beside the fictional library" }));
    const r = await t.withIdentity({ tokenIdentifier: GUARDIAN }).query(api.tracking.myRoute, { assignmentId });
    expect(r).toMatchObject({ status: "ready", routeVersionId, routeLabel: "Route 17 Morning" });
    if (myRouteReady.status !== "ready") throw Error("Missing route fixture");
    const { stopChange: _change, ...routeWithoutChange } = myRouteReady;
    expect(shape(r)).toEqual(shape(routeWithoutChange));
  });

  it("denies an unrelated person", async () => {
    const { t, assignmentId } = await setup();
    const r = await t.withIdentity({ tokenIdentifier: STRANGER }).query(api.tracking.myRoute, { assignmentId });
    expect(r).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
    expect(r).not.toHaveProperty("path");
  });
});

describe("tracking.myAssignments", () => {
  it("publishes a staff label only to an approved child and guardian, and fences stale staff edits", async () => {
    const { t, assignmentId } = await setup();
    const studentId = await t.run(async ctx => {
      await ctx.db.insert("users", { tokenIdentifier: "test|staff", role: "staff", displayName: "Casey Example" });
      return (await ctx.db.get(assignmentId))!.studentId;
    });
    const staff = t.withIdentity({ tokenIdentifier: "test|staff" });
    const own = t.withIdentity({ tokenIdentifier: STUDENT });
    const guardian = t.withIdentity({ tokenIdentifier: GUARDIAN });
    const stranger = t.withIdentity({ tokenIdentifier: STRANGER });
    const first = { studentId, expectedFamilyLabelRevision: 0, familyLabel: "Sam A" };
    expect(await guardian.mutation(api.students.setFamilyLabel, first)).toMatchObject({ status: "access_unavailable" });
    expect(await staff.mutation(api.students.setFamilyLabel, first)).toMatchObject({ status: "accepted" });
    expect(await staff.mutation(api.students.setFamilyLabel, first)).toMatchObject({ status: "accepted" });
    expect(await staff.mutation(api.students.setFamilyLabel, { ...first, familyLabel: "Sam B" })).toMatchObject({ code: "label_changed" });
    for (const caller of [own, guardian]) {
      expect(await caller.query(api.tracking.myAssignments, {})).toMatchObject({
        assignments: [{ assignmentId, studentDisplayName: "Sam Example", familyLabel: "Sam A" }],
      });
    }
    expect(await stranger.query(api.tracking.myAssignments, {})).toMatchObject({ assignments: [] });
    await t.run(ctx => ctx.db.patch(assignmentId, { status: "revoked" }));
    expect(await guardian.query(api.tracking.myAssignments, {})).toMatchObject({ assignments: [] });
    expect(await staff.mutation(api.students.setFamilyLabel, { ...first, expectedFamilyLabelRevision: 1, familyLabel: " " }))
      .toMatchObject({ status: "accepted" });
    expect(await staff.mutation(api.students.setFamilyLabel, first)).toMatchObject({ code: "label_changed" });
    const saved = await t.run(ctx => ctx.db.get(studentId));
    expect(saved).not.toHaveProperty("familyLabel");
    expect(saved?.familyLabelRevision).toBe(2);
  });

  it("identifies one child's two directions separately from a same-name sibling", async () => {
    const { t, assignmentId, routeVersionId } = await setup();
    const ids = await t.run(async ctx => {
      const first = (await ctx.db.get(assignmentId))!;
      const morningRoute = await ctx.db.insert("routes", { label: "Same route label", direction: "to_school", createdAtMs: NOW });
      const homeRoute = await ctx.db.insert("routes", { label: "Same route label", direction: "from_school", createdAtMs: NOW });
      await ctx.db.patch(routeVersionId, { routeId: morningRoute });
      const homeVersion = await ctx.db.insert("routeVersions", { label: "Same route label", routeId: homeRoute, path: [] });
      const homeStop = await ctx.db.insert("stops", { routeVersionId: homeVersion, label: "Oak & Pine", latitude: 34, longitude: -83 });
      const afternoon = await ctx.db.insert("assignments", { studentId: first.studentId, routeVersionId: homeVersion, stopId: homeStop, status: "approved" });
      const sibling = await ctx.db.insert("students", { displayName: "Sam Example" });
      const guardian = (await ctx.db.query("users").withIndex("by_token", q => q.eq("tokenIdentifier", GUARDIAN)).unique())!;
      await ctx.db.insert("guardianLinks", { guardianUserId: guardian._id, studentId: sibling, status: "approved" });
      const siblingAssignment = await ctx.db.insert("assignments", { studentId: sibling, routeVersionId, stopId: first.stopId, status: "approved" });
      return { child: first.studentId, sibling, afternoon, siblingAssignment };
    });
    const r = await t.withIdentity({ tokenIdentifier: GUARDIAN }).query(api.tracking.myAssignments, {});
    expect(r.status).toBe("ready");
    if (r.status !== "ready") return;
    expect(r.assignments).toEqual(expect.arrayContaining([
      expect.objectContaining({ assignmentId, studentId: ids.child, direction: "to_school" }),
      expect.objectContaining({ assignmentId: ids.afternoon, studentId: ids.child, direction: "from_school" }),
      expect.objectContaining({ assignmentId: ids.siblingAssignment, studentId: ids.sibling, direction: "to_school" }),
    ]));
    expect(await t.withIdentity({ tokenIdentifier: STRANGER }).query(api.tracking.myAssignments, {})).toMatchObject({ assignments: [] });
  });

  it("leaves direction unknown for a legacy version without a stable route", async () => {
    const { t, assignmentId } = await setup();
    const r = await t.withIdentity({ tokenIdentifier: STUDENT }).query(api.tracking.myAssignments, {});
    if (r.status !== "ready") throw Error("Expected approved assignment");
    expect(r.assignments[0]).toMatchObject({ assignmentId, studentId: expect.any(String) });
    expect(r.assignments[0]).not.toHaveProperty("direction");
  });

  it("lists own and linked assignments, and nothing for a stranger", async () => {
    const { t, assignmentId } = await setup();
    const own = await t.withIdentity({ tokenIdentifier: STUDENT }).query(api.tracking.myAssignments, {});
    const linked = await t.withIdentity({ tokenIdentifier: GUARDIAN }).query(api.tracking.myAssignments, {});
    const none = await t.withIdentity({ tokenIdentifier: STRANGER }).query(api.tracking.myAssignments, {});
    expect(own).toMatchObject({ status: "ready", assignments: [{ assignmentId, relationship: "self" }] });
    expect(linked).toMatchObject({
      status: "ready",
      assignments: [{ assignmentId, relationship: "guardian", studentDisplayName: "Sam Example" }],
    });
    expect(none).toMatchObject({ status: "ready", assignments: [] });
  });

  it("omits revoked assignments", async () => {
    const { t } = await setup({ revoked: true });
    const r = await t.withIdentity({ tokenIdentifier: STUDENT }).query(api.tracking.myAssignments, {});
    expect(r).toMatchObject({ status: "ready", assignments: [] });
  });

  it("keeps an unprovisioned signed-in account out of tracking but allows its request history", async () => {
    const { t } = await setup();
    const newcomer = t.withIdentity({ tokenIdentifier: "test|new-family" });
    expect(await newcomer.query(api.tracking.myAssignments, {})).toMatchObject({
      status: "access_unavailable", reason: "not_permitted",
    });
    expect(await newcomer.query(api.enrollment.myRequests, {})).toMatchObject({ status: "ready", requests: [] });
    expect(await newcomer.query(api.guardianLinks.myRequests, {})).toMatchObject({ status: "ready", requests: [] });
  });

  it("denies a signed-out caller", async () => {
    const { t } = await setup();
    const r = await t.query(api.tracking.myAssignments, {});
    expect(r).toMatchObject({ status: "access_unavailable", reason: "unauthenticated" });
  });
});
