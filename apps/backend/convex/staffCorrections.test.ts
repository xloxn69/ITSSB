import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { captureRunRoster } from "./lib/attendance";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const staff = await ctx.db.insert("users", { tokenIdentifier: "test|office", role: "staff", displayName: "Riley Example" });
    const family = await ctx.db.insert("users", { tokenIdentifier: "test|family", role: "family", displayName: "Pat Example" });
    const route = await ctx.db.insert("routeVersions", { label: "Fictional Morning", path: [] });
    const otherRoute = await ctx.db.insert("routeVersions", { label: "Fictional Afternoon", path: [] });
    const stop = await ctx.db.insert("stops", { routeVersionId: route, label: "Maple Court", latitude: 34.1, longitude: -83.9 });
    const student = await ctx.db.insert("students", { displayName: "Alex Example" });
    const assignment = await ctx.db.insert("assignments", { studentId: student, routeVersionId: route, stopId: stop, status: "approved" });
    await ctx.db.insert("guardianLinks", { guardianUserId: family, studentId: student, status: "approved" });
    const device = await ctx.db.insert("devices", { label: "Fictional Bus", credentialHash: "fictional", revoked: false });
    const run = await ctx.db.insert("runs", { deviceId: device, routeVersionId: route, state: "active", startRequestId: "fictional-start-request", startedAtMs: Date.now() - 60000 });
    await captureRunRoster(ctx, run, route, Date.now());
    return { staff, family, route, otherRoute, stop, student, assignment, run };
  });
  const office = t.withIdentity({ tokenIdentifier: "test|office" });
  const original = await office.mutation(api.checkIns.staffRecord, { runId: ids.run, assignmentId: ids.assignment, status: "boarded" });
  if (original.status !== "accepted" || !original.checkIn) throw new Error("Fixture recording failed");
  const command = {
    requestId: "office-correction-0001", runId: ids.run, assignmentId: ids.assignment,
    correctsCheckInId: original.checkIn.checkInId, status: "not_boarded" as const, reason: "Selected the wrong student.",
  };
  return { t, ...ids, office, command, original: original.checkIn };
}

