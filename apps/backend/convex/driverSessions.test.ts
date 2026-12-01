import { localDate } from "@itssb/contracts";
import { api, internal } from "./_generated/api";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "./lib/deviceAuth";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const DEVICE = "EXAMPLE_DEVICE_CREDENTIAL_".padEnd(64, "0");
const CANDIDATE = "EXAMPLE_SHIFT_CANDIDATE_".padEnd(64, "0");
const PAIRING = "ABCD234567";
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("users", { tokenIdentifier: "test|staff", role: "staff", displayName: "Riley Staff" });
    const driverId = await ctx.db.insert("users", { tokenIdentifier: "unlinked:dana", role: "driver", displayName: "Dana Driver" });
    const deviceId = await ctx.db.insert("devices", { label: "Fictional bus", credentialHash: await sha256Hex(DEVICE), revoked: false });
    const versionId = await ctx.db.insert("routeVersions", { label: "Route 17 Morning", path: [] });
    return { staffId, driverId, deviceId, versionId };
  });
  const post = (body: Record<string, unknown>, credential = DEVICE) => t.fetch("/device/v1/driver-session", {
    method: "POST", headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" },
    body: JSON.stringify({ schemaVersion: 1, ...body }),
  });
  const prepare = async (requestId = "fictional_shift_1", pairingCode = PAIRING) => {
    const response = await post({ operation: "prepare", requestId,
      candidateHash: await sha256Hex(CANDIDATE + requestId), pairingHash: await sha256Hex(pairingCode) });
    return await response.json();
  };
  const approve = (extra: Record<string, unknown> = {}) => t.withIdentity({ tokenIdentifier: "test|staff" })
    .mutation(api.driverSessions.approve, { deviceId: ids.deviceId, driverUserId: ids.driverId,
      pairingCode: PAIRING, routeVersionIds: [ids.versionId], ttlMs: 4 * 3600_000, ...extra });
  const start = (grant: string, requestId: string, credential = DEVICE) => t.fetch("/device/v1/trip-events", {
    method: "POST", headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" },
    body: JSON.stringify({ schemaVersion: 1, type: "startRun", requestId, driverOperatingGrant: grant,
      routeVersionId: ids.versionId, serviceDate: localDate(Date.now(), "America/New_York"),
      serviceTimezone: "America/New_York", capturedAtMs: Date.now() }),
  });
  return { t, ...ids, post, prepare, approve, start };
}

describe("staff-approved device shift sessions", () => {
  it("a provisioned device can request office approval without gaining a driver grant", async () => {
    const { t, post } = await setup();
    const res = await post({ operation: "prepare", requestId: "fictional_shift_1", candidateHash: await sha256Hex(CANDIDATE), pairingHash: await sha256Hex(PAIRING) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ schemaVersion: 1, status: "pending", requestId: "fictional_shift_1" });
    expect(await t.run((ctx) => ctx.db.query("driverGrants").collect())).toEqual([]);
  });
});

it("denies anonymous and non-staff approval without leaking a pending request", async () => {
  const { t, deviceId, driverId, versionId, prepare, post } = await setup();
  await prepare();
  const args = { deviceId, driverUserId: driverId, pairingCode: PAIRING, routeVersionIds: [versionId], ttlMs: 3600_000 };
  expect(await t.mutation(api.driverSessions.approve, args)).toMatchObject({ status: "access_unavailable" });
  for (const tokenIdentifier of ["test|unknown", "unlinked:dana", "test|family"]) {
    const caller = t.withIdentity({ tokenIdentifier });
    expect(await caller.mutation(api.driverSessions.approve, args)).toMatchObject({ status: "access_unavailable" });
    expect(await caller.query(api.driverSessions.forStaff, { deviceId, requestId: "fictional_shift_1" }))
      .toMatchObject({ status: "access_unavailable" });
  }
  expect((await post({ operation: "check", requestId: "fictional_shift_1" }, "z".repeat(64))).status).toBe(401);
  expect(await t.run(ctx => ctx.db.query("driverGrants").collect())).toEqual([]);
});

