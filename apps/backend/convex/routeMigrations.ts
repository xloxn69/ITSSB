import {
  type ApproveRevisionArgs,
  type ApproveRevisionResult,
  endOfLocalDayMs,
  isValidTimeZone,
  localDate,
  MAX_REASON_LENGTH,
  type MigrationRefusalCode,
  type MigrationStopPlan,
  type RouteMigrationPlanResult,
  type RouteRevisionScheduleResult,
  type ScheduleRouteRevisionArgs,
  SCHEMA_VERSION,
} from "@itssb/contracts";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { isCalendarDate } from "./calendar";
import { MAX_START_AGE_MS } from "./driverGrants";
import { revokeAssignment } from "./lib/attendance";
import { hasActiveStaffAccess } from "./lib/authz";
import { boundedText } from "./lib/family";
import { distanceM, routeChecks } from "./lib/routeChecks";
import { audit, denied, staffCaller } from "./lib/staff";

/**
 * Revising a route that already has enrolled children (docs/08 §11).
 *
 * `routes:approveDraft` still refuses a revision while approved assignments
 * point at the route's current version. Here staff review where each of those
 * children goes: every current stop with children maps to one stop of the
 * revision, or its children are removed from the route with a reason. One
 * transaction then creates the immutable new version, moves each assignment
 * onto it in place (same ID, so family history, alert choices and app
 * selections continue), and records every change in `assignmentMigrations`.
 *
 * A trip running on the current version keeps it: approval waits until it
 * ends. Driver shifts are never extended: one that names only the old version
 * needs a new office approval to drive the new one (the plan counts them).
 */

/** A revision stop this close to an old stop is suggested when no name matches. */
const SUGGEST_WITHIN_M = 75;

const now = () => Date.now();
const RETRY_ACTIVE_TRIP_MS = 5 * 60_000;

const stopMappingValidator = v.array(v.object({ stopId: v.string(), toSequence: v.union(v.number(), v.null()) }));
const reviewedStopsValidator = v.array(v.object({ assignmentId: v.string(), stopId: v.string() }));

type MigrationRefusal = Extract<ApproveRevisionResult, { status: "refused" }>;

function refuse(code: MigrationRefusalCode, message: string): MigrationRefusal {
  return { schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: now(), code, message };
}

const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLocaleLowerCase() === b.trim().replace(/\s+/g, " ").toLocaleLowerCase();

/** What a submitted revision would change for the children enrolled on its route. */
async function revisionState(ctx: QueryCtx, draft: Doc<"routeDrafts">) {
  const route = draft.routeId ? await ctx.db.get(draft.routeId) : null;
  const currentId = route?.currentVersionId;
  if (!route || !currentId) return null;
  const [current, stops, assignments, activeRun] = await Promise.all([
    ctx.db.get(currentId),
    ctx.db.query("stops").withIndex("by_route_version", (q) => q.eq("routeVersionId", currentId)).collect(),
    ctx.db.query("assignments").withIndex("by_route_version", (q) => q.eq("routeVersionId", currentId)).collect(),
    ctx.db.query("runs").withIndex("by_route_version_state", (q) => q.eq("routeVersionId", currentId).eq("state", "active")).first(),
  ]);
  const approved = assignments.filter((a) => a.status === "approved");
  return { route, currentId, current, stops, approved, activeRun };
}

