import { type AssignStudentArgs, type CreateStudentArgs, type GetStudentResult, type ListStudentsResult, type SearchStudentsResult, MAX_STUDENT_FAMILY_LABEL_LENGTH, MAX_STUDENT_NAME_LENGTH, SCHEMA_VERSION, type SetStudentFamilyLabelResult, type StudentAssignmentOptionsResult, type StudentAssignmentResult, type StudentSummary, type StudentDirectoryResult, type StudentStopChangeOptionsResult } from "@itssb/contracts";
import { v } from "convex/values";
import { eligibleStops } from "./enrollment";
import { boundedText, isRequestId } from "./lib/family";
import { mutation, type MutationCtx, type QueryCtx, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { audit, denied, staffCaller } from "./lib/staff";

/**
 * Staff student list (docs/12): each student's assignments and guardian
 * links, for issuing guardian invitations and reviewing access. No
 * addresses: those stay on the enrollment request.
 */
export const list = query({
  args: {},
  handler: async (ctx): Promise<ListStudentsResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const students: StudentSummary[] = [];
    for (const student of await ctx.db.query("students").take(500)) students.push(await summarizeStudent(ctx, student));
    students.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), students };
  },
});

/** Staff-only cursor directory. Legacy list/search responses stay unchanged for installed clients. */
export const page = query({
  args: { cursor: v.optional(v.string()), text: v.optional(v.string()) },
  handler: async (ctx, { cursor, text }): Promise<StudentDirectoryResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const term = text?.trim() ?? "";
    if (term && (term.length < 2 || term.length > MAX_STUDENT_NAME_LENGTH)) {
      throw new Error(`Search must contain 2–${MAX_STUDENT_NAME_LENGTH} characters.`);
    }
    const options = { cursor: cursor ?? null, numItems: 25 };
    const result = term
      ? await ctx.db.query("students").withSearchIndex("search_display_name", q => q.search("displayName", term)).paginate(options)
      : await ctx.db.query("students").order("desc").paginate(options);
    const students = await Promise.all(result.page.map(student => summarizeStudent(ctx, student)));
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), students,
      nextCursor: result.isDone ? null : result.continueCursor };
  },
});

/** Staff lookup for deliberate enrollment linking, independent of the directory cap. */
export const search = query({
  args: { text: v.string() },
  handler: async (ctx, { text }): Promise<SearchStudentsResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const term = text.trim();
    const matches = term.length >= 2 && term.length <= MAX_STUDENT_NAME_LENGTH
      ? await ctx.db.query("students").withSearchIndex("search_display_name", q => q.search("displayName", term)).take(21)
      : [];
    const students: StudentSummary[] = [];
    for (const student of matches.slice(0, 20)) students.push(await summarizeStudent(ctx, student));
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), students, hasMore: matches.length > 20 };
  },
});

async function summarizeStudent(ctx: QueryCtx, student: Doc<"students">): Promise<StudentSummary> {
  const assignments: StudentSummary["assignments"] = [];
  for (const a of await ctx.db.query("assignments").withIndex("by_student", (q) => q.eq("studentId", student._id)).collect()) {
    const version = await ctx.db.get(a.routeVersionId);
    const route = version?.routeId ? await ctx.db.get(version.routeId) : null;
    const stop = await ctx.db.get(a.stopId);
    assignments.push({
      assignmentId: a._id,
      routeLabel: route?.label ?? version?.label ?? "Route",
      direction: route?.direction ?? null,
      stopLabel: stop?.label ?? "Stop",
      status: a.status,
    });
  }
  const guardians: StudentSummary["guardians"] = [];
  for (const link of await ctx.db.query("guardianLinks").withIndex("by_student", (q) => q.eq("studentId", student._id)).collect()) {
    const guardian = await ctx.db.get(link.guardianUserId);
    guardians.push({ guardianLinkId: link._id, guardianName: guardian?.displayName ?? "Guardian", status: link.status });
  }
  return {
    studentId: student._id, displayName: student.displayName, hasOwnAccount: student.userId !== undefined, assignments, guardians,
    ...(student.familyLabel ? { familyLabel: student.familyLabel } : {}),
    ...(student.familyLabelRevision === undefined ? {} : { familyLabelRevision: student.familyLabelRevision }),
  };
}