it("replays preparation, approval, download and installation without reissuing or extending the grant", async () => {
  const { t, prepare, approve, post, deviceId } = await setup();
  const pending = await prepare();
  expect(await prepare()).toMatchObject({ ...pending, serverNowMs: expect.any(Number) });
  const issued = await approve();
  if (!("grant" in issued)) throw new Error("approval missing");
  expect(issued.status).toBe("approved");
  expect(await approve()).toMatchObject({ ...issued, serverNowMs: expect.any(Number) });
  const ack = { operation: "acknowledge", requestId: "fictional_shift_1", grantId: issued.grant.grantId };
  const downloaded = await (await post({ ...ack, stage: "downloaded" })).json();
  expect(downloaded.status).toBe("downloaded");
  expect(await (await post({ ...ack, stage: "downloaded" })).json()).toMatchObject({ downloadedAtMs: downloaded.downloadedAtMs });
  const installed = await (await post({ ...ack, stage: "installed" })).json();
  expect(installed.status).toBe("installed");
  expect(await (await post({ ...ack, stage: "installed" })).json()).toMatchObject({ installedAtMs: installed.installedAtMs });
  const staff = await t.withIdentity({ tokenIdentifier: "test|staff" }).query(api.driverSessions.forStaff, { deviceId, requestId: "fictional_shift_1" });
  expect(staff).toMatchObject({ status: "installed", installedAtMs: installed.installedAtMs });
  for (const reply of [pending, issued, downloaded, installed, staff]) {
    const wire = JSON.stringify(reply);
    for (const secret of [CANDIDATE, await sha256Hex(CANDIDATE + "fictional_shift_1"), await sha256Hex(PAIRING)]) {
      expect(wire).not.toContain(secret);
    }
    expect(wire).not.toContain("pin");
  }
  const grants = await t.run(ctx => ctx.db.query("driverGrants").collect());
  expect(grants).toHaveLength(1);
  expect(grants[0]!.tokenHash).toBe(await sha256Hex(CANDIDATE + "fictional_shift_1"));
});

it("requires an installed acknowledgement before the candidate can start a trip", async () => {
  const { prepare, approve, post, start } = await setup();
  await prepare();
  const candidate = CANDIDATE + "fictional_shift_1";
  expect((await start(candidate, "00000000-0000-4000-8000-000000000001")).status).toBe(403);
  const issued = await approve();
  if (!("grant" in issued)) throw new Error("approval missing");
  expect((await start(candidate, "00000000-0000-4000-8000-000000000002")).status).toBe(403);
  const ack = { operation: "acknowledge", requestId: "fictional_shift_1", grantId: issued.grant.grantId };
  expect(await (await post({ ...ack, stage: "installed" })).json()).toMatchObject({ status: "refused", code: "not_downloaded" });
  await post({ ...ack, stage: "downloaded" });
  await post({ ...ack, stage: "installed" });
  expect((await start(candidate, "00000000-0000-4000-8000-000000000003")).status).toBe(200);
});

it("rejects changed request material, changed approval intent, wrong buses and wrong acknowledgements", async () => {
  const { prepare, approve, post, deviceId } = await setup();
  await prepare();
  expect(await (await post({ operation: "prepare", requestId: "fictional_shift_1", candidateHash: "a".repeat(64), pairingHash: await sha256Hex(PAIRING) })).json())
    .toMatchObject({ status: "refused", code: "request_id_conflict" });
  expect(await approve({ deviceId: "not_a_device" })).toMatchObject({ status: "refused", code: "pairing_unavailable" });
  await approve();
  expect(await approve({ ttlMs: 8 * 3600_000 })).toMatchObject({ status: "refused", code: "request_id_conflict" });
  expect(await (await post({ operation: "acknowledge", requestId: "fictional_shift_1", grantId: deviceId, stage: "installed" })).json())
    .toMatchObject({ status: "refused", code: "invalid_request" });
});

it("rechecks the authenticated device credential at commit and fences rotation before approval", async () => {
  const { t, deviceId, post, prepare, approve } = await setup();
  await prepare();
  await t.run(ctx => ctx.db.patch(deviceId, { credentialHash: "rotated" }));
  expect((await post({ operation: "check", requestId: "fictional_shift_1" })).status).toBe(401);
  expect(await approve()).toMatchObject({ status: "revoked" });
  await expect(t.mutation(internal.driverSessions.exchange, { deviceId, credentialHash: await sha256Hex(DEVICE),
    body: { operation: "prepare", requestId: "queued_before_rotation", candidateHash: "a".repeat(64), pairingHash: "b".repeat(64) } }))
    .rejects.toThrow("DEVICE_NOT_AUTHORIZED");
  expect(await t.run(ctx => ctx.db.query("driverGrants").collect())).toEqual([]);
});