export const plan = query({
  args: { draftId: v.string() },
  handler: async (ctx, { draftId }): Promise<RouteMigrationPlanResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const notApplicable = (reason: "not_found" | "already_decided" | "not_a_revision" | "no_assignments"): RouteMigrationPlanResult =>
      ({ schemaVersion: SCHEMA_VERSION, status: "not_applicable", serverNowMs: now(), reason });
    const id = ctx.db.normalizeId("routeDrafts", draftId);
    const draft = id ? await ctx.db.get(id) : null;
    if (!draft) return notApplicable("not_found");
    if (draft.status !== "submitted") return notApplicable("already_decided");
    const state = await revisionState(ctx, draft);
    if (!state) return notApplicable("not_a_revision");
    if (state.approved.length === 0) return notApplicable("no_assignments");
    const byStop = new Map<string, Doc<"assignments">[]>();
    for (const a of state.approved) byStop.set(a.stopId, [...(byStop.get(a.stopId) ?? []), a]);
    const stops: MigrationStopPlan[] = [];
    for (const stop of state.stops) {
      const children = byStop.get(stop._id);
      if (!children) continue;
      const named = draft.stops.findIndex((s) => sameName(s.label, stop.label));
      const nearest = draft.stops
        .map((s, sequence) => ({ sequence, m: distanceM(s, stop) }))
        .filter((s) => s.m <= SUGGEST_WITHIN_M)
        .toSorted((a, b) => a.m - b.m)[0];
      const students = [];
      for (const a of children) {
        students.push({ assignmentId: a._id as string, studentDisplayName: (await ctx.db.get(a.studentId))?.displayName ?? "Student" });
      }
      stops.push({
        stopId: stop._id, label: stop.label, sequence: stop.sequence ?? 0,
        students: students.toSorted((a, b) => a.studentDisplayName.localeCompare(b.studentDisplayName)),
        suggestedSequence: named >= 0 ? named : nearest?.sequence ?? null,
      });
    }
    const t = now();
    // Only unexpired grants, through the expiry index; at most 16 hours of shifts.
    const grants = await ctx.db.query("driverGrants").withIndex("by_expires", (q) => q.gt("expiresAtMs", t)).take(1000);
    const shiftsNamingCurrentVersion = grants.filter((g) => !g.revoked && g.routeVersionIds.includes(state.currentId)).length;
    return {
      schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: t,
      draftId: draft._id, routeId: state.route._id, routeLabel: state.route.label,
      currentVersionId: state.currentId, currentVersionNumber: state.current?.versionNumber ?? null,
      stops: stops.toSorted((a, b) => a.sequence - b.sequence),
      newStops: draft.stops.map((s, sequence) => ({ sequence, label: s.label })),
      activeRunId: state.activeRun?._id ?? null,
      shiftsNamingCurrentVersion,
    };
  },
});

function migrationsForVersion(ctx: QueryCtx, versionId: Id<"routeVersions">) {
  return ctx.db.query("assignmentMigrations").withIndex("by_new_version", q => q.eq("newRouteVersionId", versionId)).collect();
}

function approvedResult(version: Doc<"routeVersions">, changes: Doc<"assignmentMigrations">[]): ApproveRevisionResult {
  return {
    schemaVersion: SCHEMA_VERSION, status: "approved", serverNowMs: now(),
    routeId: version.routeId as string, routeVersionId: version._id, versionNumber: version.versionNumber ?? 1,
    moved: changes.filter((c) => c.action === "moved").length,
    removed: changes.filter((c) => c.action === "removed").length,
  };
}

function reviewedStopsMatch(reviewed: NonNullable<ApproveRevisionArgs["reviewedAssignmentStops"]>,
  saved: { assignmentId: string; stopId: string }[]): boolean {
  const stopByAssignment = new Map(reviewed.map(entry => [entry.assignmentId, entry.stopId]));
  return reviewed.length === saved.length && stopByAssignment.size === saved.length &&
    saved.every(entry => stopByAssignment.get(entry.assignmentId) === entry.stopId);
}

