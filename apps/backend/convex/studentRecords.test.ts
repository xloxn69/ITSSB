import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { captureRunRoster } from "./lib/attendance";
import { tokenHash } from "./lib/tokens";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const staff = await ctx.db.insert("users", { tokenIdentifier: "test|office", role: "staff", displayName: "Riley Staff" });
    const route = await ctx.db.insert("routes", { label: "Fictional Morning", direction: "to_school", createdAtMs: Date.now() });
    const version = await ctx.db.insert("routeVersions", { routeId: route, label: "Fictional Morning", path: [] });
    await ctx.db.patch(route, { currentVersionId: version });
    const stop = await ctx.db.insert("stops", { routeVersionId: version, label: "Maple Court", latitude: 34.1, longitude: -83.9 });
    const otherRoute = await ctx.db.insert("routes", { label: "Fictional Afternoon", direction: "from_school", createdAtMs: Date.now() });
    const otherVersion = await ctx.db.insert("routeVersions", { routeId: otherRoute, label: "Fictional Afternoon", path: [] });
    await ctx.db.patch(otherRoute, { currentVersionId: otherVersion });
    const otherStop = await ctx.db.insert("stops", { routeVersionId: otherVersion, label: "Cedar Park", latitude: 34.1, longitude: -83.9 });
    return { staff, route, version, stop, otherRoute, otherVersion, otherStop };
  });
  const office = t.withIdentity({ tokenIdentifier: "test|office" });
  const command = { requestId: "student-record-0001", displayName: "Alex Example", routeId: ids.route, routeVersionId: ids.version, stopId: ids.stop };
  return { t, office, command, ...ids };
}