/** A saved record remains reachable independently of the bounded directory. */
export const get = query({
  args: { studentId: v.string() },
  handler: async (ctx, { studentId }): Promise<GetStudentResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const id = ctx.db.normalizeId("students", studentId);
    const student = id ? await ctx.db.get(id) : null;
    if (!student) return { schemaVersion: SCHEMA_VERSION, status: "not_found", serverNowMs: Date.now() };
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), student: await summarizeStudent(ctx, student) };
  },
});

/** Staff set a recognizable label without changing the student's name or access. */
export const setFamilyLabel = mutation({
  args: { studentId: v.string(), expectedFamilyLabelRevision: v.number(), familyLabel: v.string() },
  handler: async (ctx, args): Promise<SetStudentFamilyLabelResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const envelope = { schemaVersion: SCHEMA_VERSION, serverNowMs: Date.now() };
    const id = ctx.db.normalizeId("students", args.studentId);
    const student = id ? await ctx.db.get(id) : null;
    if (!student) return { ...envelope, status: "refused", code: "not_found", message: "That student record is no longer available." };
    const label = args.familyLabel.trim();
    if (label.length > MAX_STUDENT_FAMILY_LABEL_LENGTH || /[\r\n]/.test(label)) {
      return { ...envelope, status: "refused", code: "invalid_details", message: "Enter a family label on one line." };
    }
    const current = student.familyLabel ?? "";
    const revision = student.familyLabelRevision ?? 0;
    if (args.expectedFamilyLabelRevision !== revision) {
      if (label === current && args.expectedFamilyLabelRevision + 1 === revision) {
        return { ...envelope, status: "accepted" };
      }
      return { ...envelope, status: "refused", code: "label_changed", message: "The saved label changed. Review it before saving again." };
    }
    if (label === current) return { ...envelope, status: "accepted" };
    await ctx.db.patch(student._id, { familyLabel: label || undefined, familyLabelRevision: revision + 1 });
    await audit(ctx, caller.user, "student.setFamilyLabel", "students", student._id, "allowed", { source: "staff_web" });
    return { ...envelope, status: "accepted" };
  },
});

/** Only approved, current stops can be selected; caller identity is checked before reading. */
export const assignmentOptions = query({
  args: { routeId: v.string() },
  handler: async (ctx, { routeId }): Promise<StudentAssignmentOptionsResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const id = ctx.db.normalizeId("routes", routeId);
    const route = id ? await ctx.db.get(id) : null;
    if (!route?.currentVersionId) return { schemaVersion: SCHEMA_VERSION, status: "not_found", serverNowMs: Date.now() };
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), routeVersionId: route.currentVersionId, stops: await eligibleStops(ctx, route.currentVersionId) };
  },
});

type Refusal = Extract<StudentAssignmentResult, { status: "refused" }>;
function refuse(code: Refusal["code"], message: string): Refusal {
  return { schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: Date.now(), code, message };
}