describe("office append-only attendance correction", () => {
  it("repairs a mistake, preserves the original and frozen roster, and updates authorized family reads", async () => {
    const s = await setup();
    const before = await s.t.run(async (ctx) => ({ original: await ctx.db.get(s.original.checkInId as Id<"checkIns">), roster: await ctx.db.query("runRoster").collect() }));
    const result = await s.office.mutation(api.checkIns.staffCorrect, s.command);
    expect(result).toMatchObject({ status: "accepted", requestId: s.command.requestId, checkIn: { status: "not_boarded", source: "staff_correction" } });
    const rows = await s.t.run((ctx) => ctx.db.query("checkIns").collect());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(before.original);
    expect(rows[1]).toMatchObject({ correctsCheckInId: s.original.checkInId, reason: s.command.reason, recordedByUserId: s.staff });
    expect(rows[1]?.recordedAtMs).toBeGreaterThanOrEqual(s.original.recordedAtMs);
    expect(await s.t.run((ctx) => ctx.db.query("runRoster").collect())).toEqual(before.roster);
    expect(await s.t.withIdentity({ tokenIdentifier: "test|family" }).query(api.checkIns.forAssignment, { assignmentId: s.assignment }))
      .toMatchObject({ status: "ready", checkIn: { status: "not_boarded", source: "staff_correction" } });
    const view = await s.office.query(api.checkIns.runAttendance, { runId: s.run });
    expect(view).toMatchObject({ students: [{ history: [
      { checkInId: s.original.checkInId, recordedByName: "Riley Example" },
      { source: "staff_correction", recordedByName: "Riley Example", reason: s.command.reason },
    ] }] });
    expect(await s.office.query(api.checkIns.recentRuns, {})).toMatchObject({ runs: [{ assignedCount: 1, boardedCount: 0 }] });
  });

  it("reconciles a lost answer exactly, even after another correction or trip end, without another row or audit", async () => {
    const s = await setup();
    const first = await s.office.mutation(api.checkIns.staffCorrect, s.command);
    if (first.status !== "accepted") throw new Error("Correction refused");
    await s.office.mutation(api.checkIns.staffCorrect, { ...s.command, requestId: "office-correction-0002", correctsCheckInId: first.checkIn.checkInId, status: "boarded" });
    await s.t.run((ctx) => ctx.db.patch(s.run, { state: "completed" }));
    const replay = await s.office.mutation(api.checkIns.staffCorrect, s.command);
    expect(replay).toMatchObject({ status: "accepted", checkIn: first.checkIn, requestId: first.requestId });
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect())).toHaveLength(3);
    const audit = await s.t.run((ctx) => ctx.db.query("auditLog").collect());
    expect(audit.filter((row) => row.action === "checkIn.correct")).toHaveLength(2);
  });

  it("one exact command accepts once under concurrent retries; two competing targets cannot both append", async () => {
    const s = await setup();
    const [one, retry] = await Promise.all([s.office.mutation(api.checkIns.staffCorrect, s.command), s.office.mutation(api.checkIns.staffCorrect, s.command)]);
    expect(one).toMatchObject({ status: "accepted" });
    expect(retry).toMatchObject({ status: "accepted", checkIn: one.status === "accepted" ? one.checkIn : null });
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect())).toHaveLength(2);
    expect(await s.office.mutation(api.checkIns.staffCorrect, { ...s.command, requestId: "competing-command-0001" }))
      .toMatchObject({ status: "refused", code: "correction_target_invalid" });
  });

  it("serializes competing corrections from two authorized staff against the same target", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.insert("users", { tokenIdentifier: "test|second-office", role: "staff", displayName: "Morgan Example" }));
    const other = s.t.withIdentity({ tokenIdentifier: "test|second-office" });
    const results = await Promise.all([
      s.office.mutation(api.checkIns.staffCorrect, s.command),
      other.mutation(api.checkIns.staffCorrect, { ...s.command, reason: "Checked with the office." }),
    ]);
    expect(results.filter((result) => result.status === "accepted")).toHaveLength(1);
    expect(results.filter((result) => result.status === "refused")).toMatchObject([{ code: "correction_target_invalid" }]);
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect())).toHaveLength(2);
  });

  it.each(["reason", "status", "correctsCheckInId", "assignmentId", "runId"] as const)("rejects changed %s under an accepted command identity", async (key) => {
    const s = await setup();
    await s.office.mutation(api.checkIns.staffCorrect, s.command);
    const changed = { ...s.command, [key]: key === "status" ? "boarded" : "changed-value" };
    expect(await s.office.mutation(api.checkIns.staffCorrect, changed)).toMatchObject({ status: "refused", code: "request_id_conflict" });
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect())).toHaveLength(2);
  });

  it("binds refused payloads too, retains the required reason, and rejects invalid identities", async () => {
    const s = await setup();
    const blank = { ...s.command, reason: "   " };
    expect(await s.office.mutation(api.checkIns.staffCorrect, blank)).toMatchObject({ status: "refused", code: "reason_required" });
    expect(await s.office.mutation(api.checkIns.staffCorrect, s.command)).toMatchObject({ status: "refused", code: "request_id_conflict" });
    expect(await s.office.mutation(api.checkIns.staffCorrect, { ...s.command, requestId: "bad" })).toMatchObject({ status: "refused", code: "invalid_request" });
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect())).toHaveLength(1);
  });

  it.each(["scheduled", "completed", "cancelled"] as const)("refuses a new correction on a %s trip", async (state) => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.run, { state }));
    expect(await s.office.mutation(api.checkIns.staffCorrect, s.command)).toMatchObject({ status: "refused", code: "run_not_active" });
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect())).toHaveLength(1);
  });

  it("checks staff access on new commands and receipts and does not expose family data", async () => {
    const s = await setup();
    for (const client of [s.t, s.t.withIdentity({ tokenIdentifier: "test|family" })]) {
      expect(await client.mutation(api.checkIns.staffCorrect, s.command)).toMatchObject({ status: "access_unavailable" });
    }
    await s.office.mutation(api.checkIns.staffCorrect, s.command);
    await s.t.run((ctx) => ctx.db.patch(s.staff, { role: "family" }));
    expect(await s.office.mutation(api.checkIns.staffCorrect, s.command)).toMatchObject({ status: "access_unavailable" });
    expect(await s.t.withIdentity({ tokenIdentifier: "test|stranger" }).query(api.checkIns.forAssignment, { assignmentId: s.assignment }))
      .toMatchObject({ status: "access_unavailable" });
  });

  it.each(["revoked", "wrong_route"])("requires current same-route approval (%s), including on replay", async (scenario) => {
    const s = await setup();
    await s.office.mutation(api.checkIns.staffCorrect, s.command);
    await s.t.run((ctx) => ctx.db.patch(s.assignment, scenario === "wrong_route" ? { routeVersionId: s.otherRoute } : { status: "revoked" }));
    expect(await s.office.mutation(api.checkIns.staffCorrect, s.command)).toMatchObject({ status: "refused", code: "not_found" });
    expect(await s.office.mutation(api.checkIns.staffCorrect, { ...s.command, requestId: "new-command-without-access" })).toMatchObject({ status: "refused", code: "not_found" });
  });

  it("uses a reapproved same-route assignment while preserving original assignment and snapshot labels", async () => {
    const s = await setup();
    const replacement = await s.t.run(async (ctx) => {
      await ctx.db.patch(s.assignment, { status: "revoked" });
      await ctx.db.patch(s.student, { displayName: "Changed Later" });
      await ctx.db.patch(s.stop, { label: "Changed Later Stop" });
      return await ctx.db.insert("assignments", { studentId: s.student, routeVersionId: s.route, stopId: s.stop, status: "approved", seatLabel: "9Z" });
    });
    expect(await s.office.mutation(api.checkIns.staffCorrect, { ...s.command, assignmentId: replacement })).toMatchObject({ status: "accepted" });
    expect(await s.office.query(api.checkIns.runAttendance, { runId: s.run })).toMatchObject({ students: [{
      assignmentId: replacement, studentDisplayName: "Alex Example", stopLabel: "Maple Court", seatLabel: null,
    }] });
    expect(await s.t.run((ctx) => ctx.db.get(s.original.checkInId as Id<"checkIns">))).toMatchObject({ assignmentId: s.assignment, source: "staff_recorded" });
  });

  it.each(["child", "run"])("refuses targets belonging to a different %s", async (kind) => {
    const s = await setup();
    const target = await s.t.run(async (ctx) => {
      const other = await ctx.db.insert("students", { displayName: "Blake Example" });
      const otherRun = await ctx.db.insert("runs", { deviceId: (await ctx.db.get(s.run))!.deviceId, routeVersionId: s.route, state: "active", startRequestId: "other-run-start" });
      return await ctx.db.insert("checkIns", { runId: kind === "run" ? otherRun : s.run, studentId: kind === "child" ? other : s.student, assignmentId: s.assignment, phase: "boarding", status: "boarded", source: "staff_recorded", recordedByUserId: s.staff, recordedAtMs: Date.now(), receivedAtMs: Date.now() });
    });
    expect(await s.office.mutation(api.checkIns.staffCorrect, { ...s.command, correctsCheckInId: target })).toMatchObject({ status: "refused", code: "correction_target_invalid" });
  });
});

