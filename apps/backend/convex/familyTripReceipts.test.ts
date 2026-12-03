import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { captureRunRoster } from "./lib/attendance";

const modules = import.meta.glob("./**/*.ts");
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const family = await ctx.db.insert("users", { tokenIdentifier: "test|family", role: "family", displayName: "Sam Example" });
    const guardian = await ctx.db.insert("users", { tokenIdentifier: "test|guardian", role: "family", displayName: "Pat Example" });
    const stranger = await ctx.db.insert("users", { tokenIdentifier: "test|other", role: "family", displayName: "Other Example" });
    const student = await ctx.db.insert("students", { userId: family, displayName: "Sam Example" });
    const version = await ctx.db.insert("routeVersions", { label: "Fictional morning", path: [] });
    const stop = await ctx.db.insert("stops", { routeVersionId: version, label: "Cedar Corner", sequence: 0, latitude: 34, longitude: -83 });
    const assignment = await ctx.db.insert("assignments", { studentId: student, routeVersionId: version, stopId: stop, status: "approved", driverNote: "Private office note", seatLabel: "4A" });
    const link = await ctx.db.insert("guardianLinks", { guardianUserId: guardian, studentId: student, status: "approved" });
    const device = await ctx.db.insert("devices", { label: "Fictional bus", credentialHash: "fake", revoked: false });
    return { family, guardian, stranger, student, version, assignment, link, device };
  });
  const family = t.withIdentity({ tokenIdentifier: "test|family" });
  const guardian = t.withIdentity({ tokenIdentifier: "test|guardian" });
  const other = t.withIdentity({ tokenIdentifier: "test|other" });
  return { t, ...ids, familyClient: family, guardianClient: guardian, otherClient: other };
}
type Setup = Awaited<ReturnType<typeof setup>>;
async function trip(s: Setup, sequence: number, captured = true) {
  return await s.t.run(async ctx => {
    const run = await ctx.db.insert("runs", { deviceId: s.device, routeVersionId: s.version, state: "completed", startRequestId: `fictional-${sequence}`, startedAtMs: 2_000 + sequence, startCapturedAtMs: 1_000 + sequence, endedAtMs: 4_000 + sequence, endCapturedAtMs: 3_000 + sequence });
    if (captured) await captureRunRoster(ctx, run, s.version, 2_000 + sequence);
    return run;
  });
}

