import { localDate, normalizeToken } from "@itssb/contracts";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sha256Hex } from "./lib/deviceAuth";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const SECRET = "a".repeat(64);
const GRANT = "g".repeat(64);
const STAFF = "test|roster-staff";

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const staff = await ctx.db.insert("users", { tokenIdentifier: STAFF, role: "staff", displayName: "Riley Example" });
    const driver = await ctx.db.insert("users", { tokenIdentifier: "test|roster-driver", role: "driver", displayName: "Dana Example" });
    const route = await ctx.db.insert("routeVersions", { label: "Fictional Morning", path: [] });
    const stop = await ctx.db.insert("stops", { routeVersionId: route, label: "Maple Court", latitude: 34.1, longitude: -83.9 });
    const assignments: Id<"assignments">[] = [];
    for (const displayName of ["Alex Example", "Blake Example", "Casey Example"]) {
      const studentId = await ctx.db.insert("students", { displayName });
      assignments.push(await ctx.db.insert("assignments", { studentId, routeVersionId: route, stopId: stop, status: "approved" }));
    }
    const device = await ctx.db.insert("devices", { label: "Fictional Pi", credentialHash: await sha256Hex(SECRET), revoked: false });
    await ctx.db.insert("driverGrants", {
      tokenHash: await sha256Hex(GRANT), deviceId: device, driverUserId: driver, routeVersionIds: [route],
      issuedAtMs: Date.now() - 60_000, expiresAtMs: Date.now() + 3_600_000, revoked: false,
    });
    const firstAssignment = assignments[0];
    if (!firstAssignment) throw new Error("Missing fixture assignment");
    return { staff, route, stop, device, assignments, firstAssignment };
  });
  const capturedAtMs = Date.now() - 1000;
  const start = {
    schemaVersion: 1, type: "startRun", requestId: "64869872-aaf9-4e4f-99df-621722bbac06", driverOperatingGrant: GRANT,
    routeVersionId: ids.route, serviceDate: localDate(capturedAtMs, "UTC"), serviceTimezone: "UTC", capturedAtMs,
  };
  const started = await post(t, start);
  expect(started.status).toBe(200);
  const runId = started.body.runId as Id<"runs">;
  const staffClient = t.withIdentity({ tokenIdentifier: STAFF });
  return { t, ...ids, start, runId, staffClient };
}

type T = Awaited<ReturnType<typeof setup>>["t"];
async function post(t: T, body: unknown) {
  const res = await t.fetch("/device/v1/trip-events", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as { runId?: string; error?: { code: string } } };
}

async function complete(s: Awaited<ReturnType<typeof setup>>) {
  expect(await s.staffClient.mutation(api.checkIns.staffRecord, {
    runId: s.runId, assignmentId: s.firstAssignment, status: "boarded",
  })).toMatchObject({ status: "accepted" });
  expect((await post(s.t, {
    schemaVersion: 1, type: "endRun", requestId: "9b1f3c2e-5d4a-4e6b-8c7d-0a1b2c3d4e5f", driverOperatingGrant: GRANT,
    runId: s.runId, capturedAtMs: Date.now(), lastRunSequence: null,
  })).status).toBe(200);
}

async function expectOriginal(s: Awaited<ReturnType<typeof setup>>) {
  const view = await s.staffClient.query(api.checkIns.runAttendance, { runId: s.runId });
  expect(view.status).toBe("ready");
  if (view.status !== "ready") throw new Error("Attendance unavailable");
  expect(view.students.map((row) => row.assignmentId).toSorted()).toEqual(s.assignments.toSorted());
  expect(view.students.map((row) => row.studentDisplayName)).toEqual(["Alex Example", "Blake Example", "Casey Example"]);
  expect(view.students.filter((row) => row.current === null)).toHaveLength(2);
  const recent = await s.staffClient.query(api.checkIns.recentRuns, {});
  expect(recent).toMatchObject({ status: "ready", runs: [{ assignedCount: 3, boardedCount: 1 }] });
}

