import { STAFF_INVENTORY_PAGE_SIZE } from "@itssb/contracts";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { DRIVER_ROW_GRANT_LIMIT, END_AFTER_GRANT_EXPIRY_MS, FINISHING_CHECK_LIMIT } from "./driverGrants";
import schema from "./schema";

/**
 * Paged staff inventories (docs/08 §11): every device, driver and current
 * grant is reachable past the 500-record snapshots, and "no current grant"
 * comes from a lookup scoped to the driver. Fictional people and places only.
 */

const modules = import.meta.glob("./**/*.ts");
const STAFF = "test|staff";
const FAMILY = "test|family";
const HOUR = 60 * 60 * 1000;
const pad = (i: number) => String(i).padStart(3, "0");

async function setup() {
  const t = convexTest(schema, modules);
  const staffId = await t.run(async (ctx) => {
    await ctx.db.insert("users", { tokenIdentifier: FAMILY, role: "family", displayName: "Quinn Parent" });
    return ctx.db.insert("users", { tokenIdentifier: STAFF, role: "staff", displayName: "Riley Staff" });
  });
  return { t, staffId, staff: t.withIdentity({ tokenIdentifier: STAFF }), family: t.withIdentity({ tokenIdentifier: FAMILY }) };
}
type T = Awaited<ReturnType<typeof setup>>["t"];

/** Inserts `count` devices named "Example device 000"… in name order; `special` renames some. */
async function insertDevices(t: T, count: number, special: Record<number, { label: string; busLabel?: string }> = {}) {
  return t.run(async (ctx) => {
    const ids: Id<"devices">[] = [];
    for (let i = 0; i < count; i++) {
      ids.push(await ctx.db.insert("devices", { label: `Example device ${pad(i)}`, credentialHash: `fictional-${i}`, revoked: false, ...special[i] }));
    }
    return ids;
  });
}

async function insertDrivers(t: T, count: number, special: Record<number, string> = {}) {
  return t.run(async (ctx) => {
    const ids: Id<"users">[] = [];
    for (let i = 0; i < count; i++) {
      ids.push(await ctx.db.insert("users", { tokenIdentifier: `unlinked:fictional-${i}`, role: "driver", displayName: special[i] ?? `Driver Example ${pad(i)}` }));
    }
    return ids;
  });
}

type Page<K extends string> = { status: string; nextCursor?: string | null } & Partial<Record<K, { deviceId?: string; userId?: string; label?: string; displayName?: string }[]>>;

/** Follows `nextCursor` to the end and returns each page's rows. */
async function everyPage<K extends string>(key: K, read: (cursor: string | undefined) => Promise<Page<K>>) {
  const pages: NonNullable<Page<K>[K]>[] = [];
  let cursor: string | undefined;
  for (;;) {
    const result = await read(cursor);
    if (result.status !== "ready") throw Error(`expected ready, got ${result.status}`);
    const rows = result[key];
    if (!rows) throw Error("missing rows");
    expect(rows.length).toBeLessThanOrEqual(STAFF_INVENTORY_PAGE_SIZE);
    pages.push(rows);
    if (!result.nextCursor) return pages;
    cursor = result.nextCursor;
  }
}

