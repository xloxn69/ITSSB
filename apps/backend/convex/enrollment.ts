import {
  type CreateInvitationResult,
  type DecisionRefusalCode,
  type DecisionResult,
  type EligibleStop,
  type EnrollmentRefusalCode,
  type EnrollmentRequestForReview,
  type EnrollmentRequestResult,
  INVITATION_SCOPE_PAGE_SIZE,
  type InvitationListRow,
  NAMESAKE_LIMIT,
  type InvitationPageResult,
  type InvitationScope,
  type InvitationScopesResult,
  type InvitationSummary,
  inventorySearchRunnable,
  type ListEnrollmentRequestsResult,
  type EnrollmentRequestsPageResult,
  type ListInvitationsResult,
  MAX_ADDRESS_LENGTH,
  MAX_ENROLLMENT_INVITATION_TTL_MS,
  MAX_GUARDIAN_INVITATION_TTL_MS,
  MAX_NOTE_LENGTH,
  MAX_REASON_LENGTH,
  MAX_STUDENT_NAME_LENGTH,
  MIN_INVITATION_TTL_MS,
  type MyEnrollmentRequestsResult,
  type PreviewInvitationResult,
  SCHEMA_VERSION,
  STAFF_INVENTORY_PAGE_SIZE,
  STUDENT_IDENTITY_LIMIT,
  type StudentIdentity,
  studentRecordReference,
} from "@itssb/contracts";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalMutation, type MutationCtx, mutation, type QueryCtx, query } from "./_generated/server";
import { approvedFamilyUser, boundedText, callerIdentity, isRequestId, signedInAccount, stopLabel, tokenProblem } from "./lib/family";
import { accessUnavailable, audit, denied, insertAudit, staffCaller } from "./lib/staff";
import { searchRefused, searchRefusedValidator } from "./lib/staffResults";
import { requestPageArgs, requestDateRange } from "./lib/requestHistory";
import { generateToken, resolveToken, tokenHash } from "./lib/tokens";

/**
 * Route enrollment (docs/09 §4, docs/08 §9). A family scans or types a
 * route invitation, enters the student's name and address privately,
 * chooses one of the route's approved stops (or none, for manual review),
 * and submits once. Staff approve or reject. Only approval creates the
 * account link, student, and assignment, so a pending applicant can track
 * nothing.
 */

const now = () => Date.now();

function refusedRequest(code: EnrollmentRefusalCode, message: string): EnrollmentRequestResult {
  return { schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: now(), code, message };
}

export function refusedDecision(code: DecisionRefusalCode, message: string): DecisionResult {
  return { schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: now(), code, message };
}

/** The approved stops of a route's current version, in travel order. */
export async function eligibleStops(ctx: QueryCtx, versionId: Id<"routeVersions">): Promise<EligibleStop[]> {
  const stops = await ctx.db
    .query("stops")
    .withIndex("by_route_version", (q) => q.eq("routeVersionId", versionId))
    .collect();
  return stops
    .map((s, i) => ({ stopId: s._id as string, label: s.label, sequence: s.sequence ?? i, instructions: s.instructions ?? null }))
    .sort((a, b) => a.sequence - b.sequence);
}

/** A stop only if it belongs to `versionId`; any other ID, valid or not, is ineligible. */
async function stopInVersion(ctx: QueryCtx, rawStopId: string, versionId: Id<"routeVersions">) {
  const id = ctx.db.normalizeId("stops", rawStopId);
  const stop = id ? await ctx.db.get(id) : null;
  return stop && stop.routeVersionId === versionId ? stop : null;
}

export const previewInvitation = query({
  args: { token: v.string() },
  handler: async (ctx, { token }): Promise<PreviewInvitationResult> => {
    if (!(await callerIdentity(ctx))) return denied("unauthenticated");
    const resolved = await resolveToken(ctx, token, "route_enrollment", now());
    if (!resolved.ok) return tokenProblem(resolved.problem);
    const route = resolved.token.routeId ? await ctx.db.get(resolved.token.routeId) : null;
    if (!route?.currentVersionId) return tokenProblem("unavailable");
    return {
      schemaVersion: SCHEMA_VERSION,
      status: "ready",
      serverNowMs: now(),
      applicantAccount: await signedInAccount(ctx),
      routeLabel: route.label,
      direction: route.direction,
      expiresAtMs: resolved.token.expiresAtMs,
      stops: await eligibleStops(ctx, route.currentVersionId),
    };
  },
});