it("requires new staff approval after rotating the device credential, even with the old candidate", async () => {
  const { t, deviceId, prepare, approve, post, start } = await setup();
  await prepare();
  const issued = await approve();
  if (!("grant" in issued)) throw new Error("approval missing");
  const ack = { operation: "acknowledge", requestId: "fictional_shift_1", grantId: issued.grant.grantId };
  await post({ ...ack, stage: "downloaded" });
  await post({ ...ack, stage: "installed" });
  const rotated = "EXAMPLE_ROTATED_DEVICE_".padEnd(64, "0");
  await t.run(async ctx => ctx.db.patch(deviceId, { credentialHash: await sha256Hex(rotated) }));
  expect((await start(CANDIDATE + "fictional_shift_1", "00000000-0000-4000-8000-000000000010", rotated)).status).toBe(403);
  expect(await (await post({ operation: "check", requestId: "fictional_shift_1" }, rotated)).json()).toMatchObject({ status: "revoked" });
});

it("does not approve expired requests, revive expired or revoked grants, or accept an unknown route", async () => {
  const { t, prepare, approve, post } = await setup();
  await prepare();
  const row = (await t.run(ctx => ctx.db.query("driverSessions").collect()))[0];
  await t.run(ctx => ctx.db.patch(row!._id, { pairingExpiresAtMs: Date.now() - 1 }));
  expect(await approve()).toMatchObject({ status: "expired" });
  await prepare("fictional_shift_2", "ABCD234568");
  expect(await approve({ pairingCode: "ABCD234568", routeVersionIds: ["unknown_route"] }))
    .toMatchObject({ status: "refused", code: "route_version_unavailable" });
  const issued = await approve({ pairingCode: "ABCD234568" });
  if (!("grant" in issued)) throw new Error("approval missing");
  const grant = (await t.run(ctx => ctx.db.query("driverGrants").collect()))[0];
  await t.run(ctx => ctx.db.patch(grant!._id, { expiresAtMs: Date.now() - 1 }));
  expect(await approve({ pairingCode: "ABCD234568" })).toMatchObject({ status: "expired" });
  expect(await (await post({ operation: "check", requestId: "fictional_shift_2" })).json()).toMatchObject({ status: "expired" });
  await t.run(ctx => ctx.db.patch(grant!._id, { revoked: true, expiresAtMs: Date.now() + 3600_000 }));
  expect(await approve({ pairingCode: "ABCD234568" })).toMatchObject({ status: "revoked" });
  expect(await t.run(ctx => ctx.db.query("driverGrants").collect())).toHaveLength(1);
});

it("replaces the prior installed grant only once the new bus installation is acknowledged", async () => {
  const { t, prepare, approve, post } = await setup();
  await prepare();
  const first = await approve();
  if (!("grant" in first)) throw new Error("approval missing");
  const ackFirst = { operation: "acknowledge", requestId: "fictional_shift_1", grantId: first.grant.grantId };
  await post({ ...ackFirst, stage: "downloaded" });
  await post({ ...ackFirst, stage: "installed" });
  await prepare("fictional_shift_2", "ABCD234568");
  const second = await approve({ pairingCode: "ABCD234568" });
  if (!("grant" in second)) throw new Error("approval missing");
  let grants = await t.run(ctx => ctx.db.query("driverGrants").collect());
  expect(grants.find(g => g._id === first.grant.grantId)?.revoked).toBe(false);
  expect(await (await post({ ...ackFirst, stage: "installed" })).json()).toMatchObject({ status: "superseded" });
  const ackSecond = { operation: "acknowledge", requestId: "fictional_shift_2", grantId: second.grant.grantId };
  await post({ ...ackSecond, stage: "downloaded" });
  expect(await (await post({ ...ackSecond, stage: "installed" })).json()).toMatchObject({ status: "installed" });
  grants = await t.run(ctx => ctx.db.query("driverGrants").collect());
  expect(grants.find(g => g._id === first.grant.grantId)?.revoked).toBe(true);
  expect(grants.find(g => g._id === second.grant.grantId)?.revoked).toBe(false);
  expect((await t.run(ctx => ctx.db.query("auditLog").collect())).filter(a => a.action === "driverSessions.replace"))
    .toEqual([expect.objectContaining({ actor: expect.objectContaining({ kind: "device" }) })]);
});

it("isolates device checks and acknowledgements even when another bus knows the request ID", async () => {
  const { t, prepare, approve, post } = await setup();
  await prepare();
  const issued = await approve();
  if (!("grant" in issued)) throw new Error("approval missing");
  const otherCredential = "fictional_other_bus_" + "x".repeat(48);
  await t.run(async ctx => { await ctx.db.insert("devices", { label: "Other fictional bus", credentialHash: await sha256Hex(otherCredential), revoked: false }); });
  for (const body of [{ operation: "check" }, { operation: "acknowledge", stage: "installed", grantId: issued.grant.grantId }]) {
    expect(await (await post({ ...body, requestId: "fictional_shift_1" }, otherCredential)).json())
      .toMatchObject({ status: "refused", code: "not_found" });
  }
});