/** Reconcile against immutable migration events, including versions accepted before this check existed. */
async function retryApproval(ctx: QueryCtx, draft: Doc<"routeDrafts">, args: ApproveRevisionArgs): Promise<ApproveRevisionResult> {
  const decided = () => refuse("already_decided", "This draft was approved with different decisions. Review the approved revision.");
  const version = draft.approvedVersionId ? await ctx.db.get(draft.approvedVersionId) : null;
  if (!version?.routeId || draft.decisionReason !== args.reviewReason?.trim()) return decided();

  const changes = await migrationsForVersion(ctx, version._id);
  const reviewed = new Set(args.reviewedAssignmentIds);
  if (changes.length === 0 || reviewed.size !== changes.length || changes.some(change => !reviewed.has(change.assignmentId))) {
    return decided();
  }
  if (args.reviewedAssignmentStops && !reviewedStopsMatch(
    args.reviewedAssignmentStops,
    changes.map(change => ({ assignmentId: change.assignmentId, stopId: change.fromStopId })),
  )) return decided();
  const decisions = new Map(args.stopMapping.map(entry => [entry.stopId, entry.toSequence]));
  const sourceStops = new Set(changes.map(change => change.fromStopId));
  if (decisions.size !== args.stopMapping.length || decisions.size !== sourceStops.size) return decided();

  const stops = await ctx.db.query("stops").withIndex("by_route_version", q => q.eq("routeVersionId", version._id)).collect();
  const sequences = new Map(stops.map(stop => [stop._id, stop.sequence]));
  const sameDecisions = changes.every(change => {
    const requested = decisions.get(change.fromStopId);
    if (change.action === "removed") return requested === null && change.reason === args.removalReason?.trim();
    const savedSequence = change.toStopId ? sequences.get(change.toStopId) : undefined;
    return savedSequence !== undefined && requested === savedSequence;
  });
  return sameDecisions ? approvedResult(version, changes) : decided();
}

/** Creates the immutable version and its stops; returns the new stop IDs by travel order. */
async function insertVersion(ctx: MutationCtx, draft: Doc<"routeDrafts">, routeId: Id<"routes">, versionNumber: number,
  userId: Id<"users">, atMs: number): Promise<{ routeVersionId: Id<"routeVersions">; stopIds: Id<"stops">[] }> {
  const routeVersionId = await ctx.db.insert("routeVersions", {
    label: draft.label, path: draft.path, routeId, versionNumber, sourceDraftId: draft._id,
    approvedByUserId: userId, approvedAtMs: atMs, effectiveFromMs: atMs,
  });
  const stopIds: Id<"stops">[] = [];
  for (const [sequence, stop] of draft.stops.entries()) {
    stopIds.push(await ctx.db.insert("stops", {
      routeVersionId, label: stop.label, latitude: stop.latitude, longitude: stop.longitude, sequence,
      ...(stop.instructions ? { instructions: stop.instructions } : {}),
    }));
  }
  return { routeVersionId, stopIds };
}

type RevisionState = NonNullable<Awaited<ReturnType<typeof revisionState>>>;
type ValidMigrationReview = { ok: true; decisions: Map<string, number | null>; reason: string | null };

function rejectedReview(code: MigrationRefusalCode, message: string) {
  return { ok: false as const, result: refuse(code, message) };
}

