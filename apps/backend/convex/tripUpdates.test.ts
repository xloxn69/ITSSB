import { localDate } from "@itssb/contracts";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { sha256Hex } from "./lib/deviceAuth";
import schema from "./schema";
import { buildApnsRequest } from "./lib/apns";

const modules = import.meta.glob("./**/*.ts");
const TZ = "America/New_York";
const SECRET = "b".repeat(64);
const GRANT = "g".repeat(64);
beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] }));
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("users", { tokenIdentifier: "test|office", role: "staff", displayName: "Riley" });
    const studentUser = await ctx.db.insert("users", { tokenIdentifier: "test|student", role: "family", displayName: "Sam" });
    const guardianUser = await ctx.db.insert("users", { tokenIdentifier: "test|guardian", role: "family", displayName: "Pat" });
    await ctx.db.insert("users", { tokenIdentifier: "test|stranger", role: "family", displayName: "Lee" });
    const driver = await ctx.db.insert("users", { tokenIdentifier: "test|driver", role: "driver", displayName: "Dana" });
    const routeVersionId = await ctx.db.insert("routeVersions", { label: "Fictional morning", path: [] });
    const stopId = await ctx.db.insert("stops", { routeVersionId, label: "Maple Court", latitude: 34.1, longitude: -83.98 });
    const studentId = await ctx.db.insert("students", { displayName: "Sam Example", userId: studentUser });
    const assignmentId = await ctx.db.insert("assignments", { studentId, routeVersionId, stopId, status: "approved" });
    const linkId = await ctx.db.insert("guardianLinks", { guardianUserId: guardianUser, studentId, status: "approved" });
    const deviceA = await ctx.db.insert("devices", { label: "Fictional A", credentialHash: "x", revoked: false });
    const deviceB = await ctx.db.insert("devices", { label: "Fictional B", credentialHash: await sha256Hex(SECRET), revoked: false });
    await ctx.db.insert("driverGrants", { tokenHash: await sha256Hex(GRANT), deviceId: deviceB, driverUserId: driver,
      routeVersionIds: [routeVersionId], issuedAtMs: now - 1000, expiresAtMs: now + 3600_000, revoked: false });
    const runId = await ctx.db.insert("runs", { deviceId: deviceA, routeVersionId, state: "active", startRequestId: crypto.randomUUID(),
      startedAtMs: now - 60_000, serviceDate: localDate(now, TZ), serviceTimezone: TZ });
    return { staffId, studentUser, guardianUser, assignmentId, linkId, routeVersionId, runId, deviceB, studentId, stopId };
  });
  return { t, now, ...ids, office: t.withIdentity({ tokenIdentifier: "test|office" }),
    student: t.withIdentity({ tokenIdentifier: "test|student" }), guardian: t.withIdentity({ tokenIdentifier: "test|guardian" }),
    stranger: t.withIdentity({ tokenIdentifier: "test|stranger" }) };
}
type Setup = Awaited<ReturnType<typeof setup>>;
async function cancel(s: Setup) {
  expect(await s.office.mutation(api.runOps.cancelRun, { runId: s.runId, reason: "Fictional private staff reason" })).toMatchObject({ status: "ok" });
  await s.t.finishAllScheduledFunctions(vi.runAllTimers);
}
async function phone(s: Setup, enabled = true) {
  await s.student.mutation(api.notifications.setPreferences, { requestId: crypto.randomUUID(), assignmentId: s.assignmentId,
    approachingEnabled: false, approachingMinutes: 5, tripUpdatesEnabled: enabled });
  await s.student.mutation(api.notifications.registerDevice, { installationId: crypto.randomUUID(), apnsToken: "a".repeat(64),
    environment: "sandbox", permission: "authorized" });
}
async function start(s: Setup) {
  const response = await s.t.fetch("/device/v1/trip-events", { method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
    body: JSON.stringify({ schemaVersion: 1, requestId: crypto.randomUUID(), type: "startRun", driverOperatingGrant: GRANT,
      routeVersionId: s.routeVersionId, serviceDate: localDate(Date.now(), TZ), serviceTimezone: TZ, capturedAtMs: Date.now() }) });
  expect(response.status).toBe(200);
  const result = await response.json() as { runId: string };
  await s.t.finishAllScheduledFunctions(vi.runAllTimers);
  return result.runId;
}
async function claim(s: Setup, nowMs?: number) {
  const job = await s.t.run((ctx) => ctx.db.query("notificationJobs").first());
  expect(job).not.toBeNull();
  return await s.t.mutation(internal.notificationJobs.claim, { jobId: job!._id, leaseId: "test-lease", nowMs: nowMs ?? Math.max(Date.now(), job!.nextAttemptAtMs) });
}

