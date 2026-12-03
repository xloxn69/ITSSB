import type { StaffTripPageResult } from "@itssb/contracts";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
const modules = import.meta.glob("./**/*.ts");
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const staff = await ctx.db.insert("users", { tokenIdentifier: "test|trip-office", role: "staff", displayName: "Riley Office" });
    const route = await ctx.db.insert("routeVersions", { label: "Fictional Route", path: [] });
    const device = await ctx.db.insert("devices", { label: "Fictional Bus", credentialHash: "fictional", revoked: false });
    const runs = [];
    for (let i = 0; i < 71; i++) runs.push(await ctx.db.insert("runs", { deviceId: device, routeVersionId: route,
      state: i % 2 ? "cancelled" : "completed", startRequestId: `fictional-${i}`,
      startedAtMs: 1796025600000, endedAtMs: 1796029200000,
      ...(i === 70 ? { rosterCapturedAtMs: 1796025600000 } : {}) }));
    return { staff, runs, route, device };
  });
  return { t, ...ids, office: t.withIdentity({ tokenIdentifier: "test|trip-office" }) };
}
describe("bounded staff trip history", () => {
  it("reaches all 71 trips beyond 30, with tied start times and at most 10 per page", async () => {
    const { office, runs } = await setup();
    const legacy = await office.query(api.checkIns.recentRuns, {});
    if (legacy.status !== "ready") throw Error("Staff fixture denied");
    expect(legacy.runs).toHaveLength(30); expect(legacy).not.toHaveProperty("nextCursor");
    let cursor: string | undefined;
    const seen = new Set<string>(); let pages = 0;
    do {
      const result = await office.query(api.checkIns.tripPage, cursor ? { cursor } : {});
      if (result.status !== "ready") throw Error("Staff fixture denied");
      expect(result.runs.length).toBeLessThanOrEqual(10);
      for (const run of result.runs) {
        expect(run.direction).toBeUndefined();
        expect(seen.has(run.runId)).toBe(false);
        seen.add(run.runId);
      }
      cursor = result.nextCursor ?? undefined; expect(++pages).toBeLessThanOrEqual(8);
    } while (cursor);
    expect(seen).toEqual(new Set(runs)); expect(pages).toBe(8);
  });
  it("continues an open receipt page using its original cursor", async () => {
    const { t, office } = await setup();
    const first = await t.run(ctx => ctx.db.query("runs").withIndex("by_state", q => q.eq("state", "cancelled"))
      .order("desc").paginate({ cursor: null, numItems: 10, maximumRowsRead: 256 }));
    const next = await office.query(api.checkIns.tripPage, { state: "cancelled", cursor: first.continueCursor });
    if (next.status !== "ready") throw Error("Staff fixture denied");
    expect(next.runs).toHaveLength(10);
    const seen = new Set<string>(first.page.map(run => run._id));
    expect(next.runs.every(run => run.state === "cancelled" && !seen.has(run.runId))).toBe(true);
  });
  it("filters through all indexed state pages, with legacy-unknown rosters and empty results", async () => {
    const { office } = await setup();
    let cursor: string | undefined; const seen = new Set<string>();
    do {
      const result = await office.query(api.checkIns.tripPage, { state: "cancelled", ...(cursor ? { cursor } : {}) });
      if (result.status !== "ready") throw Error("Staff fixture denied");
      for (const run of result.runs) {
        expect(run.state).toBe("cancelled"); expect(run.expectedRosterAvailable).toBe(false);
        expect(seen.has(run.runId)).toBe(false); seen.add(run.runId);
      }
      cursor = result.nextCursor ?? undefined;
    } while (cursor);
    expect(seen.size).toBe(35);
    expect(await office.query(api.checkIns.tripPage, { state: "active" })).toMatchObject({ status: "ready", runs: [], nextCursor: null });
  });
  it("finds an inclusive school-date range across pages and keeps receipt order available", async () => {
    const { t, office, runs } = await setup();
    const { early, late } = await t.run(async ctx => {
      for (const run of runs.slice(0, 12)) await ctx.db.patch(run, { serviceDate: "2026-11-28" });
      await ctx.db.patch(runs[12]!, { serviceDate: "2026-11-29" });
      await ctx.db.patch(runs[70]!, { serviceDate: "2026-11-27", startCapturedAtMs: 1795795200000 });
      return { early: (await ctx.db.get(runs[12]!))!._creationTime, late: (await ctx.db.get(runs[70]!))!._creationTime };
    });
    const range = { fromServiceDate: "2026-11-27", throughServiceDate: "2026-11-29" };
    const first = await office.query(api.checkIns.tripPage, { ...range, order: "service" });
    if (first.status !== "ready" || !first.nextCursor) throw Error("Expected another school-date page");
    expect(first.runs[0]).toMatchObject({ runId: runs[12], serviceDate: "2026-11-29", receivedAtMs: early });
    const next = await office.query(api.checkIns.tripPage, { ...range, order: "service", cursor: first.nextCursor });
    if (next.status !== "ready") throw Error("Staff fixture denied");
    expect(next.runs.at(-1)).toMatchObject({ runId: runs[70], serviceDate: "2026-11-27", startCapturedAtMs: 1795795200000, startedAtMs: 1796025600000, receivedAtMs: late });
    expect(new Set([...first.runs, ...next.runs].map(run => run.runId)).size).toBe(14);
    expect(next.nextCursor).toBeNull();
    const receipt = await office.query(api.checkIns.tripPage, range);
    if (receipt.status !== "ready") throw Error("Staff fixture denied");
    expect(receipt.runs[0]?.runId).toBe(runs[70]);
    const cancelled = await office.query(api.checkIns.tripPage, { ...range, state: "cancelled", order: "service" });
    if (cancelled.status !== "ready") throw Error("Staff fixture denied");
    expect(cancelled.runs).toHaveLength(6);
    expect(cancelled.runs.every(run => run.state === "cancelled" && run.serviceDate === "2026-11-28")).toBe(true);
    await expect(office.query(api.checkIns.tripPage, { fromServiceDate: "2026-02-31" })).rejects.toThrow("Invalid school service date range");
  });
  it("finds the pinned route version and bus across states, school dates and receipt order", async () => {
    const { t, office, route, device } = await setup();
    const historical = await t.run(async ctx => {
      const routeId = await ctx.db.insert("routes", { label: "Fictional east", direction: "from_school", createdAtMs: 1 });
      const nextVersion = await ctx.db.insert("routeVersions", { label: "Fictional east revision", versionNumber: 2, routeId, path: [] });
      await ctx.db.patch(routeId, { currentVersionId: nextVersion });
      await ctx.db.patch(route, { routeId, versionNumber: 1 });
      const otherBus = await ctx.db.insert("devices", { label: "Other fictional bus", credentialHash: "other", revoked: true });
      const datedRun = (routeVersionId: string, deviceId: typeof device, state: "completed" | "cancelled",
                        serviceDate: string, startRequestId: string) =>
        ctx.db.insert("runs", { routeVersionId, deviceId, state, serviceDate, startRequestId });
      const newerDay = await datedRun(route, otherBus, "completed", "2026-11-30", "history-first");
      const olderDay = await datedRun(route, otherBus, "cancelled", "2026-11-29", "history-second");
      const current = await datedRun(nextVersion, otherBus, "completed", "2026-11-30", "history-third");
      const other = await datedRun(route, device, "cancelled", "2026-11-30", "history-fourth");
      return { otherBus, newerDay, olderDay, current, other };
    });
    const dates = { fromServiceDate: "2026-11-29", throughServiceDate: "2026-11-30" };
    const ids = (page: StaffTripPageResult) => {
      if (page.status !== "ready") throw Error("Staff fixture denied");
      return page.runs.map(run => run.runId);
    };
    const byRoute = await office.query(api.checkIns.tripPage, { ...dates, routeVersionId: route, order: "service" });
    expect(ids(byRoute)).toEqual([historical.other, historical.newerDay, historical.olderDay]);
    expect(byRoute).toMatchObject({ status: "ready", runs: expect.arrayContaining([
      expect.objectContaining({ runId: historical.newerDay, routeLabel: "Fictional Route", routeVersionId: route,
        deviceId: historical.otherBus, direction: "from_school" }),
    ]) });
    const combined = { ...dates, routeVersionId: route, deviceId: historical.otherBus };
    expect(ids(await office.query(api.checkIns.tripPage, combined))).toEqual([historical.olderDay, historical.newerDay]);
    expect(ids(await office.query(api.checkIns.tripPage, { ...combined, order: "service" })))
      .toEqual([historical.newerDay, historical.olderDay]);
    expect(ids(await office.query(api.checkIns.tripPage, { ...dates, deviceId: historical.otherBus, state: "completed" })))
      .toEqual([historical.current, historical.newerDay]);
    expect(ids(await office.query(api.checkIns.tripPage, { ...dates, deviceId: historical.otherBus, state: "cancelled", order: "service" })))
      .toEqual([historical.olderDay]);
  });
  it("searches earlier approved versions by saved label without returning paths", async () => {
    const { t, office, route, staff } = await setup();
    const legacy = await t.run(async ctx => {
      const routeId = await ctx.db.insert("routes", { label: "Riverside now", direction: "from_school", createdAtMs: 1 });
      const current = await ctx.db.insert("routeVersions", { routeId, label: "Riverside now", versionNumber: 2, path: [] });
      await ctx.db.patch(routeId, { currentVersionId: current });
      await ctx.db.patch(route, { routeId, label: "Old Riverside road", versionNumber: 1,
        path: [{ latitude: 34.1, longitude: -84.1 }, { latitude: 34.2, longitude: -84.2 }] });
      return await ctx.db.insert("routeVersions", { label: "Riverside legacy", path: [] });
    });
    expect(await office.query(api.checkIns.tripRouteChoices, { text: "riverside" })).toMatchObject({
      status: "ready", versions: expect.arrayContaining([
        { routeVersionId: route, label: "Old Riverside road", direction: "from_school", versionNumber: 1 },
        { routeVersionId: legacy, label: "Riverside legacy" },
      ]),
    });
    const old = await office.query(api.checkIns.tripRouteChoices, { text: "old" });
    if (old.status !== "ready") throw Error("Staff fixture denied");
    expect(old.versions).toEqual([{ routeVersionId: route, label: "Old Riverside road", direction: "from_school", versionNumber: 1 }]);
    expect(await office.query(api.checkIns.tripRouteChoices, { text: "..." })).toMatchObject({ status: "refused" });
    expect(await t.query(api.checkIns.tripRouteChoices, { cursor: "malformed" })).toMatchObject({ status: "access_unavailable" });
    await t.run(ctx => ctx.db.patch(staff, { staffAccessActive: false }));
    expect(await office.query(api.checkIns.tripRouteChoices, { text: "riverside" })).toMatchObject({ status: "access_unavailable" });
  });
  it("distinguishes same-named versions using the last sequenced stop", async () => {
    const { t, office } = await setup();
    const expected = await t.run(async ctx => {
      const choices = [];
      for (const terminalStopLabel of ["Fictional Elm School", "Fictional Pine School"]) {
        const routeId = await ctx.db.insert("routes", { label: "Riverside", direction: "to_school", createdAtMs: 1 });
        const routeVersionId = await ctx.db.insert("routeVersions", { routeId, label: "Riverside", versionNumber: 1, path: [] });
        for (const [label, sequence] of [[terminalStopLabel, 2], ["First stop", 0], ["Unsequenced", undefined]] as const) {
          await ctx.db.insert("stops", { routeVersionId, label, sequence, latitude: 34.1, longitude: -84.1 });
        }
        choices.push({ routeVersionId, label: "Riverside", direction: "to_school", versionNumber: 1, terminalStopLabel });
      }
      return choices;
    });
    const page = await office.query(api.checkIns.tripRouteChoices, { text: "riverside" });
    if (page.status !== "ready") throw Error("Staff fixture denied");
    expect(page.versions).toHaveLength(2);
    expect(page.versions).toEqual(expect.arrayContaining(expected));
  });
  it("keeps captured membership and the latest correction after assignment removal", async () => {
    const { t, office, runs, staff, route } = await setup(); const runId = runs[70]!;
    await t.run(async ctx => {
      const studentId = await ctx.db.insert("students", { displayName: "Sam Example" });
      const stopId = await ctx.db.insert("stops", { routeVersionId: route, label: "Fictional Stop", latitude: 34.1, longitude: -84.1 });
      const assignmentId = await ctx.db.insert("assignments", { studentId, routeVersionId: route, stopId, status: "revoked" });
      await ctx.db.insert("runRoster", { runId, assignmentId, studentId, studentDisplayName: "Sam Example", stopLabel: "Fictional Stop" });
      const original = await ctx.db.insert("checkIns", { runId, assignmentId, studentId, phase: "boarding", status: "boarded", source: "staff_recorded", recordedByUserId: staff, recordedAtMs: 1796025700000, receivedAtMs: 1796025701000 });
      await ctx.db.insert("checkIns", { runId, assignmentId, studentId, phase: "boarding", status: "not_boarded", source: "staff_correction", recordedByUserId: staff, recordedAtMs: 1796025800000, receivedAtMs: 1796025801000, correctsCheckInId: original, reason: "Fictional correction" });
    });
    const result = await office.query(api.checkIns.tripPage, {});
    if (result.status !== "ready") throw Error("Staff fixture denied");
    expect(result.runs.find(run => run.runId === runId)).toMatchObject({ expectedRosterAvailable: true, assignedCount: 1, boardedCount: 0 });
  });
  it("reauthorizes continuations and denies malformed cursors before pagination", async () => {
    const { t, office, staff, route, device } = await setup();
    const scope = { routeVersionId: route, deviceId: device };
    const first = await office.query(api.checkIns.tripPage, scope);
    if (first.status !== "ready" || !first.nextCursor) throw Error("Expected continuation");
    for (const role of ["family", "driver"] as const) {
      await t.run(ctx => ctx.db.insert("users", { tokenIdentifier: `test|trip-${role}`, role, displayName: "Fictional Person" }));
      expect(await t.withIdentity({ tokenIdentifier: `test|trip-${role}` }).query(api.checkIns.tripPage, { cursor: "malformed" })).toMatchObject({ status: "access_unavailable" });
    }
    expect(await t.query(api.checkIns.tripPage, { cursor: "malformed" })).toMatchObject({ status: "access_unavailable" });
    await t.run(ctx => ctx.db.patch(staff, { staffAccessActive: false }));
    expect(await office.query(api.checkIns.tripPage, { ...scope, cursor: first.nextCursor })).toMatchObject({ status: "access_unavailable" });
  });
});