describe("historical expected roster", () => {
  it("revoking all current assignments preserves the completed three-person manifest and one record", async () => {
    const s = await setup();
    await complete(s);
    for (const assignmentId of s.assignments) {
      expect(await s.staffClient.mutation(api.routes.removeAssignment, {
        requestId: `remove-${assignmentId}`, assignmentId, reason: "Fictional service change",
      })).toMatchObject({ status: "accepted" });
    }
    await expectOriginal(s);
  });

  it("records using an active student's replacement approval without changing the captured roster", async () => {
    const s = await setup();
    const before = await s.t.run((ctx) => ctx.db.query("runRoster").collect());
    expect(await s.staffClient.mutation(api.routes.removeAssignment, {
      requestId: "remove-for-reapproval", assignmentId: s.firstAssignment, reason: "Fictional reapproval",
    })).toMatchObject({ status: "accepted" });
    const replacement = await s.t.run(async (ctx) => {
      const original = await ctx.db.get(s.firstAssignment);
      if (!original) throw new Error("Missing fixture assignment");
      await ctx.db.patch(original.studentId, { displayName: "Alex Changed Later" });
      const stopId = await ctx.db.insert("stops", {
        routeVersionId: s.route, label: "Changed Stop", latitude: 34.11, longitude: -83.91,
      });
      return await ctx.db.insert("assignments", {
        studentId: original.studentId, routeVersionId: s.route, stopId, status: "approved",
        approvedByUserId: s.staff, approvedAtMs: Date.now(), seatLabel: "9Z", driverNote: "Changed note",
      });
    });
    const view = await s.staffClient.query(api.checkIns.runAttendance, { runId: s.runId });
    if (view.status !== "ready") throw new Error("Attendance unavailable");
    const student = view.students.find((row) => row.studentDisplayName === "Alex Example");
    expect(student).toMatchObject({
      assignmentId: replacement, stopLabel: "Maple Court", seatLabel: null, driverNote: null, current: null, history: [],
    });
    if (!student) throw new Error("Missing captured student");
    const args = { runId: s.runId, assignmentId: student.assignmentId, status: "boarded" as const };
    const result = await s.staffClient.mutation(api.checkIns.staffRecord, args);
    expect(result).toMatchObject({ status: "accepted", checkIn: { source: "staff_recorded", status: "boarded" } });
    if (result.status !== "accepted") throw new Error("Recording refused");
    expect(await s.staffClient.mutation(api.checkIns.staffRecord, args)).toMatchObject({
      status: "already_recorded", checkIn: result.checkIn,
    });
    expect(await s.staffClient.mutation(api.checkIns.staffRecord, { ...args, assignmentId: s.firstAssignment }))
      .toMatchObject({ status: "refused", code: "not_found" });
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect()))
      .toMatchObject([{ assignmentId: replacement }]);
    // A returned target is not authority: revoke it before the next mutation.
    expect(await s.staffClient.mutation(api.routes.removeAssignment, {
      requestId: "remove-reapproval-again", assignmentId: replacement, reason: "Fictional withdrawal",
    })).toMatchObject({ status: "accepted" });
    expect(await s.staffClient.mutation(api.checkIns.staffRecord, args)).toMatchObject({ status: "refused", code: "not_found" });
    expect((await post(s.t, {
      schemaVersion: 1, type: "endRun", requestId: "9b1f3c2e-5d4a-4e6b-8c7d-0a1b2c3d4e5f", driverOperatingGrant: GRANT,
      runId: s.runId, capturedAtMs: Date.now(), lastRunSequence: null,
    })).status).toBe(200);
    await expectOriginal(s);
    expect(await s.t.run((ctx) => ctx.db.query("runRoster").collect())).toEqual(before);
    const completed = await s.staffClient.query(api.checkIns.runAttendance, { runId: s.runId });
    expect(completed).toMatchObject({ students: [{
      assignmentId: s.firstAssignment, studentDisplayName: "Alex Example", stopLabel: "Maple Court",
      seatLabel: null, driverNote: null, current: result.checkIn,
    }, {}, {}] });
  });

  it.each([false, true])("refuses a captured student's recording without current same-route approval (other route: %s)", async (otherRoute) => {
    const s = await setup();
    await s.staffClient.mutation(api.routes.removeAssignment, {
      requestId: "remove-no-current-approval", assignmentId: s.firstAssignment, reason: "Fictional withdrawal",
    });
    const otherAssignment = otherRoute ? await s.t.run(async (ctx) => {
      const original = await ctx.db.get(s.firstAssignment);
      if (!original) throw new Error("Missing fixture assignment");
      const routeVersionId = await ctx.db.insert("routeVersions", { label: "Fictional Other Route", path: [] });
      const stopId = await ctx.db.insert("stops", { routeVersionId, label: "Other Stop", latitude: 34.2, longitude: -83.8 });
      return await ctx.db.insert("assignments", { studentId: original.studentId, routeVersionId, stopId, status: "approved" });
    }) : null;
    const view = await s.staffClient.query(api.checkIns.runAttendance, { runId: s.runId });
    if (view.status !== "ready") throw new Error("Attendance unavailable");
    const student = view.students.find((row) => row.assignmentId === s.firstAssignment);
    expect(student).toMatchObject({ studentDisplayName: "Alex Example", current: null });
    if (!student) throw new Error("Missing captured student");
    for (const assignmentId of [student.assignmentId, ...(otherAssignment ? [otherAssignment] : [])]) {
      expect(await s.staffClient.mutation(api.checkIns.staffRecord, { runId: s.runId, assignmentId, status: "boarded" }))
        .toMatchObject({ status: "refused", code: "not_found" });
    }
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect())).toHaveLength(0);
    expect(await s.staffClient.query(api.checkIns.recentRuns, {})).toMatchObject({
      runs: [{ expectedRosterAvailable: true, assignedCount: 3, boardedCount: 0 }],
    });
  });

  it("later enrollment does not add a no-record student to a completed trip", async () => {
    expect.hasAssertions();
    const s = await setup();
    await complete(s);
    await s.t.run(async (ctx) => {
      const studentId = await ctx.db.insert("students", { displayName: "Drew Later" });
      await ctx.db.insert("assignments", {
        studentId, routeVersionId: s.route, stopId: s.stop, status: "approved", approvedAtMs: Date.now(), approvedByUserId: s.staff,
      });
    });
    await expectOriginal(s);
  });

  it("exact start retries after completion neither recapture membership nor change saved labels", async () => {
    const s = await setup();
    const before = await s.t.run(async (ctx) => ({
      run: await ctx.db.get(s.runId), roster: await ctx.db.query("runRoster").collect(),
    }));
    await complete(s);
    await s.t.run(async (ctx) => {
      const assignment = await ctx.db.get(s.firstAssignment);
      if (!assignment) throw new Error("Missing fixture assignment");
      await ctx.db.patch(assignment.studentId, { displayName: "Changed Later" });
      await ctx.db.patch(s.stop, { label: "Changed Stop" });
      await ctx.db.patch(assignment._id, { seatLabel: "9Z", driverNote: "Changed later" });
      const studentId = await ctx.db.insert("students", { displayName: "Drew Later" });
      await ctx.db.insert("assignments", { studentId, routeVersionId: s.route, stopId: s.stop, status: "approved" });
    });
    expect((await post(s.t, s.start)).body).toMatchObject({ runId: s.runId, state: "active" });
    expect(await s.t.run((ctx) => ctx.db.query("runRoster").collect())).toEqual(before.roster);
    expect((await s.t.run((ctx) => ctx.db.get(s.runId)))?.rosterCapturedAtMs).toBe(before.run?.rosterCapturedAtMs);
    await expectOriginal(s);
    const view = await s.staffClient.query(api.checkIns.runAttendance, { runId: s.runId });
    expect(view).toMatchObject({ students: [
      { studentDisplayName: "Alex Example", stopLabel: "Maple Court", seatLabel: null, driverNote: null },
      { studentDisplayName: "Blake Example", stopLabel: "Maple Court" },
      { studentDisplayName: "Casey Example", stopLabel: "Maple Court" },
    ] });
  });

  it("a captured empty roster stays empty and differs from missing legacy history", async () => {
    const s = await setup();
    await complete(s);
    for (const assignmentId of s.assignments) {
      await s.staffClient.mutation(api.routes.removeAssignment, { requestId: `remove-${assignmentId}`, assignmentId, reason: "Fictional service change" });
    }
    const next = await post(s.t, { ...s.start, requestId: "64869872-aaf9-4e4f-99df-621722bbac07", capturedAtMs: Date.now() });
    expect(next.status).toBe(200);
    expect(await s.staffClient.query(api.checkIns.runAttendance, { runId: next.body.runId as string })).toMatchObject({ status: "ready", expectedRosterAvailable: true, students: [] });
    expect(await s.staffClient.query(api.checkIns.recentRuns, {})).toMatchObject({ runs: [
      { runId: next.body.runId, expectedRosterAvailable: true, assignedCount: 0, boardedCount: 0 },
      { runId: s.runId, assignedCount: 3, boardedCount: 1 },
    ] });
  });

  it("mixes legacy and captured trips without masking known counts or legacy event provenance", async () => {
    const s = await setup();
    await complete(s);
    const legacy = await s.t.run(async (ctx) => {
      const runId = await ctx.db.insert("runs", {
        deviceId: s.device, routeVersionId: s.route, state: "completed", startRequestId: "fictional-legacy",
        startedAtMs: Date.now() - 86_400_000, endedAtMs: Date.now() - 80_000_000,
      });
      const assignment = await ctx.db.get(s.firstAssignment);
      if (!assignment) throw new Error("Missing fixture assignment");
      const claim = await ctx.db.insert("checkIns", {
        runId, studentId: assignment.studentId, assignmentId: assignment._id, phase: "boarding",
        status: "boarded", source: "student_qr_claim", recordedByUserId: s.staff,
        recordedAtMs: 1000, receivedAtMs: 2000,
      });
      await ctx.db.insert("checkIns", {
        runId, studentId: assignment.studentId, assignmentId: assignment._id, phase: "boarding",
        status: "not_boarded", source: "staff_correction", recordedByUserId: s.staff,
        correctsCheckInId: claim, reason: "Fictional mistaken scan", recordedAtMs: 3000, receivedAtMs: 4000,
      });
      return runId;
    });
    const before = await s.t.run((ctx) => ctx.db.query("runRoster").collect());
    const view = await s.staffClient.query(api.checkIns.runAttendance, { runId: legacy });
    expect(view).toMatchObject({ status: "ready", expectedRosterAvailable: false, students: [{
      assignmentId: s.firstAssignment,
      current: { source: "staff_correction", status: "not_boarded", recordedAtMs: 3000, receivedAtMs: 4000 },
      history: [
        { source: "student_qr_claim", recordedAtMs: 1000, receivedAtMs: 2000 },
        { source: "staff_correction", recordedAtMs: 3000, receivedAtMs: 4000, reason: "Fictional mistaken scan" },
      ],
    }] });
    if (view.status !== "ready") throw new Error("Legacy trip unavailable");
    expect(view.students).toHaveLength(1);
    const recent = await s.staffClient.query(api.checkIns.recentRuns, {});
    expect(recent).toMatchObject({ status: "ready", runs: [
      { runId: legacy, expectedRosterAvailable: false, assignedCount: 0, boardedCount: 0 },
      { runId: s.runId, expectedRosterAvailable: true, assignedCount: 3, boardedCount: 1 },
    ] });
    expect(await s.t.run((ctx) => ctx.db.query("runRoster").collect())).toEqual(before);
    expect((await s.t.run((ctx) => ctx.db.get(legacy)))?.rosterCapturedAtMs).toBeUndefined();
  });

  it("roster snapshots grant no family or driver access, including on legacy trips", async () => {
    const s = await setup();
    const family = await s.t.run((ctx) => ctx.db.insert("users", { tokenIdentifier: "test|roster-family", role: "family", displayName: "Pat Example" }));
    const legacy = await s.t.run((ctx) => ctx.db.insert("runs", {
      deviceId: s.device, routeVersionId: s.route, state: "completed", startRequestId: "fictional-legacy",
    }));
    for (const client of [s.t, s.t.withIdentity({ tokenIdentifier: "test|roster-family" }), s.t.withIdentity({ tokenIdentifier: "test|roster-driver" })]) {
      for (const runId of [s.runId, legacy]) {
        const view = await client.query(api.checkIns.runAttendance, { runId });
        expect(view.status).toBe("access_unavailable");
        expect(view).not.toHaveProperty("students");
      }
      expect((await client.query(api.checkIns.recentRuns, {})).status).toBe("access_unavailable");
      expect((await client.mutation(api.checkIns.staffRecord, { runId: s.runId, assignmentId: s.firstAssignment, status: "boarded" })).status).toBe("access_unavailable");
    }
    // A historical manifest must not restore live tracking after revocation.
    await s.t.run(async (ctx) => {
      const assignment = await ctx.db.get(s.firstAssignment);
      if (!assignment) throw new Error("Missing fixture assignment");
      await ctx.db.patch(assignment.studentId, { userId: family });
    });
    await s.staffClient.mutation(api.routes.removeAssignment, { requestId: "remove-roster-0001", assignmentId: s.firstAssignment, reason: "Fictional service change" });
    const familyClient = s.t.withIdentity({ tokenIdentifier: "test|roster-family" });
    expect(await familyClient.query(api.checkIns.forAssignment, { assignmentId: s.firstAssignment })).toMatchObject({ status: "access_unavailable" });
    expect(await familyClient.query(api.tracking.myAssignments, {})).toMatchObject({ assignments: [] });
  });

  it("keeps student claims, driver entries, correction history, event times and no record distinct", async () => {
    const s = await setup();
    const token = "AAAA-BBBB-CCCC-DDDD-EEEE";
    await s.t.run(async (ctx) => {
      const assignment = await ctx.db.get(s.firstAssignment);
      if (!assignment) throw new Error("Missing fixture assignment");
      const userId = await ctx.db.insert("users", { tokenIdentifier: "test|roster-student", role: "family", displayName: "Alex Example" });
      await ctx.db.patch(assignment.studentId, { userId });
      await ctx.db.insert("scopedTokens", {
        tokenHash: await sha256Hex(normalizeToken(token) as string), purpose: "trip_check_in", runId: s.runId,
        issuedAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 600_000, revoked: false, singleUse: false,
      });
    });
    const claim = await s.t.withIdentity({ tokenIdentifier: "test|roster-student" }).mutation(api.checkIns.record, {
      requestId: "claim-roster-0001", token, runId: s.runId,
    });
    expect(claim.status).toBe("accepted");
    if (claim.status !== "accepted") throw new Error("Missing fixture claim");
    const driverAtMs = Date.now() - 500;
    const secondAssignment = s.assignments[1];
    if (!secondAssignment) throw new Error("Missing fixture assignment");
    const driverAction = async (body: unknown) => {
      const response = await s.t.fetch("/device/v1/roster-actions", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` }, body: JSON.stringify(body),
      });
      expect(response.status).toBe(200);
      return await response.json();
    };
    expect(await driverAction({
      schemaVersion: 1, type: "recordAttendance", requestId: "driver-roster-0001", driverOperatingGrant: GRANT,
      runId: s.runId, assignmentId: secondAssignment, status: "boarded", capturedAtMs: driverAtMs,
    })).toMatchObject({ status: "accepted", checkIn: { source: "staff_recorded", recordedAtMs: driverAtMs } });
    const correctedAtMs = Date.now();
    const correction = await driverAction({
      schemaVersion: 1, type: "correctAttendance", requestId: "correct-roster-0001", driverOperatingGrant: GRANT,
      runId: s.runId, assignmentId: s.firstAssignment, status: "not_boarded", capturedAtMs: correctedAtMs,
      correctsCheckInId: claim.checkIn.checkInId, reason: "Fictional mistaken scan",
    });
    expect(correction).toMatchObject({ status: "accepted", checkIn: { source: "staff_correction", recordedAtMs: correctedAtMs } });
    expect((await post(s.t, {
      schemaVersion: 1, type: "endRun", requestId: "9b1f3c2e-5d4a-4e6b-8c7d-0a1b2c3d4e5f", driverOperatingGrant: GRANT,
      runId: s.runId, capturedAtMs: Date.now(), lastRunSequence: null,
    })).status).toBe(200);
    const view = await s.staffClient.query(api.checkIns.runAttendance, { runId: s.runId });
    expect(view.status).toBe("ready");
    if (view.status !== "ready") throw new Error("Missing fixture attendance");
    expect(view.students[0]).toMatchObject({
      current: correction.checkIn,
      history: [
        { ...claim.checkIn, recordedByName: "Alex Example", reason: null },
        { ...correction.checkIn, recordedByName: "Dana Example", reason: "Fictional mistaken scan" },
      ],
    });
    expect(view.students[1]).toMatchObject({ current: { source: "staff_recorded", recordedAtMs: driverAtMs } });
    expect(view.students[2]).toMatchObject({ current: null, history: [] });
    expect(await s.staffClient.query(api.checkIns.recentRuns, {})).toMatchObject({ runs: [{ assignedCount: 3, boardedCount: 1 }] });
    expect(await s.t.run((ctx) => ctx.db.query("runRoster").collect())).toHaveLength(3);
  });

  it("preserves a historical amendment when a legacy Pi uploads a pre-close correction with an ahead clock", async () => {
    const s = await setup();
    const first = await s.staffClient.mutation(api.checkIns.staffRecord, {
      runId: s.runId, assignmentId: s.firstAssignment, status: "boarded",
    });
    if (first.status !== "accepted" || !first.checkIn) throw new Error("Initial record refused");
    const busEndAtMs = Date.now() + 30_000;
    expect((await post(s.t, {
      schemaVersion: 1, type: "endRun", requestId: "9b1f3c2e-5d4a-4e6b-8c7d-0a1b2c3d4e5f",
      driverOperatingGrant: GRANT, runId: s.runId, capturedAtMs: busEndAtMs, lastRunSequence: null,
    })).status).toBe(200);
    const amendment = await s.staffClient.mutation(api.checkIns.staffCorrect, {
      requestId: "fictional-before-late-upload", runId: s.runId, assignmentId: s.firstAssignment,
      historicalAmendment: true, correctsCheckInId: first.checkIn.checkInId,
      status: "not_boarded", reason: "Confirmed with the transport office",
    });
    if (amendment.status !== "accepted") throw new Error("Amendment refused");
    const capturedAtMs = busEndAtMs - 5_000;
    expect(capturedAtMs).toBeGreaterThan(amendment.checkIn.recordedAtMs);
    const command = {
      schemaVersion: 1, type: "correctAttendance", requestId: "fictional-late-pi-correction", driverOperatingGrant: GRANT,
      runId: s.runId, assignmentId: s.firstAssignment, correctsCheckInId: first.checkIn.checkInId,
      status: "boarded", reason: "Queued before close", capturedAtMs,
    };
    for (const attempt of [command, command]) {
      const response = await s.t.fetch("/device/v1/roster-actions", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}`,
        }, body: JSON.stringify(attempt),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ status: "superseded", checkIn: amendment.checkIn });
    }
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect())).toHaveLength(2);
    expect(await s.staffClient.query(api.checkIns.runAttendance, { runId: s.runId })).toMatchObject({
      students: [{ current: amendment.checkIn }, { current: null }, { current: null }],
    });
  });

  it("keeps an authorized later rider's event without adding them to the expected count", async () => {
    const s = await setup();
    const assignmentId = await s.t.run(async (ctx) => {
      const studentId = await ctx.db.insert("students", { displayName: "Drew Later" });
      return await ctx.db.insert("assignments", { studentId, routeVersionId: s.route, stopId: s.stop, status: "approved" });
    });
    expect(await s.staffClient.mutation(api.checkIns.staffRecord, { runId: s.runId, assignmentId, status: "boarded" })).toMatchObject({ status: "accepted" });
    await complete(s);
    const view = await s.staffClient.query(api.checkIns.runAttendance, { runId: s.runId });
    expect(view.status).toBe("ready");
    if (view.status !== "ready") throw new Error("Missing fixture attendance");
    expect(view.students).toHaveLength(4);
    expect(view.students.find((row) => row.assignmentId === assignmentId)).toMatchObject({
      studentDisplayName: "Drew Later", current: { source: "staff_recorded", status: "boarded" },
    });
    expect(await s.staffClient.query(api.checkIns.recentRuns, {})).toMatchObject({ runs: [{ assignedCount: 3, boardedCount: 2 }] });
    expect(await s.t.run((ctx) => ctx.db.query("runRoster").collect())).toHaveLength(3);
  });

});
