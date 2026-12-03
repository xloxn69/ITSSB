import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import { tokenHash } from "./lib/tokens";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const sources = import.meta.glob<string>("./*.ts", { query: "?raw", import: "default", eager: true });
const A = "test|riley";
const B = "test|casey";
const CODE = "JMST7K2M9QXR4TVW8ZPN";
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const a = await ctx.db.insert("users", { tokenIdentifier: A, role: "staff", displayName: "Riley Staff" });
    const b = await ctx.db.insert("users", { tokenIdentifier: B, role: "staff", displayName: "Casey Staff" });
    await ctx.db.insert("users", { tokenIdentifier: "test|family", role: "family", displayName: "Pat Example" });
    await ctx.db.insert("users", { tokenIdentifier: "test|driver", role: "driver", displayName: "Dana Example" });
    const device = await ctx.db.insert("devices", { label: "Fictional bus", credentialHash: "fake", revoked: false });
    const route = await ctx.db.insert("routeVersions", { label: "Fictional route", path: [] });
    const stop = await ctx.db.insert("stops", { routeVersionId: route, label: "Fictional stop", latitude: 0, longitude: 0 });
    const student = await ctx.db.insert("students", { displayName: "Sam Example" });
    const assignment = await ctx.db.insert("assignments", { studentId: student, routeVersionId: route, stopId: stop, status: "approved" });
    const run = await ctx.db.insert("runs", { deviceId: device, routeVersionId: route, state: "active", startRequestId: "start" });
    return { a, b, device, route, stop, student, assignment, run };
  });
  return { t, ...ids, aClient: t.withIdentity({ tokenIdentifier: A }), bClient: t.withIdentity({ tokenIdentifier: B }) };
}
function change(userId: string, access: "active" | "inactive" = "inactive", requestId: string = crypto.randomUUID()) {
  return { userId, access, requestId, reason: "Assignment ended", confirmationName: "Casey Staff" };
}

