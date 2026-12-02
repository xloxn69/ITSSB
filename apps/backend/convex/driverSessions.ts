import {
  DRIVER_PAIRING_TTL_MS, MAX_GRANT_ROUTE_VERSIONS, SCHEMA_VERSION,
  normalizeDriverPairing, type DriverSessionResult, type StaffDriverSessionResult,
} from "@itssb/contracts";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { MAX_GRANT_TTL_MS, writeGrant } from "./driverGrants";
import { sha256Hex, stillAuthorized } from "./lib/deviceAuth";
import { isApprovedForNewRuns } from "./lib/routeVersions";
import { audit, denied, insertAudit, staffCaller } from "./lib/staff";

type Ctx = MutationCtx | QueryCtx;
type Session = Doc<"driverSessions">;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const HASH = /^[a-f0-9]{64}$/;
const envelope = (requestId: string) => ({ schemaVersion: SCHEMA_VERSION, serverNowMs: Date.now(), requestId });
const refused = (requestId: string, code: string, message: string): DriverSessionResult =>
  ({ ...envelope(requestId), status: "refused", code, message });

async function activeRun(ctx: Ctx, deviceId: Id<"devices">): Promise<boolean> {
  return !!await ctx.db.query("runs").withIndex("by_device_state", q => q.eq("deviceId", deviceId).eq("state", "active")).first();
}
async function latest(ctx: Ctx, deviceId: Id<"devices">) {
  return ctx.db.query("driverSessions").withIndex("by_device_created", q => q.eq("deviceId", deviceId)).order("desc").first();
}
async function answer(ctx: Ctx, row: Session): Promise<DriverSessionResult> {
  const base = envelope(row.requestId);
  const device = await ctx.db.get(row.deviceId);
  if (!stillAuthorized(device, row.credentialHash)) return { ...base, status: "revoked" };
  if ((await latest(ctx, row.deviceId))?._id !== row._id) return { ...base, status: "superseded" };
  if (!row.grantId) {
    return row.pairingExpiresAtMs <= base.serverNowMs
      ? { ...base, status: "expired" }
      : { ...base, status: "pending", pairingExpiresAtMs: row.pairingExpiresAtMs };
  }
  const grant = await ctx.db.get(row.grantId);
  const driver = grant ? await ctx.db.get(grant.driverUserId) : null;
  if (!grant || grant.revoked || !driver || driver.role !== "driver") return { ...base, status: "revoked" };
  if (grant.expiresAtMs <= base.serverNowMs) return { ...base, status: "expired" };
  return {
    ...base, status: row.installedAtMs !== undefined ? "installed" : row.downloadedAtMs !== undefined ? "downloaded" : "approved",
    grant: {
      grantId: grant._id, driverUserId: driver._id, driverName: driver.displayName, deviceId: row.deviceId,
      routeVersions: await Promise.all(grant.routeVersionIds.map(async id => ({
        routeVersionId: id, label: (await ctx.db.get(id))?.label ?? "Unknown route",
      }))),
      issuedAtMs: grant.issuedAtMs, expiresAtMs: grant.expiresAtMs,
    },
    downloadedAtMs: row.downloadedAtMs ?? null, installedAtMs: row.installedAtMs ?? null,
    lastCheckedAtMs: row.lastCheckedAtMs ?? null,
  };
}

