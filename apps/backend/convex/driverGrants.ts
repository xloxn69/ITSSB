import {
  type DriverCurrentGrants,
  type DriverGrantsResult,
  type DriverGrantSummary,
  type InventoryGrantSummary,
  type GrantableRouteVersion,
  type GrantIssuedResult,
  type GrantRefusalCode,
  type GrantRouteChoicesResult,
  type GrantRouteVersion,
  type ListDriverGrantsResult,
  MAX_GRANT_ROUTE_VERSIONS,
  type RevokeGrantResult,
  SCHEMA_VERSION,
  STAFF_SNAPSHOT_LIMIT,
} from "@itssb/contracts";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalAction, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { generateDeviceSecret, sha256Hex, stillAuthorized } from "./lib/deviceAuth";
import { isApprovedForNewRuns } from "./lib/routeVersions";
import { type AuditActor, type AuditExtra, accessUnavailable, audit, denied, insertAudit, staffCaller } from "./lib/staff";
import { okResult, refusedResult } from "./lib/staffResults";

/**
 * Driver operating grants (docs/07 §6, docs/08 §6).
 *
 * Staff issue one in the console (`issueForDriver`) for one driver, one
 * device and approved route versions, and install it in the Pi's drivers
 * file for legacy provisioning. Routine shifts use staff approval of a saved
 * bus request and explicit download/install receipts (`driverSessions`, docs/08 §7).
 * The internal `issue` remains for the command line and development seed.
 * Authority is short-lived, scoped, revocable, and stored only as a hash.
 */

/** Longest grant this function will issue: one long school day. */
export const MAX_GRANT_TTL_MS = 16 * 60 * 60 * 1000;

/** How far before the server clock a trip start may have been captured (tripEvents). */
export const MAX_START_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * Narrow completion (docs/08 §6): how long after its driver grant expires the
 * run that grant started may still be ended with it. Equal to the oldest start
 * capture the server accepts, so an end saved offline for a run started just
 * before expiry can still arrive. Only `endRun` of that one run on that device;
 * every other device action keeps refusing the expired grant, and a revoked
 * grant is refused outright.
 */
export const END_AFTER_GRANT_EXPIRY_MS = MAX_START_AGE_MS;

/**
 * Expired grants that may still end the active run they started under narrow
 * completion, so staff keep seeing (and can revoke) them. Found from the
 * active runs, so no number of other expired grants can hide one; the
 * deadline is inclusive, as in `endRun`.
 */
export async function grantsFinishingTrips(ctx: QueryCtx, nowMs: number): Promise<{ grant: Doc<"driverGrants">; run: Doc<"runs"> }[]> {
  // Every active run: a device has at most one, so the fleet bounds this and
  // no cap can leave a finishing grant out of the list.
  const active = await ctx.db.query("runs").withIndex("by_state", (q) => q.eq("state", "active")).collect();
  const found: { grant: Doc<"driverGrants">; run: Doc<"runs"> }[] = [];
  for (const run of active) {
    const grant = run.startGrantId ? await ctx.db.get(run.startGrantId) : null;
    if (!grant || grant.expiresAtMs > nowMs || nowMs > grant.expiresAtMs + END_AFTER_GRANT_EXPIRY_MS) continue;
    // Only a grant the bus could really end the trip with (the device checks below).
    const device = await ctx.db.get(run.deviceId);
    if (!device || device.revoked || !(await grantUsable(ctx, grant, device))) continue;
    found.push({ grant, run });
  }
  return found;
}

/**
 * Issues a grant and returns the secret once. An action, so the secret comes
 * from real randomness rather than a mutation's deterministic seed.
 */
export const issue = internalAction({
  args: {
    deviceId: v.id("devices"),
    driverUserId: v.id("users"),
    routeVersionIds: v.array(v.id("routeVersions")),
    ttlMs: v.number(),
  },
  handler: async (ctx, args): Promise<{ grant: string; expiresAtMs: number }> => {
    const grant = generateDeviceSecret();
    const expiresAtMs: number = await ctx.runMutation(internal.driverGrants.insert, {
      ...args,
      tokenHash: await sha256Hex(grant),
      nowMs: Date.now(),
    });
    return { grant, expiresAtMs };
  },
});