export const request = mutation({
  args: {
    relationship: v.optional(v.union(v.literal("student"), v.literal("guardian"))),
    applicantName: v.optional(v.string()),
    requestId: v.string(),
    token: v.string(),
    studentName: v.string(),
    address: v.string(),
    stopId: v.union(v.string(), v.null()),
    note: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args): Promise<EnrollmentRequestResult> => {
    const applicant = await callerIdentity(ctx);
    if (!applicant) return denied("unauthenticated");

    const applicantName = args.applicantName === undefined ? undefined : boundedText(args.applicantName, MAX_STUDENT_NAME_LENGTH);
    if ((args.relationship === "guardian" && !applicantName) || applicantName === null) return refusedRequest("invalid_details", "Enter your own name separately from the child's name.");
    const studentName = boundedText(args.studentName, MAX_STUDENT_NAME_LENGTH);
    const address = boundedText(args.address, MAX_ADDRESS_LENGTH);
    const note = args.note === null || args.note.trim() === "" ? null : boundedText(args.note, MAX_NOTE_LENGTH);
    if (!isRequestId(args.requestId) || !studentName || !address || (args.note !== null && args.note.trim() !== "" && !note)) {
      return refusedRequest("invalid_details", "Check the student's name and address, then try again.");
    }

    // A retry of an earlier submission returns the stored result, even if
    // the invitation has expired since; the same requestId with different
    // content is a conflict.
    const prior = await ctx.db
      .query("enrollmentRequests")
      .withIndex("by_applicant_request", (q) => q.eq("applicantTokenIdentifier", applicant).eq("requestId", args.requestId))
      .unique();
    if (prior) {
      const invitation = await ctx.db.get(prior.invitationId);
      const same =
        invitation?.tokenHash === (await tokenHash(args.token)) &&
        prior.relationship === args.relationship &&
        prior.applicantName === applicantName &&
        prior.studentName === studentName &&
        prior.address === address &&
        (prior.note ?? null) === note &&
        ((prior.requestedStopId as string | undefined) ?? null) === args.stopId;
      if (!same) return refusedRequest("request_id_conflict", "This request was already sent with different details.");
      return { schemaVersion: SCHEMA_VERSION, status: "submitted", serverNowMs: now(), enrollmentRequestId: prior._id, requestStatus: prior.status };
    }

    const resolved = await resolveToken(ctx, args.token, "route_enrollment", now());
    if (!resolved.ok) return tokenProblem(resolved.problem);
    const route = resolved.token.routeId ? await ctx.db.get(resolved.token.routeId) : null;
    if (!route?.currentVersionId) return tokenProblem("unavailable");
    const versionId = route.currentVersionId;

    let stopId: Id<"stops"> | undefined;
    if (args.stopId !== null) {
      const stop = await stopInVersion(ctx, args.stopId, versionId);
      if (!stop) return refusedRequest("stop_not_eligible", "That stop isn't one of this route's approved stops.");
      stopId = stop._id;
    }

    if (args.relationship !== "guardian" && await isEnrolledOn(ctx, applicant, versionId)) {
      return refusedRequest("already_enrolled", "This account is already approved for this route.");
    }
    const mine = await ctx.db
      .query("enrollmentRequests")
      .withIndex("by_applicant", (q) => q.eq("applicantTokenIdentifier", applicant))
      .collect();
    if (mine.some((r) => r.status === "pending" && r.routeId === route._id &&
      (args.relationship === "guardian" ? r.relationship === "guardian" && sameName(r.studentName, studentName) && r.address === address : r.relationship !== "guardian"))) {
      return refusedRequest("already_requested", "A request for this route is already waiting for the school.");
    }

    const id = await ctx.db.insert("enrollmentRequests", {
      applicantTokenIdentifier: applicant,
      ...(args.relationship ? { relationship: args.relationship } : {}),
      ...(applicantName ? { applicantName } : {}),
      applicantAccount: await signedInAccount(ctx),
      requestId: args.requestId,
      invitationId: resolved.token._id,
      routeId: route._id,
      routeVersionId: versionId,
      requestedDirection: route.direction,
      studentName,
      address,
      ...(note ? { note } : {}),
      ...(stopId ? { requestedStopId: stopId } : {}),
      status: "pending",
      submittedAtMs: now(),
    });
    await insertAudit(ctx, { kind: "identity", tokenIdentifier: applicant }, "enrollment.request", "enrollmentRequests", id, "allowed", {
      source: "family_app",
    });
    return { schemaVersion: SCHEMA_VERSION, status: "submitted", serverNowMs: now(), enrollmentRequestId: id, requestStatus: "pending" };
  },
});

async function isEnrolledOn(ctx: QueryCtx, tokenIdentifier: string, versionId: Id<"routeVersions">) {
  const user = await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier))
    .unique();
  if (!user) return false;
  const students = await ctx.db
    .query("students")
    .withIndex("by_user", (q) => q.eq("userId", user._id))
    .collect();
  for (const student of students) {
    const assignments = await ctx.db
      .query("assignments")
      .withIndex("by_student", (q) => q.eq("studentId", student._id))
      .collect();
    if (assignments.some((a) => a.status === "approved" && a.routeVersionId === versionId)) return true;
  }
  return false;
}