/** Called only behind device credential authentication; rechecks the same credential at commit. */
export const exchange = internalMutation({
  args: { deviceId: v.id("devices"), credentialHash: v.string(), body: v.any() },
  handler: async (ctx, { deviceId, credentialHash, body }): Promise<DriverSessionResult> => {
    const device = await ctx.db.get(deviceId);
    if (!stillAuthorized(device, credentialHash)) throw new ConvexError({ code: "DEVICE_NOT_AUTHORIZED" });
    const b: Record<string, unknown> = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    const requestId = typeof b.requestId === "string" ? b.requestId : "";
    if (!ID.test(requestId)) return refused(requestId, "invalid_request", "A stable request ID is required.");
    const row = await ctx.db.query("driverSessions")
      .withIndex("by_device_request", q => q.eq("deviceId", deviceId).eq("requestId", requestId)).unique();
    if (b.operation === "prepare") {
      if (typeof b.candidateHash !== "string" || !HASH.test(b.candidateHash)
        || typeof b.pairingHash !== "string" || !HASH.test(b.pairingHash)) {
        return refused(requestId, "invalid_request", "The bus must save its request material before sending.");
      }
      if (row) {
        if (row.candidateHash !== b.candidateHash || row.pairingHash !== b.pairingHash) {
          return refused(requestId, "request_id_conflict", "That request ID already names another shift.");
        }
        return answer(ctx, row);
      }
      if (await activeRun(ctx, deviceId)) return refused(requestId, "trip_in_progress", "Finish the current trip before changing shifts.");
      if (await ctx.db.query("driverSessions").withIndex("by_candidate_hash", q => q.eq("candidateHash", b.candidateHash as string)).first()) {
        return refused(requestId, "candidate_used", "Start a new shift with fresh request material.");
      }
      const recent = await ctx.db.query("driverSessions")
        .withIndex("by_device_created", q => q.eq("deviceId", deviceId).gt("createdAtMs", Date.now() - DRIVER_PAIRING_TTL_MS)).take(5);
      if (recent.length >= 5) return refused(requestId, "too_many_requests", "Wait before starting another pairing request.");
      if (await ctx.db.query("driverSessions").withIndex("by_pairing_hash", q => q.eq("pairingHash", b.pairingHash as string)).first()) {
        return refused(requestId, "pairing_conflict", "Start a new pairing request.");
      }
      const nowMs = Date.now();
      const id = await ctx.db.insert("driverSessions", {
        deviceId, credentialHash, requestId, candidateHash: b.candidateHash, pairingHash: b.pairingHash,
        createdAtMs: nowMs, pairingExpiresAtMs: nowMs + DRIVER_PAIRING_TTL_MS,
      });
      return answer(ctx, (await ctx.db.get(id))!);
    }
    if (!row) return refused(requestId, "not_found", "That shift request is not available.");
    const current = await answer(ctx, row);
    if (!["approved", "downloaded", "installed", "pending"].includes(current.status)) return current;
    if (b.operation === "check") {
      await ctx.db.patch(row._id, { lastCheckedAtMs: Date.now() });
      return answer(ctx, (await ctx.db.get(row._id))!);
    }
    if (b.operation !== "acknowledge" || !["downloaded", "installed"].includes(String(b.stage)) || b.grantId !== row.grantId) {
      return refused(requestId, "invalid_request", "A matching grant and acknowledgement stage are required.");
    }
    if (!row.grantId) return refused(requestId, "not_approved", "Office approval is still required.");
    if (b.stage === "installed" && row.installedAtMs === undefined) {
      if (row.downloadedAtMs === undefined) return refused(requestId, "not_downloaded", "Confirm download before installation.");
      if (await activeRun(ctx, deviceId)) return refused(requestId, "trip_in_progress", "Finish the current trip before installing a shift.");
      // Only an installed acknowledgement retires the previously installed shift.
      const prior = await ctx.db.query("driverSessions")
        .withIndex("by_device_installed", q => q.eq("deviceId", deviceId)).order("desc").first();
      if (prior?.installedAtMs !== undefined && prior.grantId && prior.grantId !== row.grantId) {
        const oldGrant = await ctx.db.get(prior.grantId);
        if (oldGrant && !oldGrant.revoked) {
          await ctx.db.patch(oldGrant._id, { revoked: true });
          await insertAudit(ctx, { kind: "device", deviceId }, "driverSessions.replace", "driverGrants", oldGrant._id,
            "allowed", { source: "driver_device", viaDeviceId: deviceId });
        }
      }
      await ctx.db.patch(row._id, { installedAtMs: Date.now() });
    }
    if (b.stage === "downloaded" && row.downloadedAtMs === undefined) await ctx.db.patch(row._id, { downloadedAtMs: Date.now() });
    await ctx.db.patch(row._id, { lastCheckedAtMs: Date.now() });
    return answer(ctx, (await ctx.db.get(row._id))!);
  },
});