/** The exact reviewed child-to-stop mapping is checked before any version or assignment writes. */
function validateMigrationReview(state: RevisionState, draft: Doc<"routeDrafts">, args: ApproveRevisionArgs):
  ValidMigrationReview | ReturnType<typeof rejectedReview> {
  const { stopMapping, reviewedAssignmentIds, removalReason } = args;
  // Only the children staff reviewed: one enrolled or removed since the plan
  // was read would otherwise be moved or removed unseen.
  const reviewed = new Set(reviewedAssignmentIds);
  if (reviewed.size !== state.approved.length || state.approved.some((a) => !reviewed.has(a._id))) {
    return rejectedReview("assignment_mapping_required", "The children enrolled on this route changed since you reviewed it. Reload the review and choose again.");
  }
  if (!args.reviewedAssignmentStops || !reviewedStopsMatch(
    args.reviewedAssignmentStops,
    state.approved.map(assignment => ({ assignmentId: assignment._id, stopId: assignment.stopId })),
  )) {
    return rejectedReview("assignment_mapping_required", "The reviewed children at each stop could not be confirmed. Reload the review and choose again.");
  }
  // Exactly one valid decision for every current stop that has children.
  const needed = new Set(state.approved.map((a) => a.stopId as string));
  const decisions = new Map<string, number | null>();
  for (const entry of stopMapping) {
    if (!needed.has(entry.stopId) || decisions.has(entry.stopId)) {
      return rejectedReview("assignment_mapping_required", "The stop choices don't match this route's enrolled stops. Reload the review and choose again.");
    }
    if (entry.toSequence !== null && (!Number.isInteger(entry.toSequence) || entry.toSequence < 0 || entry.toSequence >= draft.stops.length)) {
      return rejectedReview("assignment_mapping_required", "Choose one of the revision's stops for every enrolled stop.");
    }
    decisions.set(entry.stopId, entry.toSequence);
  }
  const missing = [...needed].filter((stopId) => !decisions.has(stopId));
  if (missing.length > 0) {
    const labels = state.stops.filter((s) => missing.includes(s._id)).map((s) => s.label).join(", ");
    return rejectedReview("assignment_mapping_required", `Choose where the children at ${labels} go, or remove them from the route with a reason.`);
  }
  const removes = [...decisions.values()].some((sequence) => sequence === null);
  const reason = removalReason === undefined ? null : boundedText(removalReason, MAX_REASON_LENGTH);
  if (removes && !reason) return rejectedReview("reason_required", "Give a reason for removing children from this route.");
  return { ok: true, decisions, reason };
}

async function applyMigration(ctx: MutationCtx, state: RevisionState, draft: Doc<"routeDrafts">,
  user: Doc<"users">, { decisions, reason }: ValidMigrationReview, reviewNote: string | undefined,
  t: number): Promise<ApproveRevisionResult> {
  const versionNumber = (state.current?.versionNumber ?? 1) + 1;
  const { routeVersionId, stopIds } = await insertVersion(ctx, draft, state.route._id, versionNumber, user._id, t);
  for (const assignment of state.approved) {
    const sequence = decisions.get(assignment.stopId)!;
    const base = {
      assignmentId: assignment._id, studentId: assignment.studentId, newRouteVersionId: routeVersionId,
      fromRouteVersionId: state.currentId, fromStopId: assignment.stopId, byUserId: user._id, atMs: t,
    };
    if (sequence === null) {
      await revokeAssignment(ctx, assignment, user._id, reason!);
      await ctx.db.insert("assignmentMigrations", { ...base, action: "removed", reason: reason! });
      await audit(ctx, user, "assignment.remove", "assignments", assignment._id, "allowed", { reason: reason!, source: "staff_web" });
    } else {
      // Same assignment, new version and stop: its ID, approval, seat and
      // note stay, and the log keeps where it was.
      await ctx.db.patch(assignment._id, { routeVersionId, stopId: stopIds[sequence]! });
      await ctx.db.insert("assignmentMigrations", { ...base, toStopId: stopIds[sequence]!, action: "moved" });
      await audit(ctx, user, "assignment.migrate", "assignments", assignment._id, "allowed", { source: "staff_web" });
    }
  }
  await ctx.db.patch(state.route._id, { label: draft.label, currentVersionId: routeVersionId });
  await ctx.db.patch(draft._id, { status: "approved", reviewedByUserId: user._id, reviewedAtMs: t, approvedVersionId: routeVersionId,
    ...(reviewNote ? { decisionReason: reviewNote } : {}) });
  await audit(ctx, user, "route.approve", "routeDraft", draft._id, "allowed", { source: "staff_web" });
  const version = await ctx.db.get(routeVersionId);
  if (!version) throw new Error("route version vanished inside its own transaction");
  return approvedResult(version, await migrationsForVersion(ctx, version._id));
}