export const insert = internalMutation({
  args: {
    tokenHash: v.string(),
    deviceId: v.id("devices"),
    driverUserId: v.id("users"),
    routeVersionIds: v.array(v.id("routeVersions")),
    ttlMs: v.number(),
    nowMs: v.number(),
  },
  handler: async (ctx, args) => await insertGrant(ctx, args),
});

/** Checks and inserts one grant; shared by `insert` and the dev seed's single transaction. */
export async function insertGrant(
  ctx: MutationCtx,
  {
    tokenHash,
    deviceId,
    driverUserId,
    routeVersionIds,
    ttlMs,
    nowMs,
  }: {
    tokenHash: string;
    deviceId: Id<"devices">;
    driverUserId: Id<"users">;
    routeVersionIds: Id<"routeVersions">[];
    ttlMs: number;
    nowMs: number;
  },
): Promise<number> {
    if (!(ttlMs > 0 && ttlMs <= MAX_GRANT_TTL_MS)) throw new ConvexError({ code: "INVALID_TTL" });
    if (routeVersionIds.length === 0) throw new ConvexError({ code: "NO_ROUTE_VERSIONS" });
    const [device, driver] = await Promise.all([ctx.db.get(deviceId), ctx.db.get(driverUserId)]);
    if (!device || device.revoked) throw new ConvexError({ code: "DEVICE_NOT_AUTHORIZED" });
    if (!driver || driver.role !== "driver") throw new ConvexError({ code: "NOT_A_DRIVER" });
    for (const id of routeVersionIds) {
      if (!(await ctx.db.get(id))) throw new ConvexError({ code: "UNKNOWN_ROUTE_VERSION" });
    }
    const { expiresAtMs } = await writeGrant(ctx, { tokenHash, deviceId, driverUserId, routeVersionIds, ttlMs, nowMs }, { kind: "system" });
    return expiresAtMs;
}

/** Staff actions come from the console; command-line and seed actions have no source. */
const sourceOf = (actor: AuditActor): AuditExtra => (actor.kind === "user" ? { source: "staff_web" } : {});

/** Inserts an already checked grant and its audit row. */
export async function writeGrant(
  ctx: MutationCtx,
  g: {
    tokenHash: string;
    deviceId: Id<"devices">;
    driverUserId: Id<"users">;
    routeVersionIds: Id<"routeVersions">[];
    ttlMs: number;
    nowMs: number;
  },
  actor: AuditActor,
): Promise<{ grantId: Id<"driverGrants">; expiresAtMs: number }> {
  const expiresAtMs = g.nowMs + g.ttlMs;
  const grantId = await ctx.db.insert("driverGrants", {
    tokenHash: g.tokenHash,
    deviceId: g.deviceId,
    driverUserId: g.driverUserId,
    routeVersionIds: g.routeVersionIds,
    issuedAtMs: g.nowMs,
    expiresAtMs,
    revoked: false,
    ...(actor.kind === "user" ? { issuedByUserId: actor.userId } : {}),
  });
  await insertAudit(ctx, actor, "driverGrants.issue", "driverGrants", grantId, "allowed", sourceOf(actor));
  return { grantId, expiresAtMs };
}

export const revoke = internalMutation({
  args: { grantId: v.id("driverGrants") },
  handler: async (ctx, { grantId }) => {
    const grant = await ctx.db.get(grantId);
    if (grant) await revokeGrant(ctx, grant, { kind: "system" });
  },
});

/**
 * Revokes a grant: the next trip event with it is refused, including the
 * end of a run it started (staff can cancel that run instead). Idempotent;
 * only the first revoke is audited.
 */
async function revokeGrant(ctx: MutationCtx, grant: Doc<"driverGrants">, actor: AuditActor) {
  if (grant.revoked) return;
  await ctx.db.patch(grant._id, { revoked: true });
  await insertAudit(ctx, actor, "driverGrants.revoke", "driverGrants", grant._id, "allowed", sourceOf(actor));
}

/**
 * The grant behind `tokenHash` if it belongs to this device, is not revoked,
 * and its driver is still a driver. Expiry is checked by the caller, because
 * an exact retry of an already accepted request is honored after expiry.
 */