async function saveAssignment(ctx: MutationCtx, args: CreateStudentArgs | AssignStudentArgs): Promise<StudentAssignmentResult> {
  const caller = await staffCaller(ctx);
  if (!caller.ok) return denied(caller.reason);
  if (!isRequestId(args.requestId)) return refuse("invalid_details", "This request identity is invalid. Start a new request.");
  const creating = "displayName" in args;
  const fingerprint = JSON.stringify(creating
    ? ["create", args.displayName, args.routeId, args.routeVersionId, args.stopId]
    : ["assign", args.studentId, args.routeId, args.routeVersionId, args.stopId]);
  const prior = await ctx.db.query("studentAssignmentRequests").withIndex("by_actor_request", q => q.eq("actorUserId", caller.user._id).eq("requestId", args.requestId)).unique();
  if (prior) {
    if (prior.fingerprint !== fingerprint) return refuse("request_id_conflict", "This request was already used with different details. Start a new request.");
    if (prior.refusal) return { ...refuse(prior.refusal.code as Refusal["code"], prior.refusal.message), serverNowMs: prior.atMs };
    return { schemaVersion: SCHEMA_VERSION, status: "accepted", serverNowMs: prior.atMs, studentId: prior.studentId!, assignmentId: prior.assignmentId! };
  }
  const reject = async (code: Refusal["code"], message: string) => {
    const result = refuse(code, message);
    await ctx.db.insert("studentAssignmentRequests", { actorUserId: caller.user._id, requestId: args.requestId, fingerprint, atMs: result.serverNowMs, refusal: { code, message } });
    return result;
  };
  const displayName = creating ? boundedText(args.displayName, MAX_STUDENT_NAME_LENGTH) : null;
  if (creating && !displayName) return await reject("invalid_details", "Enter the student's name.");
  const studentId = creating ? null : ctx.db.normalizeId("students", args.studentId);
  const student = studentId ? await ctx.db.get(studentId) : null;
  if (!creating && !student) return await reject("not_found", "That student record is no longer available.");
  const routeId = ctx.db.normalizeId("routes", args.routeId);
  const route = routeId ? await ctx.db.get(routeId) : null;
  if (!route?.currentVersionId || route.currentVersionId !== args.routeVersionId) return await reject("route_changed", "The approved route changed. Review the current route and stop before starting a new request.");
  const stopId = ctx.db.normalizeId("stops", args.stopId);
  const stop = stopId ? await ctx.db.get(stopId) : null;
  if (!stop || stop.routeVersionId !== route.currentVersionId) return await reject("stop_not_eligible", "Choose a stop on this approved route.");
  if (student) {
    const assignments = await ctx.db.query("assignments").withIndex("by_student", q => q.eq("studentId", student._id)).collect();
    if (assignments.some(a => a.status === "approved" && a.routeVersionId === route.currentVersionId)) return await reject("already_assigned", "This student already has an approved assignment on this route. Review their existing assignment.");
  }
  const atMs = Date.now();
  const savedStudentId = student?._id ?? await ctx.db.insert("students", { displayName: displayName! });
  const assignmentId = await ctx.db.insert("assignments", { studentId: savedStudentId, routeVersionId: route.currentVersionId, stopId: stop._id, status: "approved", approvedByUserId: caller.user._id, approvedAtMs: atMs });
  await ctx.db.insert("studentAssignmentRequests", { actorUserId: caller.user._id, requestId: args.requestId, fingerprint, atMs, studentId: savedStudentId, assignmentId });
  await audit(ctx, caller.user, creating ? "student.createAndAssign" : "student.assign", "students", savedStudentId, "allowed", { source: "staff_web" });
  return { schemaVersion: SCHEMA_VERSION, status: "accepted", serverNowMs: atMs, studentId: savedStudentId, assignmentId };
}

/** Creates a child record and its first assignment atomically, without creating any account. */
export const createAndAssign = mutation({
  args: { requestId: v.string(), displayName: v.string(), routeId: v.string(), routeVersionId: v.string(), stopId: v.string() },
  handler: saveAssignment,
});

/** Adds another direction/route to the same child, preserving all existing relationships. */
export const assign = mutation({
  args: { requestId: v.string(), studentId: v.string(), routeId: v.string(), routeVersionId: v.string(), stopId: v.string() },
  handler: saveAssignment,
});

/** Show only the current approved version's stops for the selected assignment. */
export const stopChangeOptions = query({
  args: { assignmentId: v.string() },
  handler: async (ctx, { assignmentId }): Promise<StudentStopChangeOptionsResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const id = ctx.db.normalizeId("assignments", assignmentId);
    const assignment = id ? await ctx.db.get(id) : null;
    if (!assignment || assignment.status !== "approved" || !(await isCurrentAssignmentVersion(ctx, assignment))) {
      return { schemaVersion: SCHEMA_VERSION, status: "not_found", serverNowMs: Date.now() };
    }
    return {
      schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(),
      routeVersionId: assignment.routeVersionId, currentStopId: assignment.stopId,
      stops: await eligibleStops(ctx, assignment.routeVersionId),
    };
  },
});