function checkRevisionDraft(draft: Doc<"routeDrafts">, state: RevisionState) {
  if (state.route.direction !== draft.direction) {
    return refuse("direction_mismatch", "This revision runs in the other direction from its route. Record it as a new route instead.");
  }
  if (routeChecks(draft.path, draft.stops).some((c) => c.severity === "blocking")) {
    return refuse("blocking_checks", "Fix the blocking problems before approving.");
  }
  return null;
}

export const approveRevision = mutation({
  args: {
    draftId: v.string(),
    stopMapping: stopMappingValidator,
    reviewedAssignmentIds: v.array(v.string()),
    reviewedAssignmentStops: v.optional(reviewedStopsValidator),
    removalReason: v.optional(v.string()),
    reviewReason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<ApproveRevisionResult> => {
    const { draftId, reviewReason } = args;
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "route.approveRevision", "routeDraft", draftId, "denied");
      return denied(caller.reason);
    }
    const { user } = caller;
    const id = ctx.db.normalizeId("routeDrafts", draftId);
    const draft = id ? await ctx.db.get(id) : null;
    if (!draft) return refuse("not_found", "That draft doesn't exist.");
    if (draft.status === "approved") return await retryApproval(ctx, draft, args);
    if (draft.status !== "submitted") return refuse("already_decided", "This draft has already been decided.");
    const reviewNote = reviewReason?.trim();
    if (reviewReason !== undefined && (!reviewNote || reviewNote.length > MAX_REASON_LENGTH)) {
      return refuse("reason_required", `Use a review reason of 1 to ${MAX_REASON_LENGTH} characters.`);
    }
    const state = await revisionState(ctx, draft);
    if (!state || state.approved.length === 0) {
      return refuse("not_a_revision", "No children are enrolled on this route's current version. Approve it from Route review.");
    }
    if (state.route.scheduledRevisionId) {
      return refuse("already_decided", "This route has a scheduled revision. Cancel it before approving another.");
    }
    const draftRefusal = checkRevisionDraft(draft, state);
    if (draftRefusal) return draftRefusal;
    if (state.activeRun) {
      return refuse("route_trip_active", "A trip is running on the current version and keeps it. Approve after that trip ends.");
    }

    const review = validateMigrationReview(state, draft, args);
    if (!review.ok) return review.result;
    return await applyMigration(ctx, state, draft, user, review, reviewNote, now());
  },
});

type Schedule = Doc<"routeRevisionSchedules">;
type ScheduleRefusal = Extract<RouteRevisionScheduleResult, { status: "refused" }>;

async function schoolZone(ctx: QueryCtx | MutationCtx): Promise<string | null> {
  const settings = await ctx.db.query("schoolServiceSettings")
    .withIndex("by_scope", q => q.eq("scope", "school")).unique();
  return settings?.serviceTimezone ?? null;
}

function scheduleResult(serviceTimezone: string | null, schedule: Schedule | null, status: "ready" | "ok" = "ok"): RouteRevisionScheduleResult {
  return {
    schemaVersion: SCHEMA_VERSION, status, serverNowMs: now(), serviceTimezone,
    schedule: schedule && {
      scheduleId: schedule._id, draftId: schedule.draftId, effectiveServiceDate: schedule.effectiveServiceDate,
      serviceTimezone: schedule.serviceTimezone, effectiveAtMs: schedule.effectiveAtMs, state: schedule.state,
      reviewMessage: schedule.reviewMessage, appliedVersionId: schedule.appliedVersionId,
    },
  };
}

function refuseSchedule(code: ScheduleRefusal["code"], message: string): ScheduleRefusal {
  return { schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: now(), code, message };
}

function effectiveAt(date: string, zone: string): number | null {
  if (!isCalendarDate(date)) return null;
  const previousDate = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const instant = endOfLocalDayMs(previousDate, zone);
  return localDate(instant, zone) === date ? instant : null;
}