export const myRequests = query({
  args: {},
  handler: async (ctx): Promise<MyEnrollmentRequestsResult> => {
    const applicant = await callerIdentity(ctx);
    if (!applicant) return denied("unauthenticated");
    const rows = await ctx.db
      .query("enrollmentRequests")
      .withIndex("by_applicant", (q) => q.eq("applicantTokenIdentifier", applicant))
      .order("desc")
      .take(50);
    const requests = [];
    for (const r of rows) {
      const route = await ctx.db.get(r.routeId);
      const requestedDirection = r.requestedDirection ?? route?.direction;
      requests.push({
        enrollmentRequestId: r._id as string,
        routeLabel: route?.label ?? "Route",
        direction: requestedDirection ?? "to_school",
        ...(requestedDirection ? { requestedDirection } : {}),
        ...(r.approvedRelationship ?? r.relationship ? { relationship: r.approvedRelationship ?? r.relationship } : {}),
        studentName: r.studentName,
        requestedStopLabel: await stopLabel(ctx, r.requestedStopId),
        status: r.status,
        submittedAtMs: r.submittedAtMs,
        decidedAtMs: r.reviewedAtMs ?? null,
        decisionReason: r.status === "rejected" ? (r.decisionReason ?? null) : null,
      });
    }
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(), requests };
  },
});

// MARK: Staff

export const listRequests = query({
  args: {},
  handler: async (ctx): Promise<ListEnrollmentRequestsResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const pending = await ctx.db
      .query("enrollmentRequests")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(200);
    const decided = [
      ...(await ctx.db.query("enrollmentRequests").withIndex("by_status", (q) => q.eq("status", "approved")).order("desc").take(50)),
      ...(await ctx.db.query("enrollmentRequests").withIndex("by_status", (q) => q.eq("status", "rejected")).order("desc").take(50)),
    ].sort((a, b) => (b.reviewedAtMs ?? 0) - (a.reviewedAtMs ?? 0));
    const requests = await Promise.all([...pending, ...decided].map(r => reviewRequest(ctx, r)));
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(), requests };
  },
});

/** Complete bounded staff history, newest submission first. */
export const pageRequests = query({
  args: { ...requestPageArgs, routeId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<EnrollmentRequestsPageResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const { from, until } = requestDateRange(args);
    const status = args.status ?? "pending";
    const routeId = args.routeId ? ctx.db.normalizeId("routes", args.routeId) : null;
    if (args.routeId && !routeId) throw new Error("Choose a valid route.");
    const rows = routeId
      ? ctx.db.query("enrollmentRequests").withIndex("by_route_status", q => q.eq("routeId", routeId).eq("status", status).gte("submittedAtMs", from).lt("submittedAtMs", until))
      : ctx.db.query("enrollmentRequests").withIndex("by_status", q => q.eq("status", status).gte("submittedAtMs", from).lt("submittedAtMs", until));
    const result = await rows.order("desc").paginate({ cursor: args.cursor ?? null, numItems: 10 });
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(),
      requests: await Promise.all(result.page.map(r => reviewRequest(ctx, r))),
      nextCursor: result.isDone ? null : result.continueCursor };
  },
});

async function reviewRequest(ctx: QueryCtx, r: Doc<"enrollmentRequests">): Promise<EnrollmentRequestForReview> {
  const route = await ctx.db.get(r.routeId);
  const reviewer = r.reviewedByUserId ? await ctx.db.get(r.reviewedByUserId) : null;
  return {
    enrollmentRequestId: r._id,
    routeId: r.routeId,
    routeLabel: route?.label ?? "Route",
    direction: route?.direction ?? "to_school",
    ...(r.relationship ? { relationship: r.relationship } : {}),
    ...(r.approvedRelationship ? { approvedRelationship: r.approvedRelationship } : {}),
    ...(r.applicantName ? { applicantName: r.applicantName } : {}),
    ...(r.applicantAccount ? { applicantAccount: r.applicantAccount } : {}),
    studentName: r.studentName,
    address: r.address,
    note: r.note ?? null,
    requestedStopId: r.requestedStopId ?? null,
    requestedStopLabel: await stopLabel(ctx, r.requestedStopId),
    eligibleStops: route?.currentVersionId ? await eligibleStops(ctx, route.currentVersionId) : [],
    status: r.status,
    submittedAtMs: r.submittedAtMs,
    decidedAtMs: r.reviewedAtMs ?? null,
    reviewerName: reviewer?.displayName ?? null,
    decisionReason: r.decisionReason ?? null,
    assignmentId: r.assignmentId ?? null,
  };
}

function sameName(a: string, b: string): boolean {
  const norm = (x: string) => x.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  return norm(a) === norm(b);
}

async function pendingRequest(ctx: MutationCtx, raw: string) {
  const id = ctx.db.normalizeId("enrollmentRequests", raw);
  return id ? await ctx.db.get(id) : null;
}

