import { ALERT_MAX_INPUT_AGE_MS, TRIP_UPDATE_PUSH_TTL_MS } from "@itssb/contracts";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { ASSIGNMENTS_PER_PAGE, evaluateApproachingPage, recipients } from "./lib/alertRules";
import { getTrackableAssignment } from "./lib/authz";
import { getRunProgress } from "./lib/progressStore";

const estimate = v.object({
  stopId: v.string(),
  arrivalAtMs: v.number(),
  validUntilMs: v.number(),
  generatedAtMs: v.number(),
});

/**
 * Evaluates approaching alerts for one source position, a page of
 * assignments at a time, continuing itself until every recipient is
 * considered. Scheduled by telemetry ingest so its size never affects an
 * upload. The logical-key check keeps every page idempotent.
 */
export const evaluate = internalMutation({
  args: {
    runId: v.id("runs"),
    sourceEventId: v.string(),
    sourceCapturedAtMs: v.number(),
    estimates: v.array(estimate),
    nowMs: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return;
    // Each page rechecks that its source is still the run's newest matched
    // position and still fresh now, not just when it arrived: a newer
    // off-route fix or a delayed scheduler makes the estimate obsolete.
    const progress = await getRunProgress(ctx, run._id);
    if (!progress || progress.lastEventId !== args.sourceEventId || progress.lastStatus !== "on_route") return;
    if (Date.now() - args.sourceCapturedAtMs >= ALERT_MAX_INPUT_AGE_MS) return;
    const next = await evaluateApproachingPage(
      ctx,
      run,
      { eventId: args.sourceEventId, capturedAtMs: args.sourceCapturedAtMs },
      args.estimates,
      args.nowMs,
      args.cursor,
    );
    if (next !== null) await ctx.scheduler.runAfter(0, internal.alerts.evaluate, { ...args, cursor: next });
  },
});

/** Fanout is scheduled in the state-changing transaction and bounded to one assignment page. */
export const evaluateTripUpdate = internalMutation({
  args: {
    runId: v.id("runs"),
    type: v.union(v.literal("trip_cancelled"), v.literal("replacement_started")),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return;
    const createdAtMs = args.type === "trip_cancelled" ? run.cancelledAtMs : run.startedAtMs;
    if (createdAtMs === undefined) return;
    if (args.type === "trip_cancelled" && run.state !== "cancelled") return;
    if (args.type === "replacement_started" && !run.replacesRunId) return;
    const routeId = ctx.db.normalizeId("routeVersions", run.routeVersionId);
    if (!routeId) return;
    const nowMs = Date.now();
    const page = await ctx.db.query("assignments")
      .withIndex("by_route_version", (q) => q.eq("routeVersionId", routeId))
      .paginate({ numItems: ASSIGNMENTS_PER_PAGE, cursor: args.cursor });
    for (const assignment of page.page) {
      if (assignment.status !== "approved" || Math.floor(assignment.approvedAtMs ?? assignment._creationTime) > createdAtMs) continue;
      for (const userId of await recipients(ctx, assignment)) {
        const user = await ctx.db.get(userId);
        if (!user || !(await getTrackableAssignment(ctx, user, assignment._id))) continue;
        const logicalKey = `${userId}:${assignment._id}:${run._id}:${args.type}`;
        if (await ctx.db.query("tripAlerts").withIndex("by_logical_key", (q) => q.eq("logicalKey", logicalKey)).first()) continue;
        const alertId = await ctx.db.insert("tripAlerts", {
          logicalKey, type: args.type, userId, assignmentId: assignment._id, runId: run._id, createdAtMs,
        });
        const pref = await ctx.db.query("notificationPreferences")
          .withIndex("by_user_assignment", (q) => q.eq("userId", userId).eq("assignmentId", assignment._id)).unique();
        const expiresAtMs = createdAtMs + TRIP_UPDATE_PUSH_TTL_MS;
        if (!pref?.tripUpdatesEnabled || nowMs >= expiresAtMs) continue;
        const tokens = await ctx.db.query("pushTokens").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
        for (const token of tokens) {
          if (!token.active || !token.token || (token.permission !== "authorized" && token.permission !== "provisional")) continue;
          const jobId = await ctx.db.insert("notificationJobs", {
            alertId, userId, runId: run._id, pushTokenId: token._id, state: "pending", attempts: 0,
            nextAttemptAtMs: nowMs, expiresAtMs, updatedAtMs: nowMs,
          });
          await ctx.scheduler.runAfter(0, internal.pushDelivery.deliver, { jobId });
        }
      }
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.alerts.evaluateTripUpdate, { ...args, cursor: page.continueCursor });
  },
});