function sameSchedule(saved: Schedule, args: ScheduleRouteRevisionArgs): boolean {
  const mapping = new Map(args.stopMapping.map(entry => [entry.stopId, entry.toSequence]));
  return saved.fromVersionId === args.currentVersionId && saved.effectiveServiceDate === args.effectiveServiceDate &&
    saved.serviceTimezone === args.serviceTimezone && saved.removalReason === args.removalReason?.trim() &&
    saved.reviewReason === args.reviewReason?.trim() &&
    reviewedStopsMatch(args.reviewedAssignmentStops, saved.reviewedAssignmentStops) &&
    args.stopMapping.length === saved.stopMapping.length && mapping.size === saved.stopMapping.length &&
    saved.stopMapping.every(entry => mapping.get(entry.stopId) === entry.toSequence);
}

export const scheduledRevision = query({
  args: { draftId: v.string() },
  handler: async (ctx, { draftId }): Promise<RouteRevisionScheduleResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const id = ctx.db.normalizeId("routeDrafts", draftId);
    if (!id) return refuseSchedule("not_found", "That draft doesn't exist.");
    const [zone, saved] = await Promise.all([
      schoolZone(ctx),
      ctx.db.query("routeRevisionSchedules").withIndex("by_draft", q => q.eq("draftId", id)).order("desc").first(),
    ]);
    return scheduleResult(zone, saved, "ready");
  },
});

export const scheduleRevision = mutation({
  args: {
    draftId: v.string(), requestId: v.string(), currentVersionId: v.string(),
    effectiveServiceDate: v.string(), serviceTimezone: v.string(),
    stopMapping: stopMappingValidator, reviewedAssignmentStops: reviewedStopsValidator,
    removalReason: v.optional(v.string()), reviewReason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<RouteRevisionScheduleResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "route.scheduleRevision", "routeDraft", args.draftId, "denied");
      return denied(caller.reason);
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(args.requestId)) {
      return refuseSchedule("request_conflict", "Reload the review before scheduling this revision.");
    }
    const id = ctx.db.normalizeId("routeDrafts", args.draftId);
    const draft = id ? await ctx.db.get(id) : null;
    if (!draft) return refuseSchedule("not_found", "That draft doesn't exist.");
    const [zone, prior] = await Promise.all([
      schoolZone(ctx),
      ctx.db.query("routeRevisionSchedules").withIndex("by_draft_request",
        q => q.eq("draftId", draft._id).eq("requestId", args.requestId)).unique(),
    ]);
    if (prior) {
      return sameSchedule(prior, args)
        ? scheduleResult(zone, prior)
        : refuseSchedule("request_conflict", "This request already saved a different schedule. Review the saved decision.");
    }
    if (!zone || zone !== args.serviceTimezone) {
      return refuseSchedule("invalid_timezone", "Confirm the school's current service time zone before scheduling.");
    }
    const effectiveAtMs = effectiveAt(args.effectiveServiceDate, zone);
    const reviewedAtMs = now();
    if (effectiveAtMs === null || effectiveAtMs <= reviewedAtMs) {
      return refuseSchedule("invalid_effective_date", "Choose a future date in the school's service time zone.");
    }
    if (draft.status !== "submitted") return refuseSchedule("already_decided", "This draft has already been decided.");
    const reviewReason = args.reviewReason?.trim();
    if (args.reviewReason !== undefined && (!reviewReason || reviewReason.length > MAX_REASON_LENGTH)) {
      return refuseSchedule("reason_required", `Use a review reason of 1 to ${MAX_REASON_LENGTH} characters.`);
    }
    const state = await revisionState(ctx, draft);
    if (!state || state.approved.length === 0) {
      return refuseSchedule("not_a_revision", "There are no approved assignments on this route's current version.");
    }
    if (state.route.scheduledRevisionId) {
      return refuseSchedule("already_decided", "This route already has a scheduled revision. Cancel it before scheduling another.");
    }
    if (state.currentId !== args.currentVersionId) {
      return refuseSchedule("assignment_mapping_required", "The current route version changed. Reload the review and choose again.");
    }
    const draftRefusal = checkRevisionDraft(draft, state);
    if (draftRefusal) return draftRefusal;
    const review = validateMigrationReview(state, draft, {
      ...args, reviewedAssignmentIds: args.reviewedAssignmentStops.map(entry => entry.assignmentId),
    });
    if (!review.ok) return review.result;

    const scheduleId = await ctx.db.insert("routeRevisionSchedules", {
      routeId: state.route._id, draftId: draft._id, fromVersionId: state.currentId,
      requestId: args.requestId, reviewedByUserId: caller.user._id, reviewedAtMs,
      effectiveServiceDate: args.effectiveServiceDate, serviceTimezone: zone, effectiveAtMs,
      reviewedAssignmentStops: args.reviewedAssignmentStops, stopMapping: args.stopMapping,
      removalReason: args.removalReason?.trim(), reviewReason, state: "scheduled",
    });
    await ctx.db.patch(state.route._id, { scheduledRevisionId: scheduleId });
    await ctx.scheduler.runAt(effectiveAtMs, internal.routeMigrations.activateScheduledRevision, { scheduleId });
    await audit(ctx, caller.user, "route.scheduleRevision", "routeDraft", draft._id, "allowed", { source: "staff_web" });
    return scheduleResult(zone, await ctx.db.get(scheduleId));
  },
});