describe("completed-trip attendance amendments", () => {
  const historicalAmendment = true as const;

  it("preserves the original and closed run, while authorized family sees both event times", async () => {
    const s = await setup();
    const endedAtMs = Date.now() - 1_000;
    const originalRecordedAtMs = endedAtMs - 1_000;
    await s.t.run(async (ctx) => {
      await ctx.db.patch(s.run, { state: "completed", endedAtMs });
      await ctx.db.patch(s.original.checkInId as Id<"checkIns">, { recordedAtMs: originalRecordedAtMs });
    });
    const before = await s.t.run(async (ctx) => ({
      run: await ctx.db.get(s.run), roster: await ctx.db.query("runRoster").collect(),
      original: await ctx.db.get(s.original.checkInId as Id<"checkIns">),
    }));
    const command = { ...s.command, historicalAmendment };
    const answer = await s.office.mutation(api.checkIns.staffCorrect, command);
    if (answer.status !== "accepted") throw new Error("Historical amendment refused");
    expect(answer.checkIn).toMatchObject({
      originalRecordedAtMs, source: "staff_correction", status: "not_boarded",
    });
    const guardian = s.t.withIdentity({ tokenIdentifier: "test|family" });
    expect(answer.checkIn.recordedAtMs).toBeGreaterThan(endedAtMs);
    const family = await guardian.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment });
    expect(family).toMatchObject({ receipts: [{ runId: s.run, state: "completed", checkIn: answer.checkIn }] });
    if (family.status !== "ready") throw new Error("Authorized receipt denied");
    expect(family.receipts[0]?.checkIn).not.toHaveProperty("reason");
    expect(family.receipts[0]?.checkIn).not.toHaveProperty("recordedByUserId");
    expect(await s.office.query(api.checkIns.runAttendance, { runId: s.run })).toMatchObject({
      students: [{ current: answer.checkIn, history: [
        { checkInId: s.original.checkInId },
        { checkInId: answer.checkIn.checkInId, reason: s.command.reason, recordedByName: "Riley Example" },
      ] }],
    });
    const after = await s.t.run(async (ctx) => ({
      run: await ctx.db.get(s.run), roster: await ctx.db.query("runRoster").collect(),
      original: await ctx.db.get(s.original.checkInId as Id<"checkIns">),
    }));
    expect(after).toEqual(before);
    expect(await s.office.mutation(api.checkIns.staffCorrect, command)).toMatchObject({ checkIn: answer.checkIn });
    expect(await s.office.mutation(api.checkIns.staffCorrect, s.command)).toMatchObject({ code: "request_id_conflict" });
    expect(await s.office.mutation(api.checkIns.staffCorrect, { ...command, requestId: "fictional-stale-target" }))
      .toMatchObject({ code: "correction_target_invalid" });
    const audit = await s.t.run((ctx) => ctx.db.query("auditLog").collect());
    expect(audit.filter((row) => row.action === "checkIn.amend")).toHaveLength(1);
    expect(await s.t.run((ctx) => ctx.db.query("checkIns").collect())).toHaveLength(2);
  });

  it.each(["active", "scheduled", "cancelled"] as const)("refuses to amend a %s trip", async (state) => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.run, { state }));
    expect(await s.office.mutation(api.checkIns.staffCorrect, { ...s.command, historicalAmendment }))
      .toMatchObject({ status: "refused", code: "run_not_active" });
  });

  it("preserves the captured roster identity when the record used a replacement approval", async () => {
    const s = await setup();
    const replacement = await s.t.run(async (ctx) => {
      await ctx.db.patch(s.assignment, { status: "revoked" });
      return await ctx.db.insert("assignments", {
        studentId: s.student, routeVersionId: s.route, stopId: s.stop, status: "approved",
      });
    });
    const live = await s.office.mutation(api.checkIns.staffCorrect, { ...s.command, assignmentId: replacement });
    if (live.status !== "accepted") throw new Error("Live correction refused");
    await s.t.run((ctx) => ctx.db.patch(s.run, { state: "completed" }));
    expect(await s.office.query(api.checkIns.runAttendance, { runId: s.run })).toMatchObject({
      students: [{ assignmentId: s.assignment, amendmentAssignmentId: replacement, current: live.checkIn }],
    });
    const command = {
      ...s.command, assignmentId: replacement, requestId: "fictional-replacement-amend",
      correctsCheckInId: live.checkIn.checkInId,
      status: "boarded" as const, historicalAmendment,
    };
    const answer = await s.office.mutation(api.checkIns.staffCorrect, command);
    if (answer.status !== "accepted") throw new Error("Historical amendment refused");
    expect(answer.checkIn.originalRecordedAtMs).toBe(live.checkIn.recordedAtMs);
    expect(await s.t.run((ctx) => ctx.db.get(answer.checkIn.checkInId as Id<"checkIns">)))
      .toMatchObject({ assignmentId: replacement, correctsCheckInId: live.checkIn.checkInId });
    expect(await s.office.mutation(api.checkIns.staffCorrect, command)).toMatchObject({ checkIn: answer.checkIn });
  });

  it("amends and replays the historical record after the assignment moves to a route revision", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.run, { state: "completed" }));
    const command = { ...s.command, historicalAmendment };
    const first = await s.office.mutation(api.checkIns.staffCorrect, command);
    if (first.status !== "accepted") throw new Error("Historical amendment refused");

    await s.t.run(async (ctx) => {
      const newStop = await ctx.db.insert("stops", {
        routeVersionId: s.otherRoute, label: "Fictional new stop", latitude: 34.101, longitude: -83.9,
      });
      await ctx.db.patch(s.assignment, { routeVersionId: s.otherRoute, stopId: newStop });
      await ctx.db.insert("assignmentMigrations", {
        assignmentId: s.assignment, studentId: s.student, fromRouteVersionId: s.route, fromStopId: s.stop,
        newRouteVersionId: s.otherRoute, toStopId: newStop, action: "moved", byUserId: s.staff, atMs: Date.now(),
      });
    });
    expect(await s.office.mutation(api.checkIns.staffCorrect, command)).toMatchObject({ checkIn: first.checkIn });
    const second = await s.office.mutation(api.checkIns.staffCorrect, {
      ...command, requestId: "fictional-amend-after-move", correctsCheckInId: first.checkIn.checkInId, status: "boarded",
    });
    expect(second).toMatchObject({ status: "accepted" });
    expect(await s.t.withIdentity({ tokenIdentifier: "test|family" }).query(api.checkIns.receiptsForAssignment, {
      assignmentId: s.assignment,
    })).toMatchObject({ receipts: [{ runId: s.run, checkIn: { status: "boarded", originalRecordedAtMs: s.original.recordedAtMs } }] });
  });

  it("requires active staff and the record's saved assignment even after reenrollment", async () => {
    const s = await setup();
    const replacement = await s.t.run(async (ctx) => {
      await ctx.db.patch(s.run, { state: "completed" });
      await ctx.db.patch(s.assignment, { status: "revoked" });
      return await ctx.db.insert("assignments", {
        studentId: s.student, routeVersionId: s.route, stopId: s.stop, status: "approved",
      });
    });
    const command = { ...s.command, historicalAmendment };
    const guardian = s.t.withIdentity({ tokenIdentifier: "test|family" });
    expect(await guardian.mutation(api.checkIns.staffCorrect, command)).toMatchObject({ status: "access_unavailable" });
    expect(await s.office.mutation(api.checkIns.staffCorrect, { ...command, assignmentId: replacement, requestId: "fictional-wrong-assignment" }))
      .toMatchObject({ status: "refused", code: "correction_target_invalid" });
    expect(await s.office.mutation(api.checkIns.staffCorrect, command)).toMatchObject({ status: "accepted" });
    expect(await guardian.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment })).toMatchObject({ status: "access_unavailable" });
    expect(await guardian.query(api.checkIns.receiptsForAssignment, { assignmentId: replacement })).toMatchObject({ receipts: [] });
    await s.t.run((ctx) => ctx.db.patch(s.staff, { role: "family" }));
    expect(await s.office.mutation(api.checkIns.staffCorrect, command)).toMatchObject({ status: "access_unavailable" });
  });
});