describe("staff trip history by exact student and record", () => {
  it("keeps bounded cursors, distinguishes saved roster from records, and follows the latest correction", async () => {
    const { t, office, runs, staff, route, device } = await setup();
    const { student, equalName } = await t.run(async ctx => {
      const student = await ctx.db.insert("students", { displayName: "Alex Example" });
      const equalName = await ctx.db.insert("students", { displayName: "Alex Example" });
      const stop = await ctx.db.insert("stops", { routeVersionId: route, label: "Later Stop", latitude: 34.1, longitude: -83.9 });
      const assignment = await ctx.db.insert("assignments", { studentId: student, routeVersionId: route, stopId: stop, status: "approved" });
      const duplicateAssignment = await ctx.db.insert("assignments", { studentId: equalName, routeVersionId: route, stopId: stop, status: "approved" });
      const member = { assignmentId: assignment, studentId: student, studentDisplayName: "Alex Captured", stopLabel: "Original Stop" };
      for (const runId of [runs[0]!, runs[20]!]) {
        await ctx.db.patch(runId, { rosterCapturedAtMs: 1000, serviceDate: "2026-11-27" });
        await ctx.db.insert("runRoster", { runId, ...member });
      }
      await ctx.db.patch(runs[40]!, { serviceDate: "2026-11-28" });
      await ctx.db.insert("runRoster", { runId: runs[70]!, ...member, studentId: equalName, assignmentId: duplicateAssignment });
      const first = await ctx.db.insert("checkIns", { runId: runs[20]!, assignmentId: assignment, studentId: student, phase: "boarding",
        status: "boarded", source: "student_qr_claim", recordedByUserId: staff, recordedAtMs: 100, receivedAtMs: 100 });
      await ctx.db.insert("checkIns", { runId: runs[20]!, assignmentId: assignment, studentId: student, phase: "boarding",
        status: "not_boarded", source: "staff_correction", correctsCheckInId: first, recordedByUserId: staff, recordedAtMs: 110, receivedAtMs: 120 });
      await ctx.db.insert("checkIns", { runId: runs[40]!, assignmentId: assignment, studentId: student, phase: "boarding",
        status: "boarded", source: "staff_recorded", recordedByUserId: staff, recordedAtMs: 200, receivedAtMs: 210 });
      return { student, equalName };
    });
    const scope = { studentId: student, routeVersionId: route, deviceId: device };
    const first = await office.query(api.checkIns.tripPage, scope);
    if (first.status !== "ready" || !first.nextCursor) throw Error("Expected bounded continuation");
    expect(first.runs).toEqual([]);
    let cursor: string | null = first.nextCursor;
    const found: { runId: string }[] = [];
    for (let i = 0; cursor && i < 8; i++) {
      const page: StaffTripPageResult = await office.query(api.checkIns.tripPage, { ...scope, cursor });
      if (page.status !== "ready") throw Error("Staff fixture denied");
      found.push(...page.runs);
      cursor = page.nextCursor;
    }
    expect(cursor).toBeNull();
    expect(found).toMatchObject([
      { runId: runs[40], studentAttendance: { roster: null, checkIn: { status: "boarded", source: "staff_recorded" } } },
      { runId: runs[20], studentAttendance: { roster: { studentDisplayName: "Alex Captured", stopLabel: "Original Stop" },
        checkIn: { status: "not_boarded", source: "staff_correction" } } },
      { runId: runs[0], studentAttendance: { roster: { stopLabel: "Original Stop" }, checkIn: null } },
    ]);
    const dated = { ...scope, fromServiceDate: "2026-11-27", throughServiceDate: "2026-11-28", order: "service" as const };
    for (const [recordContext, runId] of [
      ["recorded_boarded", runs[40]], ["recorded_not_boarded", runs[20]], ["no_record", runs[0]],
    ] as const) {
      expect(await office.query(api.checkIns.tripPage, { ...dated, recordContext })).toMatchObject({ runs: [{ runId }], nextCursor: null });
    }
    expect(await office.query(api.checkIns.tripPage, { studentId: equalName })).toMatchObject({ runs: [{ runId: runs[70] }] });
    await expect(office.query(api.checkIns.tripPage, { recordContext: "no_record" })).rejects.toThrow("Choose a student");
    await t.run(ctx => ctx.db.patch(staff, { staffAccessActive: false }));
    expect(await office.query(api.checkIns.tripPage, { ...scope, cursor: first.nextCursor })).toMatchObject({ status: "access_unavailable" });
  });
});