/**
 * Approves a request onto a stop of the route's *current* version. The stop
 * is chosen by staff (usually the one requested) and rechecked here.
 */
export const approve = mutation({
  args: { enrollmentRequestId: v.string(), stopId: v.string(),
    relationship: v.optional(v.union(v.literal("student"), v.literal("guardian"))), existingStudentId: v.optional(v.string()) },
  handler: async (ctx, { enrollmentRequestId, stopId, relationship, existingStudentId }): Promise<DecisionResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "enrollment.approve", "enrollmentRequests", enrollmentRequestId, "denied");
      return denied(caller.reason);
    }
    const r = await pendingRequest(ctx, enrollmentRequestId);
    if (!r) return refusedDecision("not_found", "That request doesn't exist.");
    if (r.status !== "pending") return refusedDecision("already_decided", "This request has already been decided.");
    const route = await ctx.db.get(r.routeId);
    if (!route?.currentVersionId) return refusedDecision("route_unavailable", "This route has no approved version.");
    const stop = await stopInVersion(ctx, stopId, route.currentVersionId);
    if (!stop) return refusedDecision("stop_not_eligible", "Choose one of the route's current approved stops.");

    if (!relationship || (r.relationship && r.relationship !== relationship)) {
      return refusedDecision("account_conflict", "Verify the applicant's student or guardian relationship before approving. A declared guardian request cannot become a student account.");
    }
    const selectedId = existingStudentId ? ctx.db.normalizeId("students", existingStudentId) : null;
    const selected = selectedId ? await ctx.db.get(selectedId) : null;
    if (existingStudentId && !selected) return refusedDecision("not_found", "That school student record is unavailable. Review the selection.");
    // Verify identity conflicts before creating an account or changing a child record.
    const user = await ctx.db.query("users").withIndex("by_token", q => q.eq("tokenIdentifier", r.applicantTokenIdentifier)).unique();
    if (user && user.role !== "family") return refusedDecision("account_conflict", "This sign-in belongs to a staff or driver account.");
    const ownStudent = user ? await ctx.db.query("students").withIndex("by_user", q => q.eq("userId", user._id)).first() : null;
    if (relationship === "student" && ((selected?.userId && selected.userId !== user?._id) ||
      (ownStudent && ownStudent._id !== selected?._id))) {
      return refusedDecision("account_conflict", "This student or sign-in already belongs to a different account. Verify the school record before linking.");
    }
    const existingStudent = selected;
    const assignments = existingStudent ? await ctx.db.query("assignments").withIndex("by_student", q => q.eq("studentId", existingStudent._id)).collect() : [];
    const assigned = assignments.find(a => a.status === "approved" && a.routeVersionId === route.currentVersionId);
    if (assigned && assigned.stopId !== stop._id) return refusedDecision("stop_not_eligible", "This child already has a different approved stop. Review their current assignment before approving.");
    const account = await approvedFamilyUser(ctx, r.applicantTokenIdentifier,
      relationship === "guardian" ? r.applicantName ?? r.applicantAccount?.displayName ?? "Family account" : r.studentName);
    if (!account) return refusedDecision("account_conflict", "This sign-in belongs to a staff or driver account.");
    const studentId = existingStudent?._id ?? await ctx.db.insert("students", {
      displayName: r.studentName, ...(relationship === "student" ? { userId: account._id } : {}),
    });
    if (relationship === "student" && existingStudent && !existingStudent.userId) await ctx.db.patch(studentId, { userId: account._id });
    const t = now();
    const assignmentId = assigned?._id ?? await ctx.db.insert("assignments", {
      studentId, routeVersionId: route.currentVersionId, stopId: stop._id, status: "approved",
      approvedByUserId: caller.user._id, approvedAtMs: t, enrollmentRequestId: r._id,
    });
    let guardianLinkId: Id<"guardianLinks"> | null = null;
    if (relationship === "guardian") {
      const existing = await ctx.db.query("guardianLinks").withIndex("by_guardian_student", q => q.eq("guardianUserId", account._id).eq("studentId", studentId)).first();
      const approval = { status: "approved" as const, approvedByUserId: caller.user._id, approvedAtMs: t };
      if (existing) {
        await ctx.db.patch(existing._id, { ...approval, revokedAtMs: undefined, revokedByUserId: undefined, revokeReason: undefined });
        guardianLinkId = existing._id;
      } else guardianLinkId = await ctx.db.insert("guardianLinks", { guardianUserId: account._id, studentId, ...approval });
    }
    await ctx.db.patch(r._id, { status: "approved", reviewedByUserId: caller.user._id, reviewedAtMs: t, assignmentId,
      approvedRelationship: relationship, ...(guardianLinkId ? { guardianLinkId } : {}) });
    await audit(ctx, caller.user, "enrollment.approve", "enrollmentRequests", r._id, "allowed", { source: "staff_web" });
    return { schemaVersion: SCHEMA_VERSION, status: "approved", serverNowMs: t, assignmentId, guardianLinkId };
  },
});

