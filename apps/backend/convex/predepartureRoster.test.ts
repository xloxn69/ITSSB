import { localDate } from "@itssb/contracts";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "./schema";
import { internal } from "./_generated/api";
import { sha256Hex } from "./lib/deviceAuth";

const modules = import.meta.glob("./**/*.ts");
const SECRET = "a".repeat(64);
const GRANT = "g".repeat(64);

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const driver = await ctx.db.insert("users", { tokenIdentifier: "test|driver", role: "driver", displayName: "Dana Example" });
    const device = await ctx.db.insert("devices", { label: "Fictional bus", credentialHash: await sha256Hex(SECRET), revoked: false });
    const route = await ctx.db.insert("routes", { label: "Fictional afternoon", direction: "from_school", createdAtMs: Date.now() });
    const version = await ctx.db.insert("routeVersions", { routeId: route, label: "Fictional afternoon", path: [] });
    await ctx.db.patch(route, { currentVersionId: version });
    const other = await ctx.db.insert("routeVersions", { label: "Other route", path: [] });
    const stop = await ctx.db.insert("stops", { routeVersionId: version, label: "Cedar Corner", sequence: 0, latitude: 34.1, longitude: -83.9 });
    const student = await ctx.db.insert("students", { displayName: "Blake Example" });
    const assignment = await ctx.db.insert("assignments", { studentId: student, routeVersionId: version, stopId: stop, status: "approved", seatLabel: "4A", driverNote: "Fictional seating note" });
    const grant = await ctx.db.insert("driverGrants", { deviceId: device, driverUserId: driver, tokenHash: await sha256Hex(GRANT), routeVersionIds: [version], issuedAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 3600000, revoked: false });
    return { device, route, version, other, assignment, grant };
  });
  return { t, ...ids };
}

type T = Awaited<ReturnType<typeof setup>>["t"];
async function post(t: T, path: string, data: unknown, secret = SECRET) {
  const res = await t.fetch(path, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify(data) });
  return { status: res.status, body: await res.json() };
}

describe("authorized predeparture roster", () => {
  it.each(["expired", "revoked", "wrong_route", "superseded", "wrong_device"])("refuses %s without student data", async (problem) => {
    const s = await setup();
    if (problem === "expired") await s.t.run(ctx => ctx.db.patch(s.grant, { expiresAtMs: Date.now() - 1 }));
    if (problem === "revoked") await s.t.run(ctx => ctx.db.patch(s.grant, { revoked: true }));
    if (problem === "superseded") await s.t.run(ctx => ctx.db.patch(s.route, { currentVersionId: s.other }));
    if (problem === "wrong_device") await s.t.run(async ctx => {
      const other = await ctx.db.insert("devices", { label: "Other fictional bus", credentialHash: await sha256Hex("b".repeat(64)), revoked: false });
      await ctx.db.patch(s.grant, { deviceId: other });
    });
    const reply = await post(s.t, "/device/v1/route-roster", { schemaVersion: 1, driverOperatingGrant: GRANT, routeVersionId: problem === "wrong_route" ? s.other : s.version });
    expect(reply.status).toBe(403);
    expect(reply.body).not.toHaveProperty("students");
  });

  it("rechecks the device credential at the protected query boundary", async () => {
    const s = await setup();
    await s.t.run(ctx => ctx.db.patch(s.device, { credentialHash: "new_hash" }));
    await expect(s.t.query(internal.deviceRoster.routeRoster, { deviceId: s.device, credentialHash: await sha256Hex(SECRET), grantHash: await sha256Hex(GRANT), routeVersionId: s.version, nowMs: Date.now() })).rejects.toThrow("DEVICE_NOT_AUTHORIZED");
  });

  it("reads direction, stops and seating without starting a run or inventing attendance", async () => {
    const s = await setup();
    const reply = await post(s.t, "/device/v1/route-roster", { schemaVersion: 1, driverOperatingGrant: GRANT, routeVersionId: s.version });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ routeVersionId: s.version, direction: "from_school", students: [{ assignmentId: s.assignment, studentDisplayName: "Blake Example", seatLabel: "4A", driverNote: "Fictional seating note" }], stops: [{ label: "Cedar Corner" }] });
    expect(reply.body.students[0]).not.toHaveProperty("checkIn");
    expect(reply.body).not.toHaveProperty("runId");
    expect(await s.t.run((ctx) => ctx.db.query("runs").collect())).toHaveLength(0);
  });

  it("returns a prepared roster in the same accepted start response", async () => {
    const s = await setup();
    const now = Date.now();
    const request = { schemaVersion: 1, type: "startRun", requestId: "64869872-aaf9-4e4f-99df-621722bbac06", driverOperatingGrant: GRANT, routeVersionId: s.version, capturedAtMs: now, serviceDate: localDate(now, "UTC"), serviceTimezone: "UTC" };
    const reply = await post(s.t, "/device/v1/trip-events", request);
    expect(reply.status).toBe(200);
    expect(reply.body.preparedRoster).toMatchObject({ runId: reply.body.runId, routeVersionId: s.version, students: [{ assignmentId: s.assignment, checkIn: null }] });
    await s.t.run((ctx) => ctx.db.patch(s.grant, { expiresAtMs: now - 1 }));
    const retry = await post(s.t, "/device/v1/trip-events", request);
    expect(retry.body.runId).toBe(reply.body.runId);
    expect(retry.body).not.toHaveProperty("preparedRoster");
  });
});