describe("bounded family trip receipts", () => {
  it("keeps completed receipts, source and capture/receipt times, without office notes", async () => {
    const s = await setup(); const run = await trip(s, 1);
    const correction = await s.t.run(async ctx => {
      const original = await ctx.db.insert("checkIns", { runId: run, assignmentId: s.assignment, studentId: s.student, phase: "boarding", status: "boarded", source: "student_qr_claim", recordedByUserId: s.family, recordedAtMs: 1_500, receivedAtMs: 2_500 });
      return await ctx.db.insert("checkIns", { runId: run, assignmentId: s.assignment, studentId: s.student, phase: "boarding", status: "not_boarded", source: "staff_correction", recordedByUserId: s.guardian, correctsCheckInId: original, reason: "Private correction note", recordedAtMs: 1_600, receivedAtMs: 2_600 });
    });
    for (const client of [s.familyClient, s.guardianClient]) {
      const result = await client.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment });
      expect(result.status).toBe("ready"); if (result.status !== "ready") throw new Error("ready expected");
      expect(result.receipts).toHaveLength(1);
      expect(result.receipts[0]).toMatchObject({ runId: run, state: "completed", startedAtMs: 1_001, endedAtMs: 3_001, studentDisplayName: "Sam Example", stopLabel: "Cedar Corner", checkIn: { checkInId: correction, source: "staff_correction", status: "not_boarded", recordedAtMs: 1_600, receivedAtMs: 2_600 } });
      expect(JSON.stringify(result)).not.toContain("Private");
      expect(result.receipts[0]).not.toHaveProperty("seatLabel");
    }
  });

  it("does not infer absence or reconstruct pre-enrollment and legacy membership", async () => {
    const s = await setup(); const legacy = await trip(s, 0, false);
    await s.t.run(ctx => ctx.db.patch(s.assignment, { status: "revoked" }));
    const beforeEnrollment = await trip(s, 1);
    await s.t.run(ctx => ctx.db.patch(s.assignment, { status: "approved" }));
    const expected = await trip(s, 2);
    const result = await s.guardianClient.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment });
    if (result.status !== "ready") throw new Error("ready expected");
    expect(result.receipts.map(r => r.runId)).toEqual([expected]);
    expect(result.receipts[0]?.checkIn).toBeNull();
    expect(result.receipts.map(r => r.runId)).not.toContain(legacy);
    expect(result.receipts.map(r => r.runId)).not.toContain(beforeEnrollment);
  });

  it("traverses ten-row pages without repeats and scopes history to the exact assignment", async () => {
    const s = await setup(); const runs = [];
    for (let i = 0; i < 23; i++) runs.push(await trip(s, i));
    const seen: string[] = []; let cursor: string | undefined;
    do {
      const result = await s.guardianClient.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment, cursor });
      if (result.status !== "ready") throw new Error("ready expected");
      expect(result.receipts.length).toBeLessThanOrEqual(10);
      seen.push(...result.receipts.map(r => r.runId)); cursor = result.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(runs.reverse()); expect(new Set(seen).size).toBe(23);
    const replacement = await s.t.run(async ctx => {
      const old = await ctx.db.get(s.assignment); if (!old) throw new Error("missing");
      return await ctx.db.insert("assignments", { studentId: s.student, routeVersionId: s.version, stopId: old.stopId, status: "approved" });
    });
    const result = await s.guardianClient.query(api.checkIns.receiptsForAssignment, { assignmentId: replacement });
    expect(result).toMatchObject({ status: "ready", receipts: [], nextCursor: null });
  });

  it("chooses the latest accepted correction and never another rider's record", async () => {
    const s = await setup(); const run = await trip(s, 1);
    const correction = await s.t.run(async ctx => {
      const otherStudent = await ctx.db.insert("students", { userId: s.stranger, displayName: "Other Example" });
      const assignment = await ctx.db.get(s.assignment); if (!assignment) throw new Error("missing");
      const otherAssignment = await ctx.db.insert("assignments", { studentId: otherStudent, routeVersionId: s.version, stopId: assignment.stopId, status: "approved" });
      await ctx.db.insert("checkIns", { runId: run, assignmentId: otherAssignment, studentId: otherStudent, phase: "boarding", status: "boarded", source: "staff_recorded", recordedByUserId: s.guardian, recordedAtMs: 1_000, receivedAtMs: 2_000 });
      const original = await ctx.db.insert("checkIns", { runId: run, assignmentId: s.assignment, studentId: s.student, phase: "boarding", status: "boarded", source: "staff_recorded", recordedByUserId: s.guardian, recordedAtMs: 1_000, receivedAtMs: 2_000 });
      let latest = original;
      for (let i = 0; i < 101; i++) {
        latest = await ctx.db.insert("checkIns", { runId: run, assignmentId: s.assignment, studentId: s.student, phase: "boarding", status: "not_boarded", source: "staff_correction", recordedByUserId: s.guardian, correctsCheckInId: latest, recordedAtMs: 999 - i, receivedAtMs: 2_001 + i });
      }
      return latest;
    });
    const result = await s.guardianClient.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment });
    if (result.status !== "ready") throw new Error("ready expected");
    expect(result.receipts[0]?.checkIn?.checkInId).toBe(correction);
    expect(await s.otherClient.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
  });

  it("checks current authorization before touching a malformed cursor or exposing any rows", async () => {
    const s = await setup(); await trip(s, 1);
    for (const client of [s.t, s.otherClient]) {
      const result = await client.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment, cursor: "invalid", readKey: "reconnected" });
      expect(result.status).toBe("access_unavailable"); expect(result).not.toHaveProperty("receipts");
    }
    await s.t.run(ctx => ctx.db.patch(s.link, { status: "revoked" }));
    expect(await s.guardianClient.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment, cursor: "invalid" })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
    await s.t.run(ctx => ctx.db.patch(s.assignment, { status: "revoked" }));
    expect(await s.familyClient.query(api.checkIns.receiptsForAssignment, { assignmentId: s.assignment, cursor: "invalid" })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
  });
});