export const reject = mutation({
  args: { enrollmentRequestId: v.string(), reason: v.string() },
  handler: async (ctx, { enrollmentRequestId, reason }): Promise<DecisionResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "enrollment.reject", "enrollmentRequests", enrollmentRequestId, "denied");
      return denied(caller.reason);
    }
    const r = await pendingRequest(ctx, enrollmentRequestId);
    if (!r) return refusedDecision("not_found", "That request doesn't exist.");
    if (r.status !== "pending") return refusedDecision("already_decided", "This request has already been decided.");
    const why = boundedText(reason, MAX_REASON_LENGTH);
    if (!why) return refusedDecision("reason_required", "Give the family a reason.");
    await ctx.db.patch(r._id, { status: "rejected", reviewedByUserId: caller.user._id, reviewedAtMs: now(), decisionReason: why });
    // The free-text reason stays on the private request: it may mention the address.
    await audit(ctx, caller.user, "enrollment.reject", "enrollmentRequests", r._id, "allowed", { source: "staff_web" });
    return { schemaVersion: SCHEMA_VERSION, status: "rejected", serverNowMs: now() };
  },
});

// MARK: Staff: invitations

/**
 * Creates a route enrollment invitation. An action, so the token comes from
 * real randomness; the inner mutation checks staff access (the caller's
 * identity carries through `runMutation`) and stores only the hash.
 */
export const createRouteInvitation = action({
  args: { routeId: v.string(), ttlMs: v.number() },
  handler: async (ctx, { routeId, ttlMs }): Promise<CreateInvitationResult> => {
    const token = generateToken();
    const result: CreateInvitationResult = await ctx.runMutation(internal.enrollment.insertInvitation, {
      tokenHash: (await tokenHash(token)) as string,
      purpose: "route_enrollment",
      scopeId: routeId,
      ttlMs,
    });
    return result.status === "created" ? { ...result, token } : result;
  },
});

/** Shared by both invitation actions. Returns `created` without the token; the action adds it. */
export const insertInvitation = internalMutation({
  args: {
    tokenHash: v.string(),
    purpose: v.union(v.literal("route_enrollment"), v.literal("guardian_link")),
    scopeId: v.string(),
    ttlMs: v.number(),
  },
  handler: async (ctx, { tokenHash: hash, purpose, scopeId, ttlMs }): Promise<CreateInvitationResult> => {
    const auditAction = purpose === "route_enrollment" ? "invitation.createEnrollment" : "invitation.createGuardian";
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, auditAction, "scopedTokens", undefined, "denied");
      return denied(caller.reason);
    }
    const refuse = (code: "not_found" | "invalid_ttl" | "route_unavailable", message: string): CreateInvitationResult => ({
      schemaVersion: SCHEMA_VERSION,
      status: "refused",
      serverNowMs: now(),
      code,
      message,
    });
    const maxTtl = purpose === "route_enrollment" ? MAX_ENROLLMENT_INVITATION_TTL_MS : MAX_GUARDIAN_INVITATION_TTL_MS;
    if (!Number.isFinite(ttlMs) || ttlMs < MIN_INVITATION_TTL_MS || ttlMs > maxTtl) {
      return refuse("invalid_ttl", "Choose a lifetime between one hour and the allowed maximum.");
    }
    let scope: { routeId: Id<"routes"> } | { studentId: Id<"students"> };
    let routeDetails: { routeLabel: string; routeDirection: Doc<"routes">["direction"] } | undefined;
    if (purpose === "route_enrollment") {
      const id = ctx.db.normalizeId("routes", scopeId);
      const route = id ? await ctx.db.get(id) : null;
      if (!route) return refuse("not_found", "That route doesn't exist.");
      if (!route.currentVersionId) return refuse("route_unavailable", "Approve a route version before inviting families.");
      scope = { routeId: route._id };
      routeDetails = { routeLabel: route.label, routeDirection: route.direction };
    } else {
      const id = ctx.db.normalizeId("students", scopeId);
      const student = id ? await ctx.db.get(id) : null;
      if (!student) return refuse("not_found", "That student doesn't exist.");
      scope = { studentId: student._id };
    }
    const t = now();
    const invitationId = await ctx.db.insert("scopedTokens", {
      tokenHash: hash,
      purpose,
      ...scope,
      issuedByUserId: caller.user._id,
      issuedAtMs: t,
      expiresAtMs: t + ttlMs,
      revoked: false,
      singleUse: purpose === "guardian_link",
    });
    await audit(ctx, caller.user, auditAction, "scopedTokens", invitationId, "allowed", { source: "staff_web" });
    return {
      schemaVersion: SCHEMA_VERSION, status: "created", serverNowMs: t, invitationId, token: "",
      expiresAtMs: t + ttlMs, ...routeDetails,
    };
  },
});

