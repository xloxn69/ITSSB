import {
  type ListStaffAccessResult,
  MAX_STAFF_REASON_LENGTH,
  SCHEMA_VERSION,
  type SetStaffAccessResult,
  STAFF_ACCESS_REFUSAL_CODES,
  type StaffAccessMember,
  type StaffAccessRefusalCode,
} from "@itssb/contracts";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { hasActiveStaffAccess } from "./lib/authz";
import { audit, denied, staffCaller } from "./lib/staff";
import { boundedText, staffActionResult } from "./lib/staffResults";

/** V1 has one organization and one staff capability. Invitations are separate. */
export const list = query({
  args: {},
  handler: async (ctx): Promise<ListStaffAccessResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const users = await ctx.db.query("users").withIndex("by_role", (q) => q.eq("role", "staff")).collect();
    const members: StaffAccessMember[] = [];
    for (const user of users) {
      const changes = await Promise.all(["staffAccess.deactivate", "staffAccess.reactivate"].map((action) =>
        ctx.db.query("auditLog").withIndex("by_resource_action", (q) =>
          q.eq("resourceType", "users").eq("resourceId", user._id).eq("action", action).eq("result", "allowed"),
        ).order("desc").first(),
      ));
      const latest = changes.filter((row) => row !== null).toSorted((a, b) => b.atMs - a.atMs || b._creationTime - a._creationTime)[0];
      const actor = latest?.actor.kind === "user" ? await ctx.db.get(latest.actor.userId) : null;
      members.push({
        userId: user._id,
        displayName: user.displayName,
        access: hasActiveStaffAccess(user) ? "active" : "inactive",
        capability: "all_staff_operations",
        isCurrentUser: user._id === caller.user._id,
        lastChange: latest ? {
          access: latest.action === "staffAccess.deactivate" ? "inactive" : "active",
          actorName: actor?.displayName ?? null,
          atMs: latest.atMs,
          reason: latest.reason ?? null,
          source: "staff_web",
        } : null,
      });
    }
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), members };
  },
});

/** Authorization precedes receipt replay; old successes never restore a capability. */
export const set = mutation({
  args: {
    requestId: v.string(), userId: v.string(),
    access: v.union(v.literal("active"), v.literal("inactive")),
    reason: v.string(), confirmationName: v.string(),
  },
  returns: staffActionResult(STAFF_ACCESS_REFUSAL_CODES),
  handler: async (ctx, args): Promise<SetStaffAccessResult> => {
    const caller = await staffCaller(ctx);
    const action = args.access === "inactive" ? "staffAccess.deactivate" : "staffAccess.reactivate";
    if (!caller.ok) {
      await audit(ctx, caller.user, action, "users", args.userId, "denied", { source: "staff_web" });
      return denied(caller.reason);
    }
    const t = Date.now();
    const refused = (code: StaffAccessRefusalCode, message: string, atMs = t): SetStaffAccessResult =>
      ({ schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: atMs, code, message });
    if (!args.requestId.trim() || args.requestId.length > 128 || args.userId.length > 128 || args.reason.length > MAX_STAFF_REASON_LENGTH || args.confirmationName.length > 80) {
      await audit(ctx, caller.user, action, "users", args.userId, "denied", { source: "staff_web" });
      return refused("invalid_request", "Use a request ID and a reason up to 200 characters.");
    }
    const previous = await ctx.db.query("staffAccessRequests").withIndex("by_actor_request", (q) =>
      q.eq("actorUserId", caller.user._id).eq("requestId", args.requestId),
    ).unique();
    if (previous) {
      if (previous.userId !== args.userId || previous.access !== args.access || previous.reason !== args.reason || previous.confirmationName !== args.confirmationName) {
        await audit(ctx, caller.user, action, "users", args.userId, "denied", { source: "staff_web" });
        return refused("request_id_conflict", "This request ID belongs to different details. Start a new confirmed change.");
      }
      return previous.refusal
        ? refused(previous.refusal.code as StaffAccessRefusalCode, previous.refusal.message, previous.atMs)
        : { schemaVersion: SCHEMA_VERSION, status: "ok", serverNowMs: previous.atMs };
    }
    const id = ctx.db.normalizeId("users", args.userId);
    const target = id ? await ctx.db.get(id) : null;
    const reason = boundedText(args.reason, MAX_STAFF_REASON_LENGTH);
    let refusal: { code: StaffAccessRefusalCode; message: string } | undefined;
    if (!target || target.role !== "staff") refusal = { code: "not_found", message: "That staff account is unavailable." };
    else if (!reason) refusal = { code: "reason_required", message: "Give a reason for this access change." };
    else if (args.confirmationName !== target.displayName) refusal = { code: "confirmation_required", message: "Type the staff member's full name to confirm." };
    else if (hasActiveStaffAccess(target) === (args.access === "active")) refusal = { code: "already_in_state", message: "Access already has that state. Review the current directory." };
    else if (args.access === "inactive") {
      // This indexed range read participates in Convex's serializable transaction:
      // competing removals conflict and re-evaluate, leaving a usable administrator.
      const staff = await ctx.db.query("users").withIndex("by_role", (q) => q.eq("role", "staff")).collect();
      if (!staff.some((user) => user._id !== target._id && hasActiveStaffAccess(user) && !user.tokenIdentifier.startsWith("unlinked:"))) {
        refusal = { code: "last_active_staff", message: "Keep at least one active staff administrator. Add another staff member first." };
      }
    }
    await ctx.db.insert("staffAccessRequests", { ...args, actorUserId: caller.user._id, atMs: t, ...(refusal ? { refusal } : {}) });
    if (refusal) {
      await audit(ctx, caller.user, action, "users", args.userId, "denied", { source: "staff_web" });
      return refused(refusal.code, refusal.message);
    }
    // Validation above established both the target and a nonempty bounded reason.
    await ctx.db.patch(target!._id, { staffAccessActive: args.access === "active" });
    await audit(ctx, caller.user, action, "users", target!._id, "allowed", { reason: reason!, source: "staff_web" });
    return { schemaVersion: SCHEMA_VERSION, status: "ok", serverNowMs: t };
  },
});