export const cancelScheduledRevision = mutation({
  args: { scheduleId: v.string() },
  handler: async (ctx, { scheduleId }): Promise<RouteRevisionScheduleResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "route.cancelScheduledRevision", "routeRevisionSchedule", scheduleId, "denied");
      return denied(caller.reason);
    }
    const id = ctx.db.normalizeId("routeRevisionSchedules", scheduleId);
    const schedule = id ? await ctx.db.get(id) : null;
    if (!schedule) return refuseSchedule("not_found", "That schedule doesn't exist.");
    const zone = await schoolZone(ctx);
    if (schedule.state === "cancelled") return scheduleResult(zone, schedule);
    if (schedule.state === "applied") return refuseSchedule("already_decided", "This revision is already in effect.");
    const route = await ctx.db.get(schedule.routeId);
    if (route?.scheduledRevisionId === schedule._id) await ctx.db.patch(route._id, { scheduledRevisionId: undefined });
    await ctx.db.patch(schedule._id, { state: "cancelled", reviewMessage: undefined });
    await audit(ctx, caller.user, "route.cancelScheduledRevision", "routeDraft", schedule.draftId, "allowed", { source: "staff_web" });
    return scheduleResult(zone, await ctx.db.get(schedule._id));
  },
});

async function markNeedsReview(ctx: MutationCtx, schedule: Schedule, message: string) {
  const route = await ctx.db.get(schedule.routeId);
  if (route?.scheduledRevisionId === schedule._id) await ctx.db.patch(route._id, { scheduledRevisionId: undefined });
  await ctx.db.patch(schedule._id, { state: "needs_review", reviewMessage: message });
  return undefined;
}

/** An unlinked staff replacement can keep this version only while a start could still be uploaded. */
async function pendingReplacement(ctx: MutationCtx, versionId: Id<"routeVersions">, atMs: number) {
  const run = await ctx.db.query("runs")
    .withIndex("by_route_version_state_cancelled_at", q => q.eq("routeVersionId", versionId)
      .eq("state", "cancelled").gt("cancelledAtMs", atMs - MAX_START_AGE_MS))
    .filter(q => q.and(q.neq(q.field("replacementDeviceId"), undefined), q.eq(q.field("replacedByRunId"), undefined)))
    .order("desc").first();
  if (!run?.replacementDeviceId || !run.serviceDate || !isCalendarDate(run.serviceDate) ||
    !isValidTimeZone(run.serviceTimezone) || endOfLocalDayMs(run.serviceDate, run.serviceTimezone) + MAX_START_AGE_MS <= atMs) {
    return null;
  }
  const device = await ctx.db.get(run.replacementDeviceId);
  return device && !device.revoked ? run : null;
}