export async function grantForDevice(
  ctx: QueryCtx,
  tokenHash: string,
  device: Doc<"devices">,
): Promise<Doc<"driverGrants"> | null> {
  const grant = await ctx.db
    .query("driverGrants")
    .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  return grant && (await grantUsable(ctx, grant, device)) ? grant : null;
}

/**
 * Whether this grant can act on this device now, as the device endpoints
 * check it (expiry aside: each action decides that): the device's own grant,
 * not withdrawn, a managed shift installed under the device's current
 * credential, and its driver still a driver. Staff views use the same rule,
 * so they never say the bus can do what the server would refuse.
 */
export async function grantUsable(ctx: QueryCtx, grant: Doc<"driverGrants">, device: Doc<"devices">): Promise<boolean> {
  if (grant.revoked || grant.deviceId !== device._id) return false;
  const delivery = await ctx.db.query("driverSessions")
    .withIndex("by_grant", q => q.eq("grantId", grant._id)).unique();
  if (delivery && (delivery.installedAtMs === undefined || !stillAuthorized(device, delivery.credentialHash))) return false;
  const driver = await ctx.db.get(grant.driverUserId);
  return driver?.role === "driver";
}

// ── Staff console (docs/12 §3) ───────────────────────────────────────
//
// Issuing is an action so the secret comes from real randomness; the staff
// check, the validation, the write and the audit row happen together in one
// internal mutation, which sees the caller's identity. Refusals are returned,
// not thrown, so a refused attempt keeps its audit row. The secret is
// returned once, to the staff member who asked, and never stored or logged.

type GrantWriteResult =
  | {
      status: "ok";
      grantId: string;
      expiresAtMs: number;
      driverUserId: string;
      driverName: string;
      deviceId: string;
      routeVersions: GrantRouteVersion[];
    }
  | Exclude<GrantIssuedResult, { status: "issued" }>;

const grantRefusal = (code: GrantRefusalCode, message: string) => refusedResult<GrantRefusalCode>(code, message) as Exclude<
  GrantIssuedResult,
  { status: "issued" } | { status: "access_unavailable" }
>;

/** Issues a grant for one driver, one device and approved route versions. */
export const issueForDriver = action({
  args: { driverUserId: v.string(), deviceId: v.string(), routeVersionIds: v.array(v.string()), ttlMs: v.number() },
  handler: async (ctx, args): Promise<GrantIssuedResult> => {
    const grant = generateDeviceSecret();
    const write: GrantWriteResult = await ctx.runMutation(internal.driverGrants.insertForStaff, {
      ...args,
      tokenHash: await sha256Hex(grant),
    });
    if (write.status !== "ok") return write;
    const { status: _ok, ...rest } = write;
    return { schemaVersion: SCHEMA_VERSION, status: "issued", serverNowMs: Date.now(), grant, ...rest };
  },
});