it("blocks a first preparation, approval and installation during an active trip but preserves exact receipt retries", async () => {
  const { t, deviceId, versionId, driverId, prepare, approve, post, start } = await setup();
  const run = await t.run(ctx => ctx.db.insert("runs", { deviceId, routeVersionId: versionId, driverUserId: driverId, state: "active", serviceDate: "2026-11-30", startRequestId: "fictional_prior_start" }));
  expect(await prepare()).toMatchObject({ status: "refused", code: "trip_in_progress" });
  await t.run(ctx => ctx.db.patch(run, { state: "completed" }));
  await prepare();
  await t.run(ctx => ctx.db.patch(run, { state: "active" }));
  expect(await approve()).toMatchObject({ status: "refused", code: "trip_in_progress" });
  await t.run(ctx => ctx.db.patch(run, { state: "completed" }));
  const issued = await approve();
  if (!("grant" in issued)) throw new Error("approval missing");
  const ack = { operation: "acknowledge", requestId: "fictional_shift_1", grantId: issued.grant.grantId };
  await post({ ...ack, stage: "downloaded" });
  await t.run(ctx => ctx.db.patch(run, { state: "active" }));
  expect(await (await post({ ...ack, stage: "installed" })).json()).toMatchObject({ status: "refused", code: "trip_in_progress" });
  await t.run(ctx => ctx.db.patch(run, { state: "completed" }));
  const installed = await (await post({ ...ack, stage: "installed" })).json();
  expect((await start(CANDIDATE + "fictional_shift_1", "00000000-0000-4000-8000-000000000009")).status).toBe(200);
  expect(await (await post({ ...ack, stage: "installed" })).json()).toMatchObject({ status: "installed", installedAtMs: installed.installedAtMs });
});

it("fences revoked devices and drivers whose role was removed", async () => {
  const { t, deviceId, driverId, prepare, approve, post } = await setup();
  await prepare();
  await t.run(ctx => ctx.db.patch(deviceId, { revoked: true }));
  expect((await post({ operation: "check", requestId: "fictional_shift_1" })).status).toBe(401);
  expect(await approve()).toMatchObject({ status: "revoked" });
  await t.run(ctx => ctx.db.patch(deviceId, { revoked: false }));
  await t.run(ctx => ctx.db.patch(driverId, { role: "family" }));
  expect(await approve()).toMatchObject({ status: "refused", code: "driver_not_found" });
});

it.each([0, -1, 16 * 3600_000 + 1])("refuses an invalid approval lifetime %s", async ttlMs => {
  const { prepare, approve } = await setup();
  await prepare();
  expect(await approve({ ttlMs })).toMatchObject({ status: "refused", code: "invalid_ttl" });
});

it("limits new preparations and refuses reused candidate or pairing hashes", async () => {
  const { prepare, post } = await setup();
  await prepare();
  expect(await (await post({ operation: "prepare", requestId: "reused_candidate", candidateHash: await sha256Hex(CANDIDATE + "fictional_shift_1"), pairingHash: "f".repeat(64) })).json()).toMatchObject({ code: "candidate_used" });
  expect(await (await post({ operation: "prepare", requestId: "reused_pairing", candidateHash: "e".repeat(64), pairingHash: await sha256Hex(PAIRING) })).json()).toMatchObject({ code: "pairing_conflict" });
  for (let i = 2; i <= 5; i++) expect(await prepare(`fictional_shift_${i}`, `BCDE23456${i + 2}`)).toMatchObject({ status: "pending" });
  expect(await prepare("fictional_shift_6", "ABCD234569")).toMatchObject({ code: "too_many_requests" });
});

it("keeps HTTP credential, schema and bounded-body validation on the real endpoint", async () => {
  const { t, post } = await setup();
  expect((await post({ schemaVersion: 2 })).status).toBe(400);
  expect((await post({ schemaVersion: 1, padding: "x".repeat(4096) })).status).toBe(413);
  const malformed = await t.fetch("/device/v1/driver-session", { method: "POST", headers: { Authorization: `Bearer ${DEVICE}` }, body: "{" });
  expect(malformed.status).toBe(400);
  expect((await t.fetch("/device/v1/driver-session", { method: "POST", body: "{}" })).status).toBe(401);
});