async function activateDueSchedule(ctx: MutationCtx, schedule: Schedule, atMs: number): Promise<Doc<"runs"> | undefined> {
  if (schedule.effectiveAtMs > atMs || (schedule.state !== "scheduled" && schedule.state !== "waiting_for_trip")) return;
  const [draft, reviewer, zone] = await Promise.all([
    ctx.db.get(schedule.draftId), ctx.db.get(schedule.reviewedByUserId), schoolZone(ctx),
  ]);
  if (!reviewer || !hasActiveStaffAccess(reviewer)) {
    return await markNeedsReview(ctx, schedule, "The scheduling reviewer no longer has staff access. Review the revision again.");
  }
  if (zone !== schedule.serviceTimezone) {
    return await markNeedsReview(ctx, schedule, "The school's service time zone changed. Review the effective date again.");
  }
  const state = draft?.status === "submitted" ? await revisionState(ctx, draft) : null;
  if (!draft || !state || state.currentId !== schedule.fromVersionId || state.route.scheduledRevisionId !== schedule._id) {
    return await markNeedsReview(ctx, schedule, "The current route or draft changed. Review the revision again.");
  }
  if (state.approved.length === 0) {
    return await markNeedsReview(ctx, schedule, "The route no longer has any enrolled children. Review the revision again.");
  }
  const draftRefusal = checkRevisionDraft(draft, state);
  if (draftRefusal) return await markNeedsReview(ctx, schedule, draftRefusal.message);
  const review = validateMigrationReview(state, draft, {
    draftId: draft._id, stopMapping: schedule.stopMapping, reviewReason: schedule.reviewReason,
    removalReason: schedule.removalReason, reviewedAssignmentStops: schedule.reviewedAssignmentStops,
    reviewedAssignmentIds: schedule.reviewedAssignmentStops.map(entry => entry.assignmentId),
  });
  if (!review.ok) return await markNeedsReview(ctx, schedule, review.result.message);
  const replacement = state.activeRun ? null : await pendingReplacement(ctx, state.currentId, atMs);
  if (state.activeRun || replacement) {
    if (schedule.state === "scheduled") await ctx.db.patch(schedule._id, { state: "waiting_for_trip" });
    return replacement ?? undefined;
  }
  const applied = await applyMigration(ctx, state, draft, reviewer, review, schedule.reviewReason, atMs);
  if (applied.status !== "approved") throw new Error("a validated scheduled migration did not apply");
  const appliedVersionId = ctx.db.normalizeId("routeVersions", applied.routeVersionId);
  if (!appliedVersionId) throw new Error("a scheduled migration did not produce a route version");
  await ctx.db.patch(state.route._id, { scheduledRevisionId: undefined });
  await ctx.db.patch(schedule._id, { state: "applied", appliedVersionId });
}

/** Start requests reconcile the due revision before checking their route version. */
export async function reconcileDueRouteRevision(ctx: MutationCtx, version: Doc<"routeVersions">) {
  const route = version.routeId ? await ctx.db.get(version.routeId) : null;
  const schedule = route?.scheduledRevisionId ? await ctx.db.get(route.scheduledRevisionId) : null;
  const atMs = now();
  if (!schedule || schedule.effectiveAtMs > atMs) return null;
  return { replacement: await activateDueSchedule(ctx, schedule, atMs) };
}

export const activateScheduledRevision = internalMutation({
  args: { scheduleId: v.id("routeRevisionSchedules") },
  handler: async (ctx, { scheduleId }) => {
    const schedule = await ctx.db.get(scheduleId);
    if (!schedule) return;
    await activateDueSchedule(ctx, schedule, now());
    const current = await ctx.db.get(scheduleId);
    if (current?.state === "waiting_for_trip") {
      await ctx.scheduler.runAfter(RETRY_ACTIVE_TRIP_MS, internal.routeMigrations.activateScheduledRevision, { scheduleId });
    }
  },
});