export const insertForStaff = internalMutation({
  args: {
    tokenHash: v.string(),
    driverUserId: v.string(),
    deviceId: v.string(),
    routeVersionIds: v.array(v.string()),
    ttlMs: v.number(),
  },
  handler: async (ctx, args): Promise<GrantWriteResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "driverGrants.issue", "driverGrants", undefined, "denied");
      return denied(caller.reason);
    }
    const refuse = async (code: GrantRefusalCode, message: string) => {
      await audit(ctx, caller.user, "driverGrants.issue", "driverGrants", undefined, "denied", { source: "staff_web" });
      return grantRefusal(code, message);
    };
    const driverId = ctx.db.normalizeId("users", args.driverUserId);
    const driver = driverId ? await ctx.db.get(driverId) : null;
    if (!driver || driver.role !== "driver") return refuse("driver_not_found", "That driver doesn't exist.");
    const deviceId = ctx.db.normalizeId("devices", args.deviceId);
    const device = deviceId ? await ctx.db.get(deviceId) : null;
    if (!device || device.revoked) return refuse("device_unavailable", "That device doesn't exist or is revoked.");
    if (!(Number.isFinite(args.ttlMs) && args.ttlMs > 0 && args.ttlMs <= MAX_GRANT_TTL_MS)) {
      return refuse("invalid_ttl", "Choose a lifetime of at most 16 hours.");
    }
    const unique = [...new Set(args.routeVersionIds)];
    if (unique.length === 0 || unique.length > MAX_GRANT_ROUTE_VERSIONS) {
      return refuse("route_version_unavailable", `Choose 1 to ${MAX_GRANT_ROUTE_VERSIONS} approved routes.`);
    }
    const versions: Doc<"routeVersions">[] = [];
    for (const raw of unique) {
      const id = ctx.db.normalizeId("routeVersions", raw);
      const version = id ? await ctx.db.get(id) : null;
      // Only a version a new run may start on: never a superseded one.
      if (!version || !(await isApprovedForNewRuns(ctx, version._id))) {
        return refuse("route_version_unavailable", "A chosen route isn't approved for new runs. Reload and choose again.");
      }
      versions.push(version);
    }
    const { grantId, expiresAtMs } = await writeGrant(
      ctx,
      {
        tokenHash: args.tokenHash,
        deviceId: device._id,
        driverUserId: driver._id,
        routeVersionIds: versions.map((x) => x._id),
        ttlMs: args.ttlMs,
        nowMs: Date.now(),
      },
      { kind: "user", userId: caller.user._id },
    );
    return {
      status: "ok",
      grantId,
      expiresAtMs,
      driverUserId: driver._id,
      driverName: driver.displayName,
      deviceId: device._id,
      routeVersions: versions.map((x) => ({ routeVersionId: x._id, label: x.label })),
    };
  },
});

/**
 * Most route versions one paged staff read loads for their labels. Each
 * version document carries its recorded path (up to 2000 points), so labels
 * are bounded by documents, not by count of mentions: about 40 full versions
 * stay far below a query's read limit whatever else the page reads.
 */
export const ROUTE_LABEL_BUDGET = 40;
/** Route names one grant lists in a drivers page row, and in the driver's own view. */
export const ROW_ROUTE_LABELS = 2;
export const OWN_VIEW_ROUTE_LABELS = 5;

/**
 * Route labels for one request: each version is read at most once, and at
 * most `budget` versions in all; past that the label is null (not read).
 */
export function routeLabelReader(ctx: QueryCtx, budget: number = ROUTE_LABEL_BUDGET): (id: Id<"routeVersions">) => Promise<string | null> {
  const labels = new Map<string, string>();
  return async (id) => {
    const known = labels.get(id);
    if (known !== undefined) return known;
    if (labels.size >= budget) return null;
    const label = (await ctx.db.get(id))?.label ?? "Unknown route";
    labels.set(id, label);
    return label;
  };
}
type RouteLabels = ReturnType<typeof routeLabelReader>;

/**
 * A grant as staff see it: never its secret or hash. `finishing` is the
 * active run an expired grant can still end. At most `perGrant` route names
 * are listed (null: all), and only while `labels` has budget; the rest are
 * counted in `moreRouteVersions`.
 */
async function grantSummary(
  ctx: QueryCtx,
  g: Doc<"driverGrants">,
  finishing: Doc<"runs"> | null,
  labels: RouteLabels,
  perGrant: number | null,
): Promise<InventoryGrantSummary> {
  const routeVersions: DriverGrantSummary["routeVersions"] = [];
  for (const id of perGrant === null ? g.routeVersionIds : g.routeVersionIds.slice(0, perGrant)) {
    const label = await labels(id);
    if (label === null) break;
    routeVersions.push({ routeVersionId: id as string, label });
  }
  const more = g.routeVersionIds.length - routeVersions.length;
  const versionId = finishing ? ctx.db.normalizeId("routeVersions", finishing.routeVersionId) : null;
  // Callers read finishing trips' names first (readTripLabels); null here means the budget ran out.
  const tripLabel = versionId ? await labels(versionId) : null;
  return {
    grantId: g._id,
    driverUserId: g.driverUserId,
    deviceId: g.deviceId,
    deviceLabel: (await ctx.db.get(g.deviceId))?.label ?? "Unknown device",
    routeVersions,
    ...(more > 0 ? { moreRouteVersions: more } : {}),
    issuedAtMs: g.issuedAtMs,
    expiresAtMs: g.expiresAtMs,
    issuedByName: g.issuedByUserId ? ((await ctx.db.get(g.issuedByUserId))?.displayName ?? null) : null,
    ...(finishing
      ? {
          finishingTrip: {
            runId: finishing._id,
            routeLabel: tripLabel,
            ...(versionId && tripLabel === null ? { routeLabelOmitted: true } : {}),
            endableUntilMs: g.expiresAtMs + END_AFTER_GRANT_EXPIRY_MS,
          },
        }
      : {}),
  };
}