describe("school records without phone accounts", () => {
  it("creates one child atomically, supports two directions, and grants no account or family access", async () => {
    const s = await setup();
    const created = await s.office.mutation(api.students.createAndAssign, s.command);
    expect(created).toMatchObject({ status: "accepted" });
    if (created.status !== "accepted") throw Error("Creation failed");
    expect(await s.t.run(ctx => ctx.db.get(created.studentId as Id<"students">))).toMatchObject({ displayName: "Alex Example" });
    expect((await s.t.run(ctx => ctx.db.get(created.studentId as Id<"students">)))?.userId).toBeUndefined();
    expect(await s.t.run(ctx => ctx.db.query("users").collect())).toHaveLength(1);
    expect(await s.t.run(ctx => ctx.db.query("guardianLinks").collect())).toHaveLength(0);
    expect(await s.office.mutation(api.students.assign, { requestId: "afternoon-assignment-001", studentId: created.studentId, routeId: s.otherRoute, routeVersionId: s.otherVersion, stopId: s.otherStop })).toMatchObject({ status: "accepted", studentId: created.studentId });
    expect(await s.office.query(api.students.list, {})).toMatchObject({ students: [{ hasOwnAccount: false, assignments: [{ direction: "to_school" }, { direction: "from_school" }] }] });
    expect(await s.t.withIdentity({ tokenIdentifier: "test|stranger" }).query(api.checkIns.forAssignment, { assignmentId: created.assignmentId })).toMatchObject({ status: "access_unavailable" });
  });

  it("survives lost answers and concurrent exact retries without duplicate children, assignments, or audits", async () => {
    const s = await setup();
    const results = await Promise.all([s.office.mutation(api.students.createAndAssign, s.command), s.office.mutation(api.students.createAndAssign, s.command)]);
    expect(results[0]).toEqual(results[1]);
    expect(await s.office.mutation(api.students.createAndAssign, s.command)).toEqual(results[0]);
    for (const table of ["students", "assignments", "studentAssignmentRequests"] as const) expect(await s.t.run(ctx => ctx.db.query(table).collect())).toHaveLength(1);
    expect((await s.t.run(ctx => ctx.db.query("auditLog").collect())).filter(x => x.action === "student.createAndAssign")).toHaveLength(1);
  });

  it.each(["displayName", "routeId", "routeVersionId", "stopId"] as const)("refuses changed %s on a saved identity", async key => {
    const s = await setup();
    await s.office.mutation(api.students.createAndAssign, s.command);
    expect(await s.office.mutation(api.students.createAndAssign, { ...s.command, [key]: "changed" })).toMatchObject({ status: "refused", code: "request_id_conflict" });
    expect(await s.t.run(ctx => ctx.db.query("students").collect())).toHaveLength(1);
  });

  it("checks active staff before options, writes, and receipt replay", async () => {
    const s = await setup();
    const receipt = await s.office.mutation(api.students.createAndAssign, s.command);
    await s.t.run(ctx => ctx.db.patch(s.staff, { staffAccessActive: false }));
    for (const client of [s.t, s.office, s.t.withIdentity({ tokenIdentifier: "test|family" })]) {
      expect(await client.mutation(api.students.createAndAssign, s.command)).toMatchObject({ status: "access_unavailable" });
      expect(await client.query(api.students.assignmentOptions, { routeId: s.route })).toMatchObject({ status: "access_unavailable" });
    }
    await s.t.run(ctx => ctx.db.patch(s.staff, { staffAccessActive: true }));
    expect(await s.office.mutation(api.students.createAndAssign, s.command)).toEqual(receipt);
    for (const table of ["students", "assignments", "studentAssignmentRequests"] as const) expect(await s.t.run(ctx => ctx.db.query(table).collect())).toHaveLength(1);
  });

  it("refuses obsolete versions and wrong-route stops without leaving orphaned children; refusals have immutable retries", async () => {
    const s = await setup();
    expect(await s.office.query(api.students.assignmentOptions, { routeId: s.route })).toMatchObject({ status: "ready", routeVersionId: s.version, stops: [{ stopId: s.stop }] });
    expect(await s.office.mutation(api.students.createAndAssign, { ...s.command, stopId: s.otherStop })).toMatchObject({ status: "refused", code: "stop_not_eligible" });
    expect(await s.office.mutation(api.students.createAndAssign, s.command)).toMatchObject({ status: "refused", code: "request_id_conflict" });
    await s.t.run(ctx => ctx.db.patch(s.route, { currentVersionId: s.otherVersion }));
    expect(await s.office.mutation(api.students.createAndAssign, { ...s.command, requestId: "changed-route-0001" })).toMatchObject({ status: "refused", code: "route_changed" });
    expect(await s.t.run(ctx => ctx.db.query("students").collect())).toHaveLength(0);
  });

  it("refuses duplicate assignments and missing students, preserving existing assignments on refusal", async () => {
    const s = await setup();
    const created = await s.office.mutation(api.students.createAndAssign, s.command);
    if (created.status !== "accepted") throw Error("Creation failed");
    const args = { requestId: "same-route-assignment-001", studentId: created.studentId, routeId: s.route, routeVersionId: s.version, stopId: s.stop };
    expect(await s.office.mutation(api.students.assign, args)).toMatchObject({ status: "refused", code: "already_assigned" });
    expect(await s.office.mutation(api.students.assign, { ...args, requestId: "missing-student-0001", studentId: "missing" })).toMatchObject({ status: "refused", code: "not_found" });
    expect(await s.t.run(ctx => ctx.db.query("assignments").collect())).toHaveLength(1);
  });

  it("keeps a saved child reachable beyond the 500-student list and gates the lookup", async () => {
    const s = await setup();
    await s.t.run(async ctx => {
      for (let i = 0; i < 500; i++) await ctx.db.insert("students", { displayName: `Fictional Student ${i}` });
    });
    const created = await s.office.mutation(api.students.createAndAssign, s.command);
    if (created.status !== "accepted") throw Error("Creation failed");
    const listed = await s.office.query(api.students.list, {});
    if (listed.status !== "ready") throw Error("List failed");
    expect(listed.students).toHaveLength(500);
    expect(listed.students.some(student => student.studentId === created.studentId)).toBe(false);
    expect(await s.office.query(api.students.get, { studentId: created.studentId })).toMatchObject({ status: "ready", student: { studentId: created.studentId, hasOwnAccount: false, assignments: [{ assignmentId: created.assignmentId }] } });
    expect(await s.office.query(api.students.get, { studentId: "missing" })).toMatchObject({ status: "not_found" });
    for (const caller of [s.t, s.t.withIdentity({ tokenIdentifier: "test|family" })]) expect(await caller.query(api.students.get, { studentId: created.studentId })).toMatchObject({ status: "access_unavailable" });
    await s.t.run(ctx => ctx.db.patch(s.staff, { staffAccessActive: false }));
    expect(await s.office.query(api.students.get, { studentId: created.studentId })).toMatchObject({ status: "access_unavailable" });
  });

  it("completes school record → guardian invitation/approval → authorized tracking and source-labelled attendance", async () => {
    const s = await setup();
    const created = await s.office.mutation(api.students.createAndAssign, s.command);
    if (created.status !== "accepted") throw Error("Creation failed");
    const token = "AAAA-BBBB-CCCC-DDDD-EEEE";
    await s.office.mutation(internal.enrollment.insertInvitation, { tokenHash: (await tokenHash(token))!, purpose: "guardian_link", scopeId: created.studentId, ttlMs: 3600000 });
    // Email-code sign-in always verifies the address; approval needs that evidence.
    const guardian = s.t.withIdentity({ tokenIdentifier: "test|guardian", email: "pat@example.invalid", emailVerified: true });
    const request = await guardian.mutation(api.guardianLinks.request, { requestId: "guardian-request-001", token, guardianName: "Pat Example" });
    if (request.status !== "submitted") throw Error("Guardian request failed");
    expect(await guardian.query(api.tracking.myAssignments, {})).toMatchObject({ status: "access_unavailable" });
    await s.office.mutation(api.guardianLinks.approve, { linkRequestId: request.linkRequestId, identityVerified: true });
    expect(await guardian.query(api.tracking.myAssignments, {})).toMatchObject({ status: "ready", assignments: [{ assignmentId: created.assignmentId, relationship: "guardian" }] });
    const run = await s.t.run(async ctx => {
      const device = await ctx.db.insert("devices", { label: "Fictional Bus", credentialHash: "fictional", revoked: false });
      const run = await ctx.db.insert("runs", { deviceId: device, routeVersionId: s.version, state: "active", startRequestId: "fictional-start", startedAtMs: Date.now() });
      await captureRunRoster(ctx, run, s.version, Date.now());
      return run;
    });
    expect(await s.office.mutation(api.checkIns.staffRecord, { runId: run, assignmentId: created.assignmentId, status: "boarded" })).toMatchObject({ status: "accepted" });
    expect(await guardian.query(api.checkIns.forAssignment, { assignmentId: created.assignmentId })).toMatchObject({ status: "ready", checkIn: { source: "staff_recorded", status: "boarded" } });
    expect((await s.t.run(ctx => ctx.db.get(created.studentId as Id<"students">)))?.userId).toBeUndefined();
  });
});