describe("operational trip updates", () => {
  it("cancellation reaches approved family inboxes without exposing the staff reason or inventing an ETA", async () => {
    const s = await setup(); await cancel(s);
    const result = await s.student.query(api.notifications.myAlerts, {});
    expect(result).toMatchObject({ status: "ready", alerts: [], tripUpdates: [{ type: "trip_cancelled", assignmentId: s.assignmentId, runId: s.runId, serviceDate: localDate(s.now, TZ), serviceTimezone: TZ }] });
    expect(JSON.stringify(result)).not.toContain("private staff reason");
    expect(JSON.stringify(result)).not.toContain("predictedArrivalAtMs");
    expect(await s.guardian.query(api.notifications.myAlerts, {})).toMatchObject({ tripUpdates: [{ type: "trip_cancelled" }] });
    expect(await s.stranger.query(api.notifications.myAlerts, {})).not.toHaveProperty("tripUpdates");
    expect(await s.t.query(api.notifications.myAlerts, {})).toMatchObject({ status: "access_unavailable" });
  });

  it("does not notify a replacement plan as a replacement start", async () => {
    const s = await setup();
    await s.office.mutation(api.runOps.replaceDevice, { runId: s.runId, replacementDeviceId: s.deviceB, reason: "Fictional reason" });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await s.student.query(api.notifications.myAlerts, {})).toMatchObject({ tripUpdates: [{ type: "trip_cancelled" }] });
    const replacement = await start(s);
    expect(await s.student.query(api.notifications.myAlerts, {})).toMatchObject({ tripUpdates: expect.arrayContaining([
      expect.objectContaining({ type: "replacement_started", runId: replacement }),
    ]) });
  });

  it("repeated evaluation and cancellation cannot duplicate an inbox entry or push job", async () => {
    const s = await setup(); await phone(s); await cancel(s);
    await s.t.mutation(internal.alerts.evaluateTripUpdate, { runId: s.runId, type: "trip_cancelled", cursor: null });
    await s.office.mutation(api.runOps.cancelRun, { runId: s.runId, reason: "Repeat" });
    expect(await s.t.run((ctx) => ctx.db.query("tripAlerts").collect())).toHaveLength(2);
    expect(await s.t.run((ctx) => ctx.db.query("notificationJobs").collect())).toHaveLength(1);
  });

  it("requires separate trip-update opt-in and a permitted active phone token", async () => {
    const s = await setup(); await phone(s, false); await cancel(s);
    expect(await s.t.run((ctx) => ctx.db.query("notificationJobs").collect())).toHaveLength(0);
    expect(await s.student.query(api.notifications.myAlerts, {})).toHaveProperty("tripUpdates");
  });

  it("claims generic phone text and exact current-assignment navigation, never student or route details", async () => {
    const s = await setup(); await phone(s); await cancel(s);
    const message = await claim(s);
    expect(message).toMatchObject({ title: "School bus update", assignmentId: s.assignmentId });
    expect(JSON.stringify(message)).not.toMatch(/Sam|Maple|Fictional|cancelled/);
    const payload = JSON.parse(buildApnsRequest({ teamId: "fake", keyId: "fake", privateKey: "fake", bundleId: "org.example.test" }, message!, "fake").body);
    expect(payload.itssb).toEqual({ type: "trip_update", assignmentId: s.assignmentId });
  });

  it.each(["access", "preference", "permission", "expired", "next_day"] as const)("suppresses a queued cancellation after %s changes", async (change) => {
    const s = await setup(); await phone(s); await cancel(s);
    if (change === "access") await s.t.run((ctx) => ctx.db.patch(s.assignmentId, { status: "revoked" }));
    if (change === "preference") await s.student.mutation(api.notifications.setPreferences, { requestId: crypto.randomUUID(), assignmentId: s.assignmentId,
      approachingEnabled: false, approachingMinutes: 5, tripUpdatesEnabled: false });
    if (change === "permission") await s.student.mutation(api.notifications.registerDevice, { installationId: (await s.t.run((ctx) => ctx.db.query("pushTokens").first()))!.installationId,
      apnsToken: null, environment: "sandbox", permission: "denied" });
    if (change === "next_day") await s.t.run((ctx) => ctx.db.patch(s.runId, { serviceDate: "2000-01-01" }));
    expect(await claim(s, change === "expired" ? Date.now() + 31 * 60_000 : undefined)).toBeNull();
  });

  it("hides historical updates after a guardian link is revoked", async () => {
    const s = await setup(); await cancel(s);
    await s.t.run((ctx) => ctx.db.patch(s.linkId, { status: "revoked" }));
    expect(await s.guardian.query(api.notifications.myAlerts, {})).not.toHaveProperty("tripUpdates");
    expect(await s.student.query(api.notifications.myAlerts, {})).toHaveProperty("tripUpdates");
  });

  it("an old app saving approaching preferences preserves a newer trip-update opt-in", async () => {
    const s = await setup(); await phone(s);
    expect(await s.student.mutation(api.notifications.setPreferences, { requestId: crypto.randomUUID(), assignmentId: s.assignmentId,
      approachingEnabled: true, approachingMinutes: 7 })).toMatchObject({ preference: { tripUpdatesEnabled: true } });
  });

  it("suppresses cancellation push when another trip has already started", async () => {
    const s = await setup(); await phone(s);
    await s.office.mutation(api.runOps.replaceDevice, { runId: s.runId, replacementDeviceId: s.deviceB, reason: "Fictional reason" });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    await start(s);
    expect(await claim(s)).toBeNull();
    const jobs = await s.t.run((ctx) => ctx.db.query("notificationJobs").collect());
    const replacementJob = jobs.find((job) => job.runId !== s.runId)!;
    expect(await s.t.mutation(internal.notificationJobs.claim, { jobId: replacementJob._id, leaseId: "replacement", nowMs: Math.max(Date.now(), replacementJob.nextAttemptAtMs) })).not.toBeNull();
  });

  it("pages a busy route completely while bounding each family's returned inbox", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => {
      for (let index = 0; index < 65; index += 1) {
        await ctx.db.insert("assignments", { studentId: s.studentId, routeVersionId: s.routeVersionId,
          stopId: s.stopId, status: "approved" });
      }
    });
    await cancel(s);
    const records = await s.t.run((ctx) => ctx.db.query("tripAlerts").collect());
    expect(records).toHaveLength(132);
    expect(new Set(records.map((row) => row.logicalKey)).size).toBe(132);
    const result = await s.student.query(api.notifications.myAlerts, {});
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("Expected the authorized inbox");
    expect(result.tripUpdates).toHaveLength(50);
  });

  it("keeps transition time after delayed fanout and never queues expired push", async () => {
    const s = await setup(); await phone(s);
    await s.office.mutation(api.runOps.cancelRun, { runId: s.runId, reason: "Fictional reason" });
    const eventTime = s.now - 31 * 60_000;
    await s.t.run((ctx) => ctx.db.patch(s.runId, { cancelledAtMs: eventTime }));
    // The assignment existed at the event; only the scheduler was delayed.
    await s.t.run((ctx) => ctx.db.patch(s.assignmentId, { approvedAtMs: eventTime - 1000 }));
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await s.student.query(api.notifications.myAlerts, {})).toMatchObject({ tripUpdates: [{ createdAtMs: eventTime }] });
    expect(await s.t.run((ctx) => ctx.db.query("notificationJobs").collect())).toHaveLength(0);
  });

  it("retries an ambiguous phone send under the same alert identity and stops after provider acceptance", async () => {
    const s = await setup(); await phone(s); await cancel(s);
    const first = await claim(s);
    expect(first).not.toBeNull();
    const job = (await s.t.run((ctx) => ctx.db.query("notificationJobs").first()))!;
    await s.t.mutation(internal.notificationJobs.record, { jobId: job._id, leaseId: "test-lease",
      result: { kind: "retryable", reason: "timeout" }, nowMs: job.nextAttemptAtMs });
    const retry = (await s.t.run((ctx) => ctx.db.get(job._id)))!;
    const second = await s.t.mutation(internal.notificationJobs.claim, { jobId: job._id, leaseId: "retry", nowMs: retry.nextAttemptAtMs });
    expect(second?.collapseId).toBe(first!.collapseId);
    expect(second?.assignmentId).toBe(s.assignmentId);
    await s.t.mutation(internal.notificationJobs.record, { jobId: job._id, leaseId: "retry", result: { kind: "accepted" }, nowMs: retry.nextAttemptAtMs });
    expect(await s.t.mutation(internal.notificationJobs.claim, { jobId: job._id, leaseId: "again", nowMs: retry.nextAttemptAtMs + 60_000 })).toBeNull();
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await s.t.run((ctx) => ctx.db.query("notificationJobs").collect())).toHaveLength(1);
  });

});