/**
 * Reads finishing trips' route names before any grant's route names, so a
 * name staff need to recognise a trip the shift can still end is never the
 * one the label budget drops.
 */
export async function readTripLabels(ctx: QueryCtx, labels: RouteLabels, finishing: Finishing[]): Promise<void> {
  for (const { run } of finishing) {
    const id = ctx.db.normalizeId("routeVersions", run.routeVersionId);
    if (id) await labels(id);
  }
}

/**
 * The route versions a grant may name: each route's current version, plus
 * versions made before route review existed (no route), which stay startable.
 * `complete` is false when either list stopped at its bound.
 */
async function grantableRouteVersions(ctx: QueryCtx): Promise<{ routeVersions: GrantableRouteVersion[]; complete: boolean }> {
  const routeVersions: GrantableRouteVersion[] = [];
  const routes = await ctx.db.query("routes").take(STAFF_SNAPSHOT_LIMIT + 1);
  for (const route of routes.slice(0, STAFF_SNAPSHOT_LIMIT)) {
    const version = route.currentVersionId ? await ctx.db.get(route.currentVersionId) : null;
    if (version) routeVersions.push({ routeVersionId: version._id, label: version.label, versionNumber: version.versionNumber ?? null });
  }
  const unrouted = await ctx.db
    .query("routeVersions")
    .withIndex("by_route", (q) => q.eq("routeId", undefined))
    .take(STAFF_SNAPSHOT_LIMIT + 1);
  for (const version of unrouted.slice(0, STAFF_SNAPSHOT_LIMIT)) {
    // A route made later may already point at one of them as current.
    if (!routeVersions.some((x) => x.routeVersionId === version._id)) {
      routeVersions.push({ routeVersionId: version._id, label: version.label, versionNumber: null });
    }
  }
  routeVersions.sort((a, b) => a.label.localeCompare(b.label));
  return { routeVersions, complete: routes.length <= STAFF_SNAPSHOT_LIMIT && unrouted.length <= STAFF_SNAPSHOT_LIMIT };
}

/** Active grants (not revoked, not expired), without secrets, and the versions a grant may name. */
export const listForStaff = query({
  args: {},
  handler: async (ctx): Promise<ListDriverGrantsResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const nowMs = Date.now();
    // The older unpaged read keeps every route name, as before.
    const labels = routeLabelReader(ctx, Number.POSITIVE_INFINITY);
    const grants: DriverGrantSummary[] = [];
    const active = await ctx.db
      .query("driverGrants")
      .withIndex("by_expires", (q) => q.gt("expiresAtMs", nowMs))
      .take(STAFF_SNAPSHOT_LIMIT);
    for (const g of active) {
      if (g.revoked) continue;
      grants.push(await grantSummary(ctx, g, null, labels, null));
    }
    // An expired shift that can still end the trip it started stays listed,
    // so staff can revoke it, until that completion window closes.
    for (const { grant, run } of await grantsFinishingTrips(ctx, nowMs)) grants.push(await grantSummary(ctx, grant, run, labels, null));
    grants.sort((a, b) => a.expiresAtMs - b.expiresAtMs);
    const { routeVersions } = await grantableRouteVersions(ctx);
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: nowMs, grants, routeVersions };
  },
});

// ── One driver's current grants (docs/08 §11) ─────────────────────────
//
// "No current grant" must come from a lookup scoped to that driver, never
// from a grant missing from a capped fleet-wide list. Current means not
// revoked and not expired, plus an expired grant that can still end the
// trip it started, exactly as `listForStaff` counts them.

/** Current grants one row of the drivers page lists; the driver's own view pages through all of them. */
export const DRIVER_ROW_GRANT_LIMIT = 3;
/**
 * Recently expired grants of one driver checked one by one for a trip they
 * can still end, most recently expired first. Past this many the answer says
 * the check is incomplete; it never reads every running trip.
 */