/** One family invitation as staff see it: never its code or hash. Labels come from small route, student and user documents. */
async function invitationSummary(ctx: QueryCtx, row: Doc<"scopedTokens">): Promise<InvitationSummary> {
  const route = row.routeId ? await ctx.db.get(row.routeId) : null;
  const student = row.studentId ? await ctx.db.get(row.studentId) : null;
  const issuer = row.issuedByUserId ? await ctx.db.get(row.issuedByUserId) : null;
  return {
    invitationId: row._id,
    purpose: row.purpose as "route_enrollment" | "guardian_link",
    routeLabel: route?.label ?? null,
    studentDisplayName: student?.displayName ?? null,
    issuedAtMs: row.issuedAtMs,
    issuedByName: issuer?.displayName ?? null,
    expiresAtMs: row.expiresAtMs,
    revoked: row.revoked,
    usedAtMs: row.usedAtMs ?? null,
  };
}

/** Older unpaged read, kept for staff pages already open: at most 100 invitations of each kind. */
export const listInvitations = query({
  args: {},
  handler: async (ctx): Promise<ListInvitationsResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const rows: Doc<"scopedTokens">[] = [];
    for (const purpose of ["route_enrollment", "guardian_link"] as const) {
      rows.push(...(await ctx.db.query("scopedTokens").withIndex("by_purpose", (q) => q.eq("purpose", purpose)).order("desc").take(100)));
    }
    rows.sort((a, b) => b.issuedAtMs - a.issuedAtMs);
    const invitations: InvitationSummary[] = [];
    for (const row of rows) invitations.push(await invitationSummary(ctx, row));
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(), invitations };
  },
});

const invitationPurpose = v.union(v.literal("route_enrollment"), v.literal("guardian_link"));
const nullable = <T extends Parameters<typeof v.union>[0]>(x: T) => v.union(x, v.null());
const routeDirectionValidator = v.union(v.literal("to_school"), v.literal("from_school"));

/** Stop-document bytes one answer reads for labels. Stops carry free-text instructions, so past this a stop shows as not loaded. */
const STOP_LABEL_BYTES = 32 * 1024;

/** A student's approved assignments and guardian links, each read once per answer: small documents only. */
interface Approved { assignments: Doc<"assignments">[]; links: Doc<"guardianLinks">[] }

/**
 * What one answer reads to describe students: each student's approved rows
 * once, and stop labels until the stop-document byte budget is spent. Reads
 * happen one at a time, so the budget is overrun by one stop at most.
 */
interface IdentityReads {
  approved: Map<Id<"students">, Promise<Approved>>;
  stopLabel: (stopId: Id<"stops">) => Promise<string | null>;
}

function identityReads(ctx: QueryCtx): IdentityReads {
  const labels = new Map<Id<"stops">, string>();
  let spent = 0;
  return {
    approved: new Map(),
    stopLabel: async (stopId) => {
      const known = labels.get(stopId);
      if (known !== undefined) return known;
      if (spent >= STOP_LABEL_BYTES) return null;
      const stop = await ctx.db.get(stopId);
      spent += stop ? new TextEncoder().encode(JSON.stringify(stop)).byteLength : 0;
      const label = stop?.label ?? "Stop";
      labels.set(stopId, label);
      return label;
    },
  };
}

/** Only approved rows are read, so ended ones never crowd out a current route or guardian. */
function approvedRows(ctx: QueryCtx, studentId: Id<"students">, reads: IdentityReads): Promise<Approved> {
  const known = reads.approved.get(studentId);
  if (known) return known;
  const read = (async () => ({
    assignments: await ctx.db.query("assignments")
      .withIndex("by_student_status", (q) => q.eq("studentId", studentId).eq("status", "approved"))
      .take(STUDENT_IDENTITY_LIMIT + 1),
    links: await ctx.db.query("guardianLinks")
      .withIndex("by_student_status", (q) => q.eq("studentId", studentId).eq("status", "approved"))
      .take(STUDENT_IDENTITY_LIMIT + 1),
  }))();
  reads.approved.set(studentId, read);
  return read;
}

/** Two records look alike when they share approved stops, approved guardians and own-account status: compared by ID, reading no stop or user. */
function lookalikeKey(student: Doc<"students">, rows: Approved): string {
  return JSON.stringify([rows.assignments.map((a) => a.stopId).toSorted(), rows.links.map((l) => l.guardianUserId).toSorted(), student.userId !== undefined]);
}

/**
 * How staff tell this student from others with the same name: the full
 * record ID and its short reference, and what the staff Students page already
 * shows (approved routes and stops, guardians' names, own account). Route
 * names come from the small route document whose current version the stop is
 * on, never from the version itself, which carries its recorded path. Also
 * counts the other records named exactly the same, and those that look alike,
 * wherever they fall in a list: advice only, reading at most
 * `NAMESAKE_LIMIT + 1` records of a name and none of their stops.
 */