/** The office binds a physically present bus request to a named driver and approved routes. */
export const approve = mutation({
  args: { deviceId: v.string(), pairingCode: v.string(), driverUserId: v.string(), routeVersionIds: v.array(v.string()), ttlMs: v.number() },
  handler: async (ctx, args): Promise<StaffDriverSessionResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "driverSessions.approve", "driverSessions", undefined, "denied");
      return denied(caller.reason);
    }
    const code = normalizeDriverPairing(args.pairingCode);
    const deviceId = ctx.db.normalizeId("devices", args.deviceId);
    const pairingHash = code ? await sha256Hex(code) : null;
    const row = code ? await ctx.db.query("driverSessions")
      .withIndex("by_pairing_hash", q => q.eq("pairingHash", pairingHash!)).first() : null;
    const requestId = row?.requestId ?? "";
    const refuse = async (reason: string, message: string) => {
      await audit(ctx, caller.user, "driverSessions.approve", "driverSessions", row?._id, "denied", { source: "staff_web" });
      return refused(requestId, reason, message);
    };
    if (!row || row.deviceId !== deviceId) return refuse("pairing_unavailable", "Check the bus and its pairing code.");
    const intent = JSON.stringify({ driverUserId: args.driverUserId, routeVersionIds: [...new Set(args.routeVersionIds)].sort(), ttlMs: args.ttlMs });
    if (row.approvalIntent !== undefined && row.approvalIntent !== intent) {
      return refuse("request_id_conflict", "This pairing already has a different approval. Start a new request on the bus.");
    }
    const state = await answer(ctx, row);
    if (state.status !== "pending") return state;
    if (await activeRun(ctx, row.deviceId)) return refuse("trip_in_progress", "Finish the current trip before changing shifts.");
    if (!(Number.isFinite(args.ttlMs) && args.ttlMs > 0 && args.ttlMs <= MAX_GRANT_TTL_MS)) return refuse("invalid_ttl", "Choose at most 16 hours.");
    const driverId = ctx.db.normalizeId("users", args.driverUserId);
    const driver = driverId ? await ctx.db.get(driverId) : null;
    if (!driver || driver.role !== "driver") return refuse("driver_not_found", "Choose an existing driver.");
    const routes: Id<"routeVersions">[] = [];
    if (await ctx.db.query("driverGrants").withIndex("by_token_hash", q => q.eq("tokenHash", row.candidateHash)).first()) {
      return refuse("candidate_used", "Start a new shift with fresh request material.");
    }
    const rawRoutes = [...new Set(args.routeVersionIds)];
    if (!rawRoutes.length || rawRoutes.length > MAX_GRANT_ROUTE_VERSIONS) return refuse("route_version_unavailable", "Choose approved routes.");
    for (const raw of rawRoutes) {
      const id = ctx.db.normalizeId("routeVersions", raw);
      if (!id || !(await isApprovedForNewRuns(ctx, id))) return refuse("route_version_unavailable", "A route is no longer approved. Reload and choose again.");
      routes.push(id);
    }
    const { grantId } = await writeGrant(ctx, {
      tokenHash: row.candidateHash, deviceId: row.deviceId, driverUserId: driver._id,
      routeVersionIds: routes, ttlMs: args.ttlMs, nowMs: Date.now(),
    }, { kind: "user", userId: caller.user._id });
    await ctx.db.patch(row._id, { grantId, approvalIntent: intent });
    return answer(ctx, (await ctx.db.get(row._id))!);
  },
});

/** Read-only delivery receipts, never a grant secret or any candidate/pairing hash. */
export const forStaff = query({
  args: { deviceId: v.string(), requestId: v.string() },
  handler: async (ctx, args): Promise<StaffDriverSessionResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const deviceId = ctx.db.normalizeId("devices", args.deviceId);
    const row = deviceId ? await ctx.db.query("driverSessions")
      .withIndex("by_device_request", q => q.eq("deviceId", deviceId).eq("requestId", args.requestId)).unique() : null;
    return row ? answer(ctx, row) : refused(args.requestId, "not_found", "That shift request is not available.");
  },
});