// Every public staff gate and every randomness action that delegates to it.
const CALLS: ["query" | "mutation" | "action", string, Record<string, unknown>][] = [
  ...["routes:list", "routes:listDrafts", "fleet:listDevices", "fleet:listDrivers", "fleet:diagnostics", "fleet:listMaintenance", "students:list", "students:page", "audit:list", "audit:page", "enrollment:listRequests", "enrollment:pageRequests", "enrollment:listInvitations", "guardianLinks:listRequests", "guardianLinks:pageRequests", "checkIns:recentRuns", "checkIns:tripPage", "checkIns:tripRouteChoices", "checkIns:tripBusChoices", "driverGrants:listForStaff", "staffInvitations:list", "staffAccess:list", "calendar:listDays"].map((name): ["query", string, Record<string, unknown>] => ["query", name, {}]),
  ["query", "routes:page", { text: "Fictional" }],
  ["query", "routes:pageDrafts", { status: "submitted" }],
  ["query", "students:search", { text: "Fictional" }],
  ["query", "fleet:pageDevices", { text: "Fictional", field: "busLabel" }],
  ["query", "fleet:pageDrivers", { text: "Fictional" }],
  ["query", "driverGrants:forDriver", { driverUserId: "missing" }],
  ["query", "driverGrants:routeChoices", {}],
  ["query", "enrollment:pageInvitations", { purpose: "route_enrollment" }],
  ["query", "enrollment:invitationScopes", { purpose: "guardian_link", text: "Fictional" }],
  ["query", "staffInvitations:page", { text: "Fictional" }],
  ["query", "students:get", { studentId: "missing" }],
  ["query", "driverSessions:forStaff", { deviceId: "missing", requestId: "missing" }],
  ["mutation", "driverSessions:approve", { deviceId: "missing", pairingCode: "ABCD234567", driverUserId: "missing", routeVersionIds: ["missing"], ttlMs: 3600000 }],
  ["query", "students:assignmentOptions", { routeId: "missing" }],
  ["mutation", "students:setFamilyLabel", { studentId: "missing", expectedFamilyLabelRevision: 0, familyLabel: "Example" }],
  ["query", "students:stopChangeOptions", { assignmentId: "missing" }],
  ["mutation", "students:createAndAssign", { requestId: "fictional-command", displayName: "Alex Example", routeId: "missing", routeVersionId: "missing", stopId: "missing" }],
  ["mutation", "students:assign", { requestId: "fictional-command", studentId: "missing", routeId: "missing", routeVersionId: "missing", stopId: "missing" }],
  ["mutation", "students:changeStop", {
    requestId: "fictional-command", assignmentId: "missing", routeVersionId: "missing", expectedStopId: "old", stopId: "new",
  }],
  ["query", "routes:getDraft", { draftId: "missing" }],
  ["query", "checkIns:runAttendance", { runId: "missing" }],
  ["mutation", "routes:approveDraft", { draftId: "missing" }],
  ["mutation", "routes:rejectDraft", { draftId: "missing", reason: "Gap" }],
  ["query", "routeMigrations:plan", { draftId: "missing" }],
  ["query", "routeMigrations:scheduledRevision", { draftId: "missing" }],
  ["mutation", "routeMigrations:scheduleRevision", { draftId: "missing", requestId: "missing", currentVersionId: "missing",
    effectiveServiceDate: "2026-12-03", serviceTimezone: "America/New_York", stopMapping: [], reviewedAssignmentStops: [] }],
  ["mutation", "routeMigrations:cancelScheduledRevision", { scheduleId: "missing" }],
  ["mutation", "routeMigrations:approveRevision", { draftId: "missing", stopMapping: [], reviewedAssignmentIds: [] }],
  ["mutation", "routes:removeAssignment", { requestId: "retry", assignmentId: "missing", reason: "Moved" }],
  ["mutation", "fleet:setBusLabel", { deviceId: "missing", busLabel: "Bus 4" }],
  ["mutation", "fleet:revokeDevice", { deviceId: "missing" }],
  ["mutation", "fleet:addDriver", { displayName: "Dana Example" }],
  ["mutation", "fleet:scheduleMaintenance", { deviceId: "missing", startsAtMs: 1, endsAtMs: 2, reason: "Repair" }],
  ["mutation", "fleet:cancelMaintenance", { windowId: "missing" }],
  ["mutation", "enrollment:approve", { enrollmentRequestId: "missing", stopId: "missing" }],
  ["mutation", "enrollment:reject", { enrollmentRequestId: "missing", reason: "Moved" }],
  ["mutation", "enrollment:revokeInvitation", { invitationId: "missing" }],
  ["mutation", "guardianLinks:approve", { linkRequestId: "missing", identityVerified: true }],
  ["mutation", "guardianLinks:reject", { linkRequestId: "missing", reason: "Moved" }],
  ["mutation", "guardianLinks:revoke", { guardianLinkId: "missing", reason: "Moved" }],
  ["mutation", "checkIns:staffRecord", { runId: "missing", assignmentId: "missing", status: "boarded" }],
  ["mutation", "checkIns:staffCorrect", { requestId: "correction", runId: "missing", assignmentId: "missing", correctsCheckInId: "missing", reason: "Office correction", status: "not_boarded" }],
  ["mutation", "runOps:cancelRun", { runId: "missing", reason: "Repair" }],
  ["mutation", "runOps:replaceDevice", { runId: "missing", replacementDeviceId: "missing", reason: "Repair" }],
  ["mutation", "schoolContact:save", { officeName: "Fictional Office", phone: "", email: "office@example.invalid", hours: "" }],
  ["mutation", "schoolContact:clear", {}],
  ["mutation", "calendar:setServiceTimezone", { timezone: "America/New_York" }],
  ["mutation", "calendar:setDay", { serviceDate: "2027-01-01", timezone: "UTC", status: "no_service", notice: "Holiday" }],
  ["mutation", "calendar:removeDay", { serviceDate: "2027-01-01" }],
  ["mutation", "driverGrants:revokeForStaff", { grantId: "missing" }],
  ["mutation", "staffInvitations:revoke", { invitationId: "missing" }],
  ["mutation", "staffAccess:set", change("missing")],
  ["action", "fleet:provisionDevice", { label: "Bus" }],
  ["action", "fleet:rotateDeviceCredential", { deviceId: "missing" }],
  ["action", "enrollment:createRouteInvitation", { routeId: "missing", ttlMs: 3600000 }],
  ["action", "guardianLinks:createInvitation", { studentId: "missing", ttlMs: 3600000 }],
  ["action", "driverGrants:issueForDriver", { driverUserId: "missing", deviceId: "missing", routeVersionIds: [], ttlMs: 3600000 }],
  ["action", "staffInvitations:create", { displayName: "Jamie Example", ttlMs: 3600000 }],
];