async function studentIdentity(ctx: QueryCtx, student: Doc<"students">, reads: IdentityReads): Promise<StudentIdentity> {
  const own = await approvedRows(ctx, student._id, reads);
  const routes: StudentIdentity["routes"] = [];
  for (const a of own.assignments.slice(0, STUDENT_IDENTITY_LIMIT)) {
    const route = await ctx.db.query("routes").withIndex("by_current_version", (q) => q.eq("currentVersionId", a.routeVersionId)).first();
    routes.push({ routeLabel: route?.label ?? null, stopLabel: await reads.stopLabel(a.stopId) });
  }
  const guardians: string[] = [];
  for (const link of own.links.slice(0, STUDENT_IDENTITY_LIMIT)) guardians.push((await ctx.db.get(link.guardianUserId))?.displayName ?? "Guardian");
  const named = await ctx.db.query("students")
    .withIndex("by_display_name", (q) => q.eq("displayName", student.displayName))
    .take(NAMESAKE_LIMIT + 1);
  const key = lookalikeKey(student, own);
  let namesakes = 0;
  let lookalikes = 0;
  for (const other of named) {
    if (other._id === student._id) continue;
    namesakes++;
    if (lookalikeKey(other, await approvedRows(ctx, other._id, reads)) === key) lookalikes++;
  }
  return {
    studentId: student._id,
    reference: studentRecordReference(student._id),
    routes,
    guardians,
    hasOwnAccount: student.userId !== undefined,
    more: own.assignments.length > STUDENT_IDENTITY_LIMIT || own.links.length > STUDENT_IDENTITY_LIMIT,
    namesakes,
    namesakesComplete: named.length <= NAMESAKE_LIMIT,
    lookalikes,
  };
}

const studentIdentityValidator = v.object({
  studentId: v.string(),
  reference: v.string(),
  routes: v.array(v.object({ routeLabel: nullable(v.string()), stopLabel: nullable(v.string()) })),
  guardians: v.array(v.string()),
  hasOwnAccount: v.boolean(),
  more: v.boolean(),
  namesakes: v.number(),
  namesakesComplete: v.boolean(),
  lookalikes: v.number(),
});

/** One invitation in a paged list, with its route's direction or its student's details, each student's read once per page. */
async function invitationListRow(
  ctx: QueryCtx,
  row: Doc<"scopedTokens">,
  identities: Map<Id<"students">, Promise<StudentIdentity>>,
  reads: IdentityReads,
): Promise<InvitationListRow> {
  const route = row.routeId ? await ctx.db.get(row.routeId) : null;
  const student = row.studentId ? await ctx.db.get(row.studentId) : null;
  const issuer = row.issuedByUserId ? await ctx.db.get(row.issuedByUserId) : null;
  if (student && !identities.has(student._id)) identities.set(student._id, studentIdentity(ctx, student, reads));
  return {
    invitationId: row._id,
    purpose: row.purpose as "route_enrollment" | "guardian_link",
    routeLabel: route?.label ?? null,
    studentDisplayName: student?.displayName ?? null,
    issuedAtMs: row.issuedAtMs,
    issuedByName: issuer?.displayName ?? null,
    expiresAtMs: row.expiresAtMs,
    revoked: row.revoked,
    usedAtMs: row.usedAtMs ?? null,
    ...(row.purpose === "route_enrollment" ? { routeDirection: route?.direction ?? null } : {}),
    ...(student ? { student: await identities.get(student._id)! } : {}),
  };
}

const invitationRowValidator = v.object({
  invitationId: v.string(),
  purpose: invitationPurpose,
  routeLabel: nullable(v.string()),
  studentDisplayName: nullable(v.string()),
  issuedAtMs: v.number(),
  issuedByName: nullable(v.string()),
  expiresAtMs: v.number(),
  revoked: v.boolean(),
  usedAtMs: nullable(v.number()),
  routeDirection: v.optional(nullable(routeDirectionValidator)),
  student: v.optional(studentIdentityValidator),
});

/**
 * The routes (route invitations) or students (guardian invitations) whose
 * name matches, closest match first, a page at a time, so staff can list one
 * of them. A student comes with the details that tell them from another of
 * the same name. Reads only small route, student, assignment, guardian link
 * and user documents, stops up to a byte budget, and never a route version.
 */