describe("fleet.pageDevices", () => {
  it("reaches the 501st device, which the 500-device snapshot leaves out, and staff can manage it", async () => {
    const { t, staff } = await setup();
    const ids = await insertDevices(t, 530);
    const snapshot = await staff.query(api.fleet.listDevices, {});
    if (snapshot.status !== "ready") throw Error("snapshot failed");
    expect(snapshot.devices).toHaveLength(500);
    expect(snapshot.devices.some((d) => d.deviceId === ids[500])).toBe(false);

    const pages = await everyPage("devices", (cursor) => staff.query(api.fleet.pageDevices, { cursor }));
    expect(pages).toHaveLength(22);
    expect(pages.flat().map((d) => d.label)).toEqual(Array.from({ length: 530 }, (_, i) => `Example device ${pad(i)}`));
    expect(pages[20]!.map((d) => d.deviceId)).toContain(ids[500]);

    // The 501st device is managed by its ID like any other.
    expect(await staff.mutation(api.fleet.setBusLabel, { deviceId: ids[500]!, busLabel: "Bus 501" })).toMatchObject({ status: "ok" });
    const rotated = await staff.action(api.fleet.rotateDeviceCredential, { deviceId: ids[500]! });
    expect(rotated).toMatchObject({ status: "issued", deviceId: ids[500] });
    expect(await staff.mutation(api.fleet.revokeDevice, { deviceId: ids[500]! })).toMatchObject({ status: "ok" });
    const found = await staff.query(api.fleet.pageDevices, { text: "501", field: "busLabel" });
    expect(found).toMatchObject({ status: "ready", devices: [{ deviceId: ids[500], busLabel: "Bus 501", revoked: true }], nextCursor: null });
    expect(JSON.stringify(found)).not.toContain("credentialHash");
  });

  it("searches device names and bus names on the server beyond the first page", async () => {
    const { t, staff } = await setup();
    const ids = await insertDevices(t, 530, { 515: { label: "Harbor Pi", busLabel: "Bus 77" } });
    const first = await staff.query(api.fleet.pageDevices, {});
    if (first.status !== "ready") throw Error("page failed");
    expect(first.devices.some((d) => d.deviceId === ids[515])).toBe(false);

    const byName = await staff.query(api.fleet.pageDevices, { text: "  Harbor ", field: "label" });
    expect(byName).toMatchObject({ status: "ready", devices: [{ deviceId: ids[515], label: "Harbor Pi" }], nextCursor: null });
    const byBus = await staff.query(api.fleet.pageDevices, { text: "77", field: "busLabel" });
    expect(byBus).toMatchObject({ status: "ready", devices: [{ deviceId: ids[515], busLabel: "Bus 77" }], nextCursor: null });
    // Without a field, a search matches device names only.
    const nameOnly = await staff.query(api.fleet.pageDevices, { text: "77" });
    expect(nameOnly.status === "ready" && nameOnly.devices.some((d) => d.deviceId === ids[515])).toBe(false);

    // A search that matches many devices pages too, without repeating one.
    const matches = (await everyPage("devices", (cursor) => staff.query(api.fleet.pageDevices, { text: "Example", cursor }))).flat();
    expect(matches).toHaveLength(529);
    expect(new Set(matches.map((d) => d.deviceId)).size).toBe(529);
  });

  it("denies a non-staff caller first, then refuses a search the server cannot run instead of failing", async () => {
    const { t, staff, family } = await setup();
    await insertDevices(t, 3);
    const long = "x".repeat(81);
    // Under 80 characters, but over the 16 search terms a search index accepts.
    const wordy = Array.from({ length: 17 }, (_, i) => `w${i}`).join(" ");
    const hyphenated = Array.from({ length: 9 }, (_, i) => `pi-${i}`).join(" ");
    const refused = { status: "refused", code: "invalid_search", message: expect.stringContaining("16 words") };
    for (const text of [long, wordy, hyphenated, "?!"]) {
      expect(await family.query(api.fleet.pageDevices, { text })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
      expect(await staff.query(api.fleet.pageDevices, { text })).toMatchObject(refused);
      expect(await staff.query(api.fleet.pageDrivers, { text })).toMatchObject(refused);
    }
    expect(await t.query(api.fleet.pageDevices, {})).toMatchObject({ status: "access_unavailable", reason: "unauthenticated" });
    const sixteen = Array.from({ length: 16 }, (_, i) => `w${i}`).join(" ");
    expect(await staff.query(api.fleet.pageDevices, { text: sixteen })).toMatchObject({ status: "ready" });
  });
});

describe("fleet.pageDrivers", () => {
  it("reaches the 501st driver, searches names on the server, and lists drivers only", async () => {
    const { t, staff, family } = await setup();
    const ids = await insertDrivers(t, 530, { 512: "Zuri Harbor" });
    const snapshot = await staff.query(api.fleet.listDrivers, {});
    if (snapshot.status !== "ready") throw Error("snapshot failed");
    expect(snapshot.drivers).toHaveLength(500);
    expect(snapshot.drivers.some((d) => d.userId === ids[500])).toBe(false);

    const pages = await everyPage("drivers", (cursor) => staff.query(api.fleet.pageDrivers, { cursor }));
    const rows = pages.flat();
    expect(rows).toHaveLength(530);
    expect(rows.map((d) => d.userId)).not.toContain(undefined);
    expect(pages[20]!.map((d) => d.userId)).toContain(ids[500]);
    expect(rows.some((d) => d.displayName === "Riley Staff" || d.displayName === "Quinn Parent")).toBe(false);

    const found = await staff.query(api.fleet.pageDrivers, { text: "zuri" });
    expect(found).toMatchObject({ status: "ready", drivers: [{ userId: ids[512], displayName: "Zuri Harbor" }], nextCursor: null });
    // A family member with a matching name is never a driver result.
    const quinn = await staff.query(api.fleet.pageDrivers, { text: "Quinn" });
    expect(quinn).toMatchObject({ status: "ready", drivers: [], nextCursor: null });
    expect(await family.query(api.fleet.pageDrivers, { text: "x".repeat(81) })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
  });
});

/** A bus, two drivers and an approved route, for grant lookups. */
async function grantFixture(t: T) {
  return t.run(async (ctx) => {
    const bench = await ctx.db.insert("devices", { label: "Bench Pi", credentialHash: "fictional-bench", revoked: false });
    const spare = await ctx.db.insert("devices", { label: "Spare Pi", credentialHash: "fictional-spare", revoked: false });
    const dana = await ctx.db.insert("users", { tokenIdentifier: "unlinked:dana", role: "driver", displayName: "Dana Driver" });
    const morgan = await ctx.db.insert("users", { tokenIdentifier: "unlinked:morgan", role: "driver", displayName: "Morgan Driver" });
    const route = await ctx.db.insert("routeVersions", { label: "Route 17 Morning", path: [] });
    return { bench, spare, dana, morgan, route };
  });
}

const byId = (gs: { grantId: string }[]) => gs.map((g) => g.grantId).toSorted();

const grantRow = (g: { deviceId: Id<"devices">; driverUserId: Id<"users">; routeVersionIds: Id<"routeVersions">[] }, i: number, expiresAtMs: number, revoked = false) => ({
  ...g, tokenHash: `fictional-grant-${i}`, issuedAtMs: expiresAtMs - 4 * HOUR, expiresAtMs, revoked,
});

/** Route names a grant accounts for: listed, plus those counted but not read. */
const namedRoutes = (g: { routeVersions: unknown[]; moreRouteVersions?: number }) => g.routeVersions.length + (g.moreRouteVersions ?? 0);

/**
 * Convex's real read limits, 60 long route versions and 25 drivers whose grants
 * each name 20 of them. Each version carries its recorded path, so a label costs
 * the whole document: about 39 KB here, so reading every label would take about
 * 56 MiB for one page of drivers and 19 MiB for driver 000's 25 grants.
 */
async function longRoutesFixture() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const nowMs = Date.now();
  const drivers = await t.run(async (ctx) => {
    await ctx.db.insert("users", { tokenIdentifier: STAFF, role: "staff", displayName: "Riley Staff" });
    const path = Array.from({ length: 1000 }, (_, i) => ({ latitude: 34 + i / 10_000, longitude: -84 + i / 10_000 }));
    const versions: Id<"routeVersions">[] = [];
    for (let i = 0; i < 60; i++) versions.push(await ctx.db.insert("routeVersions", { label: `Example route ${pad(i)}`, path }));
    const bench = await ctx.db.insert("devices", { label: "Bench Pi", credentialHash: "fictional-bench", revoked: false });
    const ids: Id<"users">[] = [];
    for (let d = 0; d < 25; d++) {
      const driver = await ctx.db.insert("users", { tokenIdentifier: `unlinked:fictional-${d}`, role: "driver", displayName: `Driver Example ${pad(d)}` });
      ids.push(driver);
      for (let g = 0; g < (d === 0 ? 25 : 3); g++) {
        const routeVersionIds = Array.from({ length: 20 }, (_, k) => versions[(d * 7 + g * 3 + k) % 60]!);
        await ctx.db.insert("driverGrants", grantRow({ deviceId: bench, driverUserId: driver, routeVersionIds }, d * 100 + g, nowMs + (g + 1) * HOUR));
      }
    }
    return ids;
  });
  return { staff: t.withIdentity({ tokenIdentifier: STAFF }), drivers };
}

describe("one driver's current grants", () => {
  it("shows a driver's grant that 500 earlier-expiring grants push out of the fleet-wide list, and its revocation", async () => {
    const { t, staff } = await setup();
    const f = await grantFixture(t);
    const nowMs = Date.now();
    const danaGrant = await t.run(async (ctx) => {
      for (let i = 0; i < 500; i++) {
        await ctx.db.insert("driverGrants", grantRow({ deviceId: f.spare, driverUserId: f.morgan, routeVersionIds: [f.route] }, i, nowMs + HOUR + i * 1000));
      }
      return ctx.db.insert("driverGrants", grantRow({ deviceId: f.bench, driverUserId: f.dana, routeVersionIds: [f.route] }, 999, nowMs + 10 * HOUR));
    });
    const fleetWide = await staff.query(api.driverGrants.listForStaff, {});
    if (fleetWide.status !== "ready") throw Error("list failed");
    expect(fleetWide.grants).toHaveLength(500);
    expect(fleetWide.grants.some((g) => g.grantId === danaGrant)).toBe(false);

    expect(await staff.query(api.driverGrants.forDriver, { driverUserId: f.dana })).toMatchObject({
      status: "ready", driver: { userId: f.dana, displayName: "Dana Driver" }, nextCursor: null, finishingComplete: true,
      grants: [{ grantId: danaGrant, deviceLabel: "Bench Pi", routeVersions: [{ label: "Route 17 Morning" }] }],
    });
    const rows = await staff.query(api.fleet.pageDrivers, {});
    if (rows.status !== "ready") throw Error("drivers failed");
    expect(rows.drivers.find((d) => d.userId === f.dana)?.currentGrants).toMatchObject({ complete: true, grants: [{ grantId: danaGrant }] });
    const morganRow = rows.drivers.find((d) => d.userId === f.morgan)?.currentGrants;
    expect(morganRow?.complete).toBe(false);
    expect(morganRow?.grants).toHaveLength(DRIVER_ROW_GRANT_LIMIT);

    expect(await staff.mutation(api.driverGrants.revokeForStaff, { grantId: danaGrant })).toMatchObject({ status: "ok" });
    // Now the scoped lookup is the authority that Dana has none.
    expect(await staff.query(api.driverGrants.forDriver, { driverUserId: f.dana })).toMatchObject({ status: "ready", grants: [], nextCursor: null, finishingComplete: true });
    const after = await staff.query(api.fleet.pageDrivers, { text: "Dana" });
    expect(after).toMatchObject({ status: "ready", drivers: [{ userId: f.dana, currentGrants: { grants: [], complete: true } }] });
  });

  it("pages through one driver's current grants, latest expiry first, never revoked or expired ones", async () => {
    const { t, staff } = await setup();
    const f = await grantFixture(t);
    const nowMs = Date.now();
    await t.run(async (ctx) => {
      const base = { deviceId: f.bench, driverUserId: f.dana, routeVersionIds: [f.route] };
      for (let i = 0; i < 30; i++) await ctx.db.insert("driverGrants", grantRow(base, i, nowMs + (i + 1) * HOUR));
      for (let i = 0; i < 5; i++) await ctx.db.insert("driverGrants", grantRow(base, 100 + i, nowMs - (i + 1) * HOUR));
      for (let i = 0; i < 2; i++) await ctx.db.insert("driverGrants", grantRow(base, 200 + i, nowMs + 40 * HOUR, true));
    });
    const first = await staff.query(api.driverGrants.forDriver, { driverUserId: f.dana });
    if (first.status !== "ready" || !first.nextCursor) throw Error("expected a first page with more");
    expect(first.grants).toHaveLength(25);
    expect(first.grants[0]!.expiresAtMs).toBe(nowMs + 30 * HOUR);
    const second = await staff.query(api.driverGrants.forDriver, { driverUserId: f.dana, cursor: first.nextCursor });
    if (second.status !== "ready") throw Error("second page failed");
    expect(second.nextCursor).toBeNull();
    const all = [...first.grants, ...second.grants];
    expect(all.map((g) => g.expiresAtMs)).toEqual(Array.from({ length: 30 }, (_, i) => nowMs + (30 - i) * HOUR));
  });

  it("counts exactly the grants the fleet-wide list counts as current, including a finishing shift", async () => {
    const { t, staff } = await setup();
    const f = await grantFixture(t);
    const nowMs = Date.now();
    const ids = await t.run(async (ctx) => {
      const g = (driverUserId: Id<"users">, deviceId: Id<"devices">, i: number, expiresAtMs: number, revoked = false) =>
        ctx.db.insert("driverGrants", grantRow({ deviceId, driverUserId, routeVersionIds: [f.route] }, i, expiresAtMs, revoked));
      const danaCurrent = await g(f.dana, f.bench, 1, nowMs + 2 * HOUR);
      await g(f.dana, f.bench, 2, nowMs + 3 * HOUR, true);
      await g(f.dana, f.bench, 3, nowMs - END_AFTER_GRANT_EXPIRY_MS - HOUR);
      const morganCurrent = await g(f.morgan, f.spare, 4, nowMs + 5 * HOUR);
      // Expired an hour ago, but it started the trip still running on the spare bus.
      const morganFinishing = await g(f.morgan, f.spare, 5, nowMs - HOUR);
      await g(f.morgan, f.spare, 6, nowMs - 2 * HOUR);
      const run = await ctx.db.insert("runs", { deviceId: f.spare, routeVersionId: f.route, state: "active", startRequestId: "fictional-start", startedAtMs: nowMs - 2 * HOUR, startGrantId: morganFinishing });
      return { danaCurrent, morganCurrent, morganFinishing, run };
    });
    const fleetWide = await staff.query(api.driverGrants.listForStaff, {});
    if (fleetWide.status !== "ready") throw Error("list failed");
    const scoped = [];
    for (const driverUserId of [f.dana, f.morgan]) {
      const r = await staff.query(api.driverGrants.forDriver, { driverUserId });
      if (r.status !== "ready") throw Error("lookup failed");
      scoped.push(...r.grants);
    }
    expect(byId(scoped)).toEqual(byId(fleetWide.grants));
    expect(byId(scoped)).toEqual([ids.danaCurrent, ids.morganCurrent, ids.morganFinishing].toSorted());
    expect(scoped.find((g) => g.grantId === ids.morganFinishing)?.finishingTrip).toEqual({
      runId: ids.run, routeLabel: "Route 17 Morning", endableUntilMs: nowMs - HOUR + END_AFTER_GRANT_EXPIRY_MS,
    });
  });

  it("checks only a bounded number of a driver's recently expired grants and says the check is incomplete", async () => {
    const { t, staff } = await setup();
    const f = await grantFixture(t);
    const nowMs = Date.now();
    const finishing = await t.run(async (ctx) => {
      for (let i = 0; i <= FINISHING_CHECK_LIMIT + 5; i++) {
        await ctx.db.insert("driverGrants", grantRow({ deviceId: f.bench, driverUserId: f.dana, routeVersionIds: [f.route] }, i, nowMs - 5 * HOUR + i));
      }
      const grantId = await ctx.db.insert("driverGrants", grantRow({ deviceId: f.spare, driverUserId: f.dana, routeVersionIds: [f.route] }, 500, nowMs - 10_000));
      await ctx.db.insert("runs", { deviceId: f.spare, routeVersionId: f.route, state: "active", startRequestId: "fictional-start", startedAtMs: nowMs - HOUR, startGrantId: grantId });
      return grantId;
    });
    // The most recently expired grants are checked first, so this finishing shift is found…
    const found = await staff.query(api.driverGrants.forDriver, { driverUserId: f.dana });
    if (found.status !== "ready") throw Error("lookup failed");
    expect(found.grants.map((g) => [g.grantId, Boolean(g.finishingTrip)])).toEqual([[finishing, true]]);
    expect(found.finishingComplete).toBe(false);
    expect(await staff.query(api.fleet.pageDrivers, { text: "Dana" })).toMatchObject({
      status: "ready", drivers: [{ currentGrants: { complete: false, grants: [{ grantId: finishing }] } }],
    });
    // …but one past the bound is not, and neither view claims the driver has none.
    await t.run((ctx) => ctx.db.patch(finishing, { expiresAtMs: nowMs - 5 * HOUR - 1000 }));
    expect(await staff.query(api.driverGrants.forDriver, { driverUserId: f.dana })).toMatchObject({
      status: "ready", grants: [], nextCursor: null, finishingComplete: false,
    });
    expect(await staff.query(api.fleet.pageDrivers, { text: "Dana" })).toMatchObject({
      status: "ready", drivers: [{ currentGrants: { complete: false, grants: [] } }],
    });
  });

  it("keeps the drivers page within a read budget however many trips are running", async () => {
    // A tight read budget stands in for Convex's per-query limit: no driver row may read every running trip.
    const t = convexTest({ schema, modules, transactionLimits: { documentsRead: 1_500 } });
    const staff = t.withIdentity({ tokenIdentifier: STAFF });
    const nowMs = Date.now();
    const dana = await t.run(async (ctx) => {
      await ctx.db.insert("users", { tokenIdentifier: STAFF, role: "staff", displayName: "Riley Staff" });
      const route = await ctx.db.insert("routeVersions", { label: "Route 17 Morning", path: [] });
      const bench = await ctx.db.insert("devices", { label: "Bench Pi", credentialHash: "fictional-bench", revoked: false });
      const driver = await ctx.db.insert("users", { tokenIdentifier: "unlinked:dana", role: "driver", displayName: "Dana Driver" });
      for (let i = 0; i <= FINISHING_CHECK_LIMIT + 5; i++) {
        await ctx.db.insert("driverGrants", grantRow({ deviceId: bench, driverUserId: driver, routeVersionIds: [route] }, i, nowMs - 5 * HOUR + i));
      }
      // 800 other buses, each running a trip that another driver's current shift started.
      const other = await ctx.db.insert("users", { tokenIdentifier: "unlinked:morgan", role: "driver", displayName: "Morgan Driver" });
      for (let i = 0; i < 800; i++) {
        const deviceId = await ctx.db.insert("devices", { label: `Example bus ${i}`, credentialHash: `fictional-${i}`, revoked: false });
        const grantId = await ctx.db.insert("driverGrants", grantRow({ deviceId, driverUserId: other, routeVersionIds: [route] }, 1000 + i, nowMs + HOUR));
        await ctx.db.insert("runs", { deviceId, routeVersionId: route, state: "active", startRequestId: `fictional-start-${i}`, startedAtMs: nowMs - HOUR, startGrantId: grantId });
      }
      return driver;
    });
    expect(await staff.query(api.fleet.pageDrivers, { text: "Dana" })).toMatchObject({
      status: "ready", drivers: [{ userId: dana, currentGrants: { grants: [], complete: false } }],
    });
    expect(await staff.query(api.driverGrants.forDriver, { driverUserId: dana })).toMatchObject({
      status: "ready", grants: [], nextCursor: null, finishingComplete: false,
    });
  });

  it("says the finishing check is incomplete on every page of a driver's grants", async () => {
    const { t, staff } = await setup();
    const f = await grantFixture(t);
    const nowMs = Date.now();
    await t.run(async (ctx) => {
      const base = { deviceId: f.bench, driverUserId: f.dana, routeVersionIds: [f.route] };
      for (let i = 0; i < 30; i++) await ctx.db.insert("driverGrants", grantRow(base, i, nowMs + (i + 1) * HOUR));
      for (let i = 0; i <= FINISHING_CHECK_LIMIT + 5; i++) await ctx.db.insert("driverGrants", grantRow(base, 100 + i, nowMs - 5 * HOUR + i));
    });
    const first = await staff.query(api.driverGrants.forDriver, { driverUserId: f.dana });
    if (first.status !== "ready" || !first.nextCursor) throw Error("expected a first page with more");
    expect(first.finishingComplete).toBe(false);
    const second = await staff.query(api.driverGrants.forDriver, { driverUserId: f.dana, cursor: first.nextCursor });
    expect(second).toMatchObject({ status: "ready", nextCursor: null, finishingComplete: false });
  });

  it("bounds the route documents a drivers page reads, however long the routes", async () => {
    const { staff } = await longRoutesFixture();
    const rows = await staff.query(api.fleet.pageDrivers, {});
    if (rows.status !== "ready") throw Error("drivers failed");
    expect(rows.drivers).toHaveLength(25);
    for (const row of rows.drivers) for (const g of row.currentGrants.grants) expect(namedRoutes(g)).toBe(20);
  }, 30_000);

  it("bounds the route documents a driver's own view reads, however long the routes", async () => {
    const { staff, drivers } = await longRoutesFixture();
    const own = await staff.query(api.driverGrants.forDriver, { driverUserId: drivers[0]! });
    if (own.status !== "ready") throw Error("lookup failed");
    expect(own.grants).toHaveLength(25);
    for (const g of own.grants) expect(namedRoutes(g)).toBe(20);
    expect(own.grants[0]!.routeVersions[0]).toMatchObject({ label: expect.stringMatching(/^Example route \d{3}$/) });
  }, 30_000);

  it("reads a finishing trip's route name before any grant's route names, so the trip's is never the one dropped", async () => {
    const { t, staff } = await setup();
    const nowMs = Date.now();
    const trip = await t.run(async (ctx) => {
      const bench = await ctx.db.insert("devices", { label: "Bench Pi", credentialHash: "fictional-bench", revoked: false });
      // 20 drivers ahead in name order whose grants name 40 different routes: the whole label budget.
      for (let d = 0; d < 20; d++) {
        const driver = await ctx.db.insert("users", { tokenIdentifier: `unlinked:fictional-${d}`, role: "driver", displayName: `Driver Example ${pad(d)}` });
        const a = await ctx.db.insert("routeVersions", { label: `Example route ${pad(2 * d)}`, path: [] });
        const b = await ctx.db.insert("routeVersions", { label: `Example route ${pad(2 * d + 1)}`, path: [] });
        await ctx.db.insert("driverGrants", grantRow({ deviceId: bench, driverUserId: driver, routeVersionIds: [a, b] }, d, nowMs + HOUR));
      }
      // Then a driver whose expired shift can still end the trip it started on its own route.
      const late = await ctx.db.insert("users", { tokenIdentifier: "unlinked:fictional-late", role: "driver", displayName: "Driver Example 020" });
      const spare = await ctx.db.insert("devices", { label: "Spare Pi", credentialHash: "fictional-spare", revoked: false });
      const tripRoute = await ctx.db.insert("routeVersions", { label: "Example trip route", path: [] });
      const grantId = await ctx.db.insert("driverGrants", grantRow({ deviceId: spare, driverUserId: late, routeVersionIds: [tripRoute] }, 99, nowMs - HOUR));
      await ctx.db.insert("runs", { deviceId: spare, routeVersionId: tripRoute, state: "active", startRequestId: "fictional-start", startedAtMs: nowMs - 2 * HOUR, startGrantId: grantId });
      return { late, grantId };
    });
    const rows = await staff.query(api.fleet.pageDrivers, {});
    if (rows.status !== "ready") throw Error("drivers failed");
    const late = rows.drivers.find((d) => d.userId === trip.late)?.currentGrants.grants.find((g) => g.grantId === trip.grantId);
    expect(late?.finishingTrip).toMatchObject({ routeLabel: "Example trip route" });
    expect(late?.finishingTrip?.routeLabelOmitted).toBeUndefined();
    // Every name is accounted for: listed, or counted as not read.
    for (const row of rows.drivers) for (const g of row.currentGrants.grants) expect(namedRoutes(g)).toBe(g.grantId === trip.grantId ? 1 : 2);
  });

  it("marks a finishing trip's route name as not loaded once a page has read its budget, never blank", async () => {
    const { t, staff } = await setup();
    const nowMs = Date.now();
    await t.run(async (ctx) => {
      // Three drivers with 14 trips each that their expired shifts can still end: 42 trip routes, over the 40-name budget.
      for (let d = 0; d < 3; d++) {
        const driver = await ctx.db.insert("users", { tokenIdentifier: `unlinked:fictional-${d}`, role: "driver", displayName: `Driver Example ${pad(d)}` });
        for (let k = 0; k < 14; k++) {
          const n = d * 14 + k;
          const device = await ctx.db.insert("devices", { label: `Example bus ${pad(n)}`, credentialHash: `fictional-${n}`, revoked: false });
          const route = await ctx.db.insert("routeVersions", { label: `Trip route ${pad(n)}`, path: [] });
          const grantId = await ctx.db.insert("driverGrants", grantRow({ deviceId: device, driverUserId: driver, routeVersionIds: [route] }, n, nowMs - HOUR - n * 1000));
          await ctx.db.insert("runs", { deviceId: device, routeVersionId: route, state: "active", startRequestId: `fictional-start-${n}`, startedAtMs: nowMs - 3 * HOUR, startGrantId: grantId });
        }
      }
    });
    const rows = await staff.query(api.fleet.pageDrivers, {});
    if (rows.status !== "ready") throw Error("drivers failed");
    const trips = rows.drivers.flatMap((d) => d.currentGrants.grants).map((g) => g.finishingTrip!);
    expect(trips).toHaveLength(42);
    expect(trips.filter((x) => x.routeLabelOmitted === true)).toEqual([
      expect.objectContaining({ routeLabel: null }), expect.objectContaining({ routeLabel: null }),
    ]);
    expect(trips.filter((x) => !x.routeLabelOmitted).every((x) => /^Trip route \d{3}$/.test(x.routeLabel ?? ""))).toBe(true);
  });

  it("answers not_found for an ID that is not a driver, and denies a non-staff caller first", async () => {
    const { t, staff, family, staffId } = await setup();
    await grantFixture(t);
    expect(await staff.query(api.driverGrants.forDriver, { driverUserId: staffId })).toMatchObject({ status: "not_found" });
    expect(await staff.query(api.driverGrants.forDriver, { driverUserId: "not-an-id" })).toMatchObject({ status: "not_found" });
    expect(await family.query(api.driverGrants.forDriver, { driverUserId: "not-an-id" })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
  });
});

describe("driverGrants.routeChoices", () => {
  it("lists current approved versions and routeless legacy versions, once each, and says when a list hit its bound", async () => {
    const { t, staff } = await setup();
    const ids = await t.run(async (ctx) => {
      const route = await ctx.db.insert("routes", { label: "Route 17 Morning", direction: "to_school", createdAtMs: 1 });
      await ctx.db.insert("routeVersions", { label: "Route 17 Morning", path: [], routeId: route, versionNumber: 1 });
      const current = await ctx.db.insert("routeVersions", { label: "Route 17 Morning", path: [], routeId: route, versionNumber: 2 });
      await ctx.db.patch(route, { currentVersionId: current });
      const legacy = await ctx.db.insert("routeVersions", { label: "Route 4 Afternoon", path: [] });
      // A route made later that adopted a legacy version as current.
      const adopted = await ctx.db.insert("routeVersions", { label: "Route 9 Midday", path: [] });
      await ctx.db.insert("routes", { label: "Route 9 Midday", direction: "from_school", createdAtMs: 2, currentVersionId: adopted });
      await ctx.db.insert("routes", { label: "Route 30", direction: "to_school", createdAtMs: 3 });
      return { current, legacy, adopted };
    });
    expect(await staff.query(api.driverGrants.routeChoices, {})).toMatchObject({
      status: "ready", complete: true,
      routeVersions: [
        { routeVersionId: ids.current, label: "Route 17 Morning", versionNumber: 2 },
        { routeVersionId: ids.legacy, label: "Route 4 Afternoon", versionNumber: null },
        { routeVersionId: ids.adopted, label: "Route 9 Midday", versionNumber: null },
      ],
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 500; i++) await ctx.db.insert("routes", { label: `Example route ${i}`, direction: "to_school", createdAtMs: 10 + i });
    });
    expect(await staff.query(api.driverGrants.routeChoices, {})).toMatchObject({ status: "ready", complete: false });
  });
});