export const FINISHING_CHECK_LIMIT = 20;
/** Current grants on one page of a driver's own view. */
const DRIVER_GRANT_PAGE_SIZE = 25;

type Finishing = { grant: Doc<"driverGrants">; run: Doc<"runs"> };

/**
 * This driver's expired grants that can still end the active run they
 * started, under the same checks as `grantsFinishingTrips`. A device has at
 * most one active run, so its active run is the only one a grant could have
 * started there. Reads are bounded: `complete` is false when the driver has
 * more recently expired grants than one check covers.
 */
async function finishingForDriver(ctx: QueryCtx, driverId: Id<"users">, nowMs: number): Promise<{ found: Finishing[]; complete: boolean }> {
  const recent = await ctx.db
    .query("driverGrants")
    .withIndex("by_driver_revoked_expires", (q) =>
      q.eq("driverUserId", driverId).eq("revoked", false).gte("expiresAtMs", nowMs - END_AFTER_GRANT_EXPIRY_MS).lte("expiresAtMs", nowMs),
    )
    .order("desc")
    .take(FINISHING_CHECK_LIMIT + 1);
  const found: Finishing[] = [];
  for (const grant of recent.slice(0, FINISHING_CHECK_LIMIT)) {
    const run = await ctx.db
      .query("runs")
      .withIndex("by_device_state", (q) => q.eq("deviceId", grant.deviceId).eq("state", "active"))
      .first();
    if (!run || run.startGrantId !== grant._id) continue;
    const device = await ctx.db.get(grant.deviceId);
    if (!device || device.revoked || !(await grantUsable(ctx, grant, device))) continue;
    found.push({ grant, run });
  }
  return { found, complete: recent.length <= FINISHING_CHECK_LIMIT };
}

/** One drivers page row before its grants are summarised: the bounded finishing check and the first current grants. */
export type DriverRowGrants = { finishing: { found: Finishing[]; complete: boolean }; current: Doc<"driverGrants">[] };

export async function readDriverRowGrants(ctx: QueryCtx, driverId: Id<"users">, nowMs: number): Promise<DriverRowGrants> {
  const finishing = await finishingForDriver(ctx, driverId, nowMs);
  const current = await ctx.db
    .query("driverGrants")
    .withIndex("by_driver_revoked_expires", (q) => q.eq("driverUserId", driverId).eq("revoked", false).gt("expiresAtMs", nowMs))
    .take(DRIVER_ROW_GRANT_LIMIT + 1);
  return { finishing, current };
}

/**
 * A drivers page row's current grants, soonest expiry first. `labels` is
 * shared by the whole page, so route names are bounded per page; read the
 * page's finishing trips' names first (`readTripLabels`).
 */
export async function driverRowGrants(ctx: QueryCtx, { finishing, current }: DriverRowGrants, labels: RouteLabels): Promise<DriverCurrentGrants> {
  const grants: InventoryGrantSummary[] = [];
  for (const { grant, run } of finishing.found) grants.push(await grantSummary(ctx, grant, run, labels, ROW_ROUTE_LABELS));
  for (const g of current.slice(0, DRIVER_ROW_GRANT_LIMIT)) grants.push(await grantSummary(ctx, g, null, labels, ROW_ROUTE_LABELS));
  grants.sort((a, b) => a.expiresAtMs - b.expiresAtMs);
  return { grants, complete: finishing.complete && current.length <= DRIVER_ROW_GRANT_LIMIT };
}

const nullable = <T extends Parameters<typeof v.union>[0]>(x: T) => v.union(x, v.null());

export const driverGrantSummaryValidator = v.object({
  grantId: v.string(),
  driverUserId: v.string(),
  deviceId: v.string(),
  deviceLabel: v.string(),
  routeVersions: v.array(v.object({ routeVersionId: v.string(), label: v.string() })),
  issuedAtMs: v.number(),
  expiresAtMs: v.number(),
  moreRouteVersions: v.optional(v.number()),
  issuedByName: nullable(v.string()),
  finishingTrip: v.optional(
    v.object({ runId: v.string(), routeLabel: nullable(v.string()), routeLabelOmitted: v.optional(v.boolean()), endableUntilMs: v.number() }),
  ),
});