export const invitationScopes = query({
  args: { purpose: invitationPurpose, text: v.string(), cursor: v.optional(v.string()) },
  returns: v.union(
    v.object({
      schemaVersion: v.literal(SCHEMA_VERSION),
      status: v.literal("ready"),
      serverNowMs: v.number(),
      scopes: v.array(v.object({
        scopeId: v.string(),
        label: v.string(),
        direction: nullable(routeDirectionValidator),
        student: v.optional(studentIdentityValidator),
      })),
      nextCursor: nullable(v.string()),
    }),
    searchRefusedValidator,
    accessUnavailable,
  ),
  handler: async (ctx, { purpose, text, cursor }): Promise<InvitationScopesResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const term = text.trim();
    if (!term || !inventorySearchRunnable(term)) return searchRefused();
    const options = { cursor: cursor ?? null, numItems: INVITATION_SCOPE_PAGE_SIZE };
    const scopes: InvitationScope[] = [];
    if (purpose === "route_enrollment") {
      const result = await ctx.db.query("routes").withSearchIndex("search_label", (q) => q.search("label", term)).paginate(options);
      for (const r of result.page) scopes.push({ scopeId: r._id, label: r.label, direction: r.direction });
      return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(), scopes, nextCursor: result.isDone ? null : result.continueCursor };
    }
    const result = await ctx.db.query("students").withSearchIndex("search_display_name", (q) => q.search("displayName", term)).paginate(options);
    const reads = identityReads(ctx);
    for (const st of result.page) scopes.push({ scopeId: st._id, label: st.displayName, direction: null, student: await studentIdentity(ctx, st, reads) });
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(), scopes, nextCursor: result.isDone ? null : result.continueCursor };
  },
});

/**
 * One kind of family invitation, newest first, a page at a time (docs/08 §11);
 * with `scopeId`, only that route's (route invitations) or student's
 * (guardian invitations). Each page reads one index range, so its cursor and
 * end of results are exact.
 */
export const pageInvitations = query({
  args: { purpose: invitationPurpose, scopeId: v.optional(v.string()), cursor: v.optional(v.string()) },
  returns: v.union(
    v.object({
      schemaVersion: v.literal(SCHEMA_VERSION),
      status: v.literal("ready"),
      serverNowMs: v.number(),
      invitations: v.array(invitationRowValidator),
      nextCursor: nullable(v.string()),
    }),
    v.object({ schemaVersion: v.literal(SCHEMA_VERSION), status: v.literal("not_found"), serverNowMs: v.number() }),
    accessUnavailable,
  ),
  handler: async (ctx, { purpose, scopeId, cursor }): Promise<InvitationPageResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const options = { cursor: cursor ?? null, numItems: STAFF_INVENTORY_PAGE_SIZE };
    let result;
    if (scopeId === undefined) {
      result = await ctx.db.query("scopedTokens").withIndex("by_purpose", (q) => q.eq("purpose", purpose)).order("desc").paginate(options);
    } else if (purpose === "route_enrollment") {
      const routeId = ctx.db.normalizeId("routes", scopeId);
      if (!routeId || !(await ctx.db.get(routeId))) return { schemaVersion: SCHEMA_VERSION, status: "not_found", serverNowMs: now() };
      result = await ctx.db.query("scopedTokens").withIndex("by_route_issued", (q) => q.eq("routeId", routeId)).order("desc").paginate(options);
    } else {
      const studentId = ctx.db.normalizeId("students", scopeId);
      if (!studentId || !(await ctx.db.get(studentId))) return { schemaVersion: SCHEMA_VERSION, status: "not_found", serverNowMs: now() };
      result = await ctx.db.query("scopedTokens").withIndex("by_student_issued", (q) => q.eq("studentId", studentId)).order("desc").paginate(options);
    }
    const invitations: InvitationListRow[] = [];
    const identities = new Map<Id<"students">, Promise<StudentIdentity>>();
    const reads = identityReads(ctx);
    // Only this kind: a route or student range never holds another, but check rather than assume.
    for (const row of result.page) if (row.purpose === purpose) invitations.push(await invitationListRow(ctx, row, identities, reads));
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(), invitations,
      nextCursor: result.isDone ? null : result.continueCursor };
  },
});

/** Revokes an enrollment or guardian invitation. Idempotent. Check-in challenges end with their run. */
export const revokeInvitation = mutation({
  args: { invitationId: v.string() },
  handler: async (ctx, { invitationId }): Promise<DecisionResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "invitation.revoke", "scopedTokens", invitationId, "denied");
      return denied(caller.reason);
    }
    const id = ctx.db.normalizeId("scopedTokens", invitationId);
    const row = id ? await ctx.db.get(id) : null;
    // Check-in challenges end with their run; staff invitations have their own revoke.
    if (!row || (row.purpose !== "route_enrollment" && row.purpose !== "guardian_link")) {
      return refusedDecision("not_found", "That invitation doesn't exist.");
    }
    if (!row.revoked) {
      await ctx.db.patch(row._id, { revoked: true });
      await audit(ctx, caller.user, "invitation.revoke", "scopedTokens", row._id, "allowed", { source: "staff_web" });
    }
    return { schemaVersion: SCHEMA_VERSION, status: "revoked", serverNowMs: now() };
  },
});