async function isCurrentAssignmentVersion(ctx: QueryCtx, assignment: Doc<"assignments">): Promise<boolean> {
  const version = await ctx.db.get(assignment.routeVersionId);
  const route = version?.routeId ? await ctx.db.get(version.routeId) : null;
  return route?.currentVersionId === assignment.routeVersionId;
}

/** Changes future accepted rosters without changing the assignment or any prior trip. */
export const changeStop = mutation({
  args: { requestId: v.string(), assignmentId: v.string(), routeVersionId: v.string(),
    expectedStopId: v.string(), stopId: v.string() },
  handler: async (ctx, args): Promise<StudentAssignmentResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    if (!isRequestId(args.requestId)) return refuse("invalid_details", "Start a new stop change and try again.");
    const fingerprint = JSON.stringify(["change-stop", args.assignmentId, args.routeVersionId, args.expectedStopId, args.stopId]);
    const receipt = { actorUserId: caller.user._id, requestId: args.requestId, fingerprint };
    const prior = await ctx.db.query("studentAssignmentRequests")
      .withIndex("by_actor_request", q => q.eq("actorUserId", caller.user._id).eq("requestId", args.requestId)).unique();
    if (prior) {
      if (prior.fingerprint !== fingerprint) return refuse("request_id_conflict", "This request was already used with different details.");
      if (prior.refusal) return { ...refuse(prior.refusal.code as Refusal["code"], prior.refusal.message), serverNowMs: prior.atMs };
      return { schemaVersion: SCHEMA_VERSION, status: "accepted", serverNowMs: prior.atMs,
        studentId: prior.studentId!, assignmentId: prior.assignmentId! };
    }
    const reject = async (code: Refusal["code"], message: string) => {
      const result = refuse(code, message);
      await ctx.db.insert("studentAssignmentRequests", { ...receipt, atMs: result.serverNowMs, refusal: { code, message } });
      return result;
    };
    const assignmentId = ctx.db.normalizeId("assignments", args.assignmentId);
    const assignment = assignmentId ? await ctx.db.get(assignmentId) : null;
    if (!assignment || assignment.status !== "approved") {
      return await reject("not_found", "That student assignment is no longer approved.");
    }
    if (assignment.routeVersionId !== args.routeVersionId || !(await isCurrentAssignmentVersion(ctx, assignment))) {
      return await reject("route_changed", "The approved route changed. Review the current route before choosing a stop.");
    }
    if (assignment.stopId !== args.expectedStopId) {
      return await reject("assignment_changed", "The student's stop changed. Review the current stop before choosing another.");
    }
    const stopId = ctx.db.normalizeId("stops", args.stopId);
    const stop = stopId ? await ctx.db.get(stopId) : null;
    if (!stop || stop.routeVersionId !== assignment.routeVersionId || stop._id === assignment.stopId) {
      return await reject("stop_not_eligible", "Choose a different stop on the approved route.");
    }
    const active = await ctx.db.query("runs")
      .withIndex("by_route_version_state", q => q.eq("routeVersionId", assignment.routeVersionId).eq("state", "active")).first();
    if (active) return await reject("route_trip_active", "A bus is running this route. Change the stop after the trip ends.");
    const previous = await ctx.db.get(assignment.stopId);
    if (!previous) return await reject("assignment_changed", "The previous stop could not be verified. Review the assignment again.");
    const atMs = Date.now();
    await ctx.db.patch(assignment._id, { stopId: stop._id });
    await ctx.db.insert("assignmentStopChanges", {
      assignmentId: assignment._id, routeVersionId: assignment.routeVersionId, fromStopId: assignment.stopId,
      fromStopLabel: previous.label, toStopId: stop._id, byUserId: caller.user._id, atMs,
    });
    await ctx.db.insert("studentAssignmentRequests", { ...receipt, atMs, studentId: assignment.studentId, assignmentId: assignment._id });
    await audit(ctx, caller.user, "assignment.changeStop", "assignments", assignment._id, "allowed", { source: "staff_web" });
    return { schemaVersion: SCHEMA_VERSION, status: "accepted", serverNowMs: atMs,
      studentId: assignment.studentId, assignmentId: assignment._id };
  },
});