describe("staff access lifecycle", () => {
  it("requires an entry in the denial matrix for every public staff gate", () => {
    const checked = new Set(CALLS.map(([, name]) => name));
    const gated: string[] = [];
    for (const [file, source] of Object.entries(sources)) {
      for (const match of source.matchAll(/export const (\w+) = (query|mutation)\(\{([\s\S]*?)(?=\nexport const |$(?![\s\S]))/g)) {
        if (match[3]!.includes("await staffCaller(ctx)")) gated.push(`${file.slice(2, -3)}:${match[1]}`);
      }
    }
    expect(gated.length).toBeGreaterThan(30);
    expect(gated.filter((name) => !checked.has(name))).toEqual([]);
  });

  it("revocation blocks new redemption but leaves an accepted staff account active; rejoining cannot reactivate", async () => {
    const s = await setup();
    const invitation = await s.aClient.mutation(internal.staffInvitations.insert, { tokenHash: (await tokenHash(CODE))!, displayName: "Jamie Example", ttlMs: 3600000 });
    if (invitation.status !== "created") throw Error("fixture failed");
    const newcomer = s.t.withIdentity({ tokenIdentifier: "test|jamie", emailVerified: true });
    expect(await newcomer.mutation(api.staffInvitations.redeem, { token: CODE })).toMatchObject({ status: "joined" });
    expect(await s.aClient.mutation(api.staffInvitations.revoke, { invitationId: invitation.invitationId })).toMatchObject({ status: "ok" });
    expect(await newcomer.query(api.staffAccess.list, {})).toMatchObject({ status: "ready", members: expect.arrayContaining([expect.objectContaining({ displayName: "Jamie Example", access: "active" })]) });
    expect(await s.t.withIdentity({ tokenIdentifier: "test|stranger" }).mutation(api.staffInvitations.redeem, { token: CODE })).toMatchObject({ status: "refused" });
    const directory = await newcomer.query(api.staffAccess.list, {});
    if (directory.status !== "ready") throw Error("fixture failed");
    const jamie = directory.members.find((m) => m.displayName === "Jamie Example")!;
    await s.aClient.mutation(api.staffAccess.set, { ...change(jamie.userId), confirmationName: "Jamie Example" });
    expect(await newcomer.mutation(api.staffInvitations.redeem, { token: CODE })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
    const refusedRedemption = await s.t.run((ctx) => ctx.db.query("auditLog").withIndex("by_resource_action", (q) =>
      q.eq("resourceType", "users").eq("resourceId", jamie.userId).eq("action", "staffInvitation.redeem").eq("result", "denied"),
    ).first());
    expect(refusedRedemption).toMatchObject({ actor: { kind: "identity", tokenIdentifier: "test|jamie" }, source: "family_app", atMs: expect.any(Number) });
    const fresh = await s.aClient.mutation(internal.staffInvitations.insert, { tokenHash: (await tokenHash("A".repeat(20)))!, displayName: "Jamie Example", ttlMs: 3600000 });
    expect(fresh.status).toBe("created");
    expect(await newcomer.mutation(api.staffInvitations.redeem, { token: "A".repeat(20) })).toMatchObject({ status: "access_unavailable" });
    expect(await s.aClient.mutation(api.staffAccess.set, { ...change(jamie.userId, "active"), confirmationName: "Jamie Example" })).toMatchObject({ status: "ok" });
    expect(await newcomer.query(api.staffAccess.list, {})).toMatchObject({ status: "ready" });
  });

  for (const [kind, name, args] of CALLS) {
    it(`${name} denies inactive sessions, anonymous callers and nonstaff`, async () => {
      const s = await setup();
      expect(await s.aClient.mutation(api.staffAccess.set, change(s.b))).toMatchObject({ status: "ok" });
      for (const [client, reason] of [[s.bClient, "not_permitted"], [s.t, "unauthenticated"], [s.t.withIdentity({ tokenIdentifier: "test|family" }), "not_permitted"], [s.t.withIdentity({ tokenIdentifier: "test|driver" }), "not_permitted"], [s.t.withIdentity({ tokenIdentifier: "test|unlinked" }), "not_permitted"]] as const) {
        const result = kind === "query" ? await client.query(makeFunctionReference<"query">(name), args) : kind === "mutation" ? await client.mutation(makeFunctionReference<"mutation">(name), args) : await client.action(makeFunctionReference<"action">(name), args);
        expect(result).toMatchObject({ status: "access_unavailable", reason });
      }
    });
  }

  it("removes staff-wide live access but preserves a separate guardian relationship and identity", async () => {
    const s = await setup();
    expect(await s.bClient.query(api.runs.live, { runId: s.run })).toMatchObject({ runId: s.run });
    await s.aClient.mutation(api.staffAccess.set, change(s.b));
    expect(await s.bClient.query(api.runs.live, { runId: s.run })).toBeNull();
    await s.t.run((ctx) => ctx.db.insert("guardianLinks", { guardianUserId: s.b, studentId: s.student, status: "approved" }));
    expect(await s.bClient.query(api.runs.live, { runId: s.run })).toMatchObject({ runId: s.run });
    expect(await s.bClient.query(api.tracking.myAssignments, {})).toMatchObject({ status: "ready", assignments: expect.arrayContaining([expect.objectContaining({ assignmentId: s.assignment })]) });
    expect(await s.t.run((ctx) => ctx.db.get(s.b))).toMatchObject({ tokenIdentifier: B, role: "staff", staffAccessActive: false });
  });

  it("denies accepted receipt replay after deactivation", async () => {
    const s = await setup();
    const remove = { requestId: crypto.randomUUID(), assignmentId: s.assignment, reason: "Moved" };
    expect(await s.bClient.mutation(api.routes.removeAssignment, remove)).toMatchObject({ status: "accepted" });
    const prior = change(s.a, "inactive", "prior");
    prior.confirmationName = "Riley Staff";
    expect(await s.bClient.mutation(api.staffAccess.set, prior)).toMatchObject({ status: "ok" });
    // B explicitly restores A before A deactivates B.
    expect(await s.bClient.mutation(api.staffAccess.set, { ...prior, access: "active", requestId: "restore-a" })).toMatchObject({ status: "ok" });
    await s.aClient.mutation(api.staffAccess.set, change(s.b));
    expect(await s.bClient.mutation(api.routes.removeAssignment, remove)).toMatchObject({ status: "access_unavailable" });
    expect(await s.bClient.mutation(api.staffAccess.set, prior)).toMatchObject({ status: "access_unavailable" });
  });

  it("keeps immutable success and refusal receipts, records actor/source/time once, and explicitly reactivates", async () => {
    const s = await setup();
    const off = change(s.b);
    const accepted = await s.aClient.mutation(api.staffAccess.set, off);
    expect(await s.aClient.mutation(api.staffAccess.set, off)).toEqual(accepted);
    for (const changed of [{ reason: "Different reason" }, { userId: s.a }, { access: "active" }, { confirmationName: "Other" }]) {
      expect(await s.aClient.mutation(api.staffAccess.set, { ...off, ...changed } as typeof off)).toMatchObject({ status: "refused", code: "request_id_conflict" });
    }
    const on = change(s.b, "active");
    expect(await s.aClient.mutation(api.staffAccess.set, on)).toMatchObject({ status: "ok" });
    // A delayed retry reports the original acceptance without undoing reactivation.
    expect(await s.aClient.mutation(api.staffAccess.set, off)).toEqual(accepted);
    expect(await s.bClient.query(api.staffAccess.list, {})).toMatchObject({ status: "ready", members: expect.arrayContaining([expect.objectContaining({ userId: s.b, access: "active", lastChange: expect.objectContaining({ actorName: "Riley Staff", source: "staff_web", reason: on.reason }) })]) });
    const rows = await s.t.run((ctx) => ctx.db.query("auditLog").collect());
    const allowed = rows.filter((row) => row.result === "allowed" && row.action.startsWith("staffAccess."));
    expect(allowed).toHaveLength(2);
    expect(allowed[0]).toMatchObject({ actor: { kind: "user", userId: s.a }, resourceId: s.b, reason: off.reason, source: "staff_web" });
    expect(allowed[0]!.atMs).toBeGreaterThanOrEqual(accepted.serverNowMs);
    expect(allowed[0]!.atMs).toBeLessThanOrEqual(Date.now());
    const bad = { ...change(s.b), confirmationName: "Wrong name" };
    const refusal = await s.aClient.mutation(api.staffAccess.set, bad);
    expect(refusal).toMatchObject({ status: "refused", code: "confirmation_required" });
    expect(await s.aClient.mutation(api.staffAccess.set, bad)).toEqual(refusal);
    expect(await s.aClient.mutation(api.staffAccess.set, { ...bad, confirmationName: "Casey Staff" })).toMatchObject({ code: "request_id_conflict" });
    expect(await s.aClient.mutation(api.staffAccess.set, { ...change(s.b), reason: " " })).toMatchObject({ code: "reason_required" });
  });

  it("retains an active administrator under competing removals and refuses a sequential last removal", async () => {
    const s = await setup();
    const results = await Promise.all([
      s.aClient.mutation(api.staffAccess.set, { ...change(s.a), confirmationName: "Riley Staff" }),
      s.bClient.mutation(api.staffAccess.set, change(s.b)),
    ]);
    expect(results.filter((r) => r.status === "ok")).toHaveLength(1);
    expect(results).toContainEqual(expect.objectContaining({ status: "refused", code: "last_active_staff" }));
    const users = await s.t.run((ctx) => ctx.db.query("users").withIndex("by_role", (q) => q.eq("role", "staff")).collect());
    expect(users.filter((u) => u.staffAccessActive !== false)).toHaveLength(1);
    await s.t.run((ctx) => ctx.db.insert("users", { tokenIdentifier: "unlinked:fictional-staff", role: "staff", displayName: "Unlinked Example" }));
    const survivor = users.find((u) => u.staffAccessActive !== false)!;
    const client = s.t.withIdentity({ tokenIdentifier: survivor.tokenIdentifier });
    expect(await client.mutation(api.staffAccess.set, { ...change(survivor._id), confirmationName: survivor.displayName })).toMatchObject({ code: "last_active_staff" });
  });
});