/**
 * One driver's current grants, latest expiry first, a page at a time. The
 * paged range has no time bound, because a cursor belongs to one exact query;
 * paging stops at the first expired grant instead. The first page also lists
 * expired grants that can still end their trip.
 */
export const forDriver = query({
  args: { driverUserId: v.string(), cursor: v.optional(v.string()) },
  returns: v.union(
    v.object({
      schemaVersion: v.literal(SCHEMA_VERSION),
      status: v.literal("ready"),
      serverNowMs: v.number(),
      driver: v.object({ userId: v.string(), displayName: v.string() }),
      grants: v.array(driverGrantSummaryValidator),
      nextCursor: nullable(v.string()),
      finishingComplete: v.boolean(),
    }),
    v.object({ schemaVersion: v.literal(SCHEMA_VERSION), status: v.literal("not_found"), serverNowMs: v.number() }),
    accessUnavailable,
  ),
  handler: async (ctx, { driverUserId, cursor }): Promise<DriverGrantsResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const id = ctx.db.normalizeId("users", driverUserId);
    const driver = id ? await ctx.db.get(id) : null;
    if (!driver || driver.role !== "driver") return { schemaVersion: SCHEMA_VERSION, status: "not_found", serverNowMs: Date.now() };
    const nowMs = Date.now();
    const result = await ctx.db
      .query("driverGrants")
      .withIndex("by_driver_revoked_expires", (q) => q.eq("driverUserId", driver._id).eq("revoked", false))
      .order("desc")
      .paginate({ cursor: cursor ?? null, numItems: DRIVER_GRANT_PAGE_SIZE });
    const current = result.page.filter((g) => g.expiresAtMs > nowMs);
    // Latest expiry first: after the first expired grant, every later one has expired too.
    const reachedExpired = current.length < result.page.length;
    // The bounded finishing check runs on every page, so each page says whether it was complete;
    // its grants are listed on the first page only.
    const finishing = await finishingForDriver(ctx, driver._id, nowMs);
    const labels = routeLabelReader(ctx);
    if (!cursor) await readTripLabels(ctx, labels, finishing.found);
    const grants: InventoryGrantSummary[] = [];
    for (const g of current) grants.push(await grantSummary(ctx, g, null, labels, OWN_VIEW_ROUTE_LABELS));
    if (!cursor) for (const { grant, run } of finishing.found) grants.push(await grantSummary(ctx, grant, run, labels, OWN_VIEW_ROUTE_LABELS));
    return {
      schemaVersion: SCHEMA_VERSION,
      status: "ready",
      serverNowMs: nowMs,
      driver: { userId: driver._id, displayName: driver.displayName },
      grants,
      nextCursor: result.isDone || reachedExpired ? null : result.continueCursor,
      finishingComplete: finishing.complete,
    };
  },
});

/** The route versions a new grant or shift may name, and whether the list is complete. */
export const routeChoices = query({
  args: {},
  returns: v.union(
    v.object({
      schemaVersion: v.literal(SCHEMA_VERSION),
      status: v.literal("ready"),
      serverNowMs: v.number(),
      routeVersions: v.array(v.object({ routeVersionId: v.string(), label: v.string(), versionNumber: nullable(v.number()) })),
      complete: v.boolean(),
    }),
    accessUnavailable,
  ),
  handler: async (ctx): Promise<GrantRouteChoicesResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const { routeVersions, complete } = await grantableRouteVersions(ctx);
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), routeVersions, complete };
  },
});

export const revokeForStaff = mutation({
  args: { grantId: v.string() },
  handler: async (ctx, { grantId }): Promise<RevokeGrantResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "driverGrants.revoke", "driverGrants", grantId, "denied");
      return denied(caller.reason);
    }
    const id = ctx.db.normalizeId("driverGrants", grantId);
    const grant = id ? await ctx.db.get(id) : null;
    if (!grant) return refusedResult<"not_found">("not_found", "That grant doesn't exist.");
    await revokeGrant(ctx, grant, { kind: "user", userId: caller.user._id });
    return okResult<"not_found">();
  },
});
