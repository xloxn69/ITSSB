import {
  type AssignmentCheckInResult,
  type FamilyTripReceipt,
  type FamilyTripReceiptsResult,
  MAX_BUS_LABEL_LENGTH,
  MAX_DRIVER_NOTE_LENGTH,
  MAX_INVENTORY_SEARCH_LENGTH,
  MAX_INVENTORY_SEARCH_TERMS,
  inventorySearchRunnable,
  isCalendarDate,
  STAFF_CORRECTION_REFUSALS,
  type StaffAttendanceCorrectionResult,
  type StaffCorrectionRefusal,
  type CheckInRejection,
  type RecentRun,
  type RecentRunsResult,
  type StaffTripPageResult,
  type StaffTripRecordContext,
  type StaffTripStudentAttendance,
  type StaffTripBusChoicesResult,
  type StaffTripRouteChoicesResult,
  type RecordCheckInResult,
  type RunAttendanceResult,
  type RunAttendanceStudent,
  SCHEMA_VERSION,
  type StaffActionResult,
} from "@itssb/contracts";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, type QueryCtx, query } from "./_generated/server";
import { appendCorrection, currentCheckIn, currentOf, expectedRoster, historyFor, receiptFor, recordOnce, storeReceipt, toRecord } from "./lib/attendance";
import { getTrackableAssignment, getUser, missingUserReason } from "./lib/authz";
import { boundedText, isRequestId, tokenProblem } from "./lib/family";
import { assignmentVersionIds } from "./lib/routeVersions";
import { audit, denied, staffCaller } from "./lib/staff";
import { runHistory } from "./lib/runHistory";
import { resolveToken } from "./lib/tokens";
import { reportsForRun, staffReports } from "./runReports";

/**
 * Trip check-in (docs/09 §6–§8). A student scans the challenge shown on the
 * bus; the server derives who they are from the session, never from an
 * argument. One displayed challenge serves every eligible student; each
 * student gets one logical record per run.
 */

const now = () => Date.now();

function rejected(code: CheckInRejection, message: string): RecordCheckInResult {
  return { schemaVersion: SCHEMA_VERSION, status: "rejected", serverNowMs: now(), code, message };
}

/** The caller's own approved assignment on this run's route version, if any. */
async function ownAssignmentOn(ctx: QueryCtx, user: Doc<"users">, run: Doc<"runs">) {
  const students = await ctx.db
    .query("students")
    .withIndex("by_user", (q) => q.eq("userId", user._id))
    .collect();
  for (const student of students) {
    const assignments = await ctx.db
      .query("assignments")
      .withIndex("by_student", (q) => q.eq("studentId", student._id))
      .collect();
    const match = assignments.find((a) => a.status === "approved" && a.routeVersionId === run.routeVersionId);
    if (match) return match;
  }
  return null;
}

export const record = mutation({
  args: { requestId: v.string(), token: v.string(), runId: v.string() },
  handler: async (ctx, { requestId, token, runId }): Promise<RecordCheckInResult> => {
    const user = await getUser(ctx);
    if (!user) return denied(await missingUserReason(ctx));
    if (!isRequestId(requestId)) return rejected("invalid_request", "Scan the code again.");

    // A retry after a lost response returns the original outcome, even if
    // the challenge has expired since; it never makes a second record.
    const scope = `user:${user._id}`;
    const receipt = await receiptFor(ctx, scope, requestId);
    if (receipt) {
      if (receipt.fingerprint !== runId) return rejected("request_id_conflict", "Scan the code again.");
      const row = receipt.checkInId ? await ctx.db.get(receipt.checkInId) : null;
      if (row && (receipt.status === "accepted" || receipt.status === "already_recorded")) {
        return { schemaVersion: SCHEMA_VERSION, status: receipt.status, serverNowMs: now(), requestId, runId, checkIn: toRecord(row) };
      }
    }

    const resolved = await resolveToken(ctx, token, "trip_check_in", now());
    if (!resolved.ok) return tokenProblem(resolved.problem);
    const id = ctx.db.normalizeId("runs", runId);
    if (!id || resolved.token.runId !== id) {
      return rejected("wrong_run", "This code is for a different trip. Scan the code on your bus.");
    }
    const run = await ctx.db.get(id);
    if (!run || run.state !== "active") return rejected("run_not_active", "This trip isn't running now.");
    const assignment = await ownAssignmentOn(ctx, user, run);
    if (!assignment) {
      return rejected("not_assigned", "Your account isn't assigned to this route. Ask the driver to record you.");
    }

    const outcome = await recordOnce(ctx, {
      run,
      assignment,
      status: "boarded",
      source: "student_qr_claim",
      recordedByUserId: user._id,
      recordedAtMs: now(),
      challengeId: resolved.token._id,
    });
    await storeReceipt(ctx, { scope, requestId, fingerprint: runId, status: outcome.status, checkInId: outcome.row._id });
    if (outcome.status === "accepted") {
      await audit(ctx, user, "checkIn.studentClaim", "checkIns", outcome.row._id, "allowed", { source: "family_app" });
    }
    return { schemaVersion: SCHEMA_VERSION, status: outcome.status, serverNowMs: now(), requestId, runId, checkIn: toRecord(outcome.row) };
  },
});

/** The current check-in for a trackable assignment's active run (student or guardian). */
export const forAssignment = query({
  args: { assignmentId: v.string(), readKey: v.optional(v.string()) },
  handler: async (ctx, { assignmentId }): Promise<AssignmentCheckInResult> => {
    const user = await getUser(ctx);
    if (!user) return denied(await missingUserReason(ctx));
    const access = await getTrackableAssignment(ctx, user, assignmentId);
    if (!access) return denied("not_permitted");
    const run = await ctx.db
      .query("runs")
      .withIndex("by_route_version_state", (q) =>
        q.eq("routeVersionId", access.assignment.routeVersionId as string).eq("state", "active"),
      )
      .first();
    const row = run ? await currentCheckIn(ctx, run._id, access.student._id) : null;
    return {
      schemaVersion: SCHEMA_VERSION,
      status: "ready",
      serverNowMs: now(),
      assignmentId: access.assignment._id,
      runId: run?._id ?? null,
      checkIn: row ? toRecord(row) : null,
    };
  },
});

/** Family history is authority plus frozen membership, never today's roster rebuilt in the past. */
export const receiptsForAssignment = query({
  args: { assignmentId: v.string(), cursor: v.optional(v.string()), readKey: v.optional(v.string()) },
  handler: async (ctx, { assignmentId, cursor }): Promise<FamilyTripReceiptsResult> => {
    const user = await getUser(ctx);
    if (!user) return denied(await missingUserReason(ctx));
    const access = await getTrackableAssignment(ctx, user, assignmentId);
    if (!access) return denied("not_permitted");
    const page = await ctx.db.query("runRoster")
      .withIndex("by_assignment_student", q => q.eq("assignmentId", access.assignment._id)
        .eq("studentId", access.student._id))
      .order("desc").paginate({ cursor: cursor ?? null, numItems: 10 });
    const receipts: FamilyTripReceipt[] = [];
    // A route revision moves an assignment in place; trips on the versions it
    // was moved from stay in its history, each under its own route label.
    const versions = await assignmentVersionIds(ctx, access.assignment);
    for (const membership of page.page) {
      const run = await ctx.db.get(membership.runId);
      if (!run || run.rosterCapturedAtMs === undefined || !versions.has(run.routeVersionId)) continue;
      const runVersionId = ctx.db.normalizeId("routeVersions", run.routeVersionId);
      const version = runVersionId ? await ctx.db.get(runVersionId) : null;
      // These point reads remain bounded even when a run has many corrections.
      const correction = await ctx.db.query("checkIns")
        .withIndex("by_run_assignment_phase_source", q => q.eq("runId", run._id)
          .eq("assignmentId", access.assignment._id).eq("phase", "boarding").eq("source", "staff_correction"))
        .order("desc").first();
      const original = correction ?? await ctx.db.query("checkIns")
        .withIndex("by_run_assignment_phase", q => q.eq("runId", run._id)
          .eq("assignmentId", access.assignment._id).eq("phase", "boarding"))
        .first();
      receipts.push({ runId: run._id, routeLabel: version?.label ?? "Route",
        studentDisplayName: membership.studentDisplayName, stopLabel: membership.stopLabel,
        state: run.state, rosterCapturedAtMs: run.rosterCapturedAtMs,
        startedAtMs: run.startCapturedAtMs ?? run.startedAtMs ?? null,
        endedAtMs: run.endCapturedAtMs ?? run.endedAtMs ?? null,
        checkIn: original ? toRecord(original) : null });
    }
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(),
      assignmentId: access.assignment._id, receipts, nextCursor: page.isDone ? null : page.continueCursor };
  },
});

// MARK: Staff

function staffRefused(
  code: "not_found" | "run_not_active" | "reason_required" | "already_removed" | "correction_target_invalid",
  message: string,
): StaffActionResult {
  return { schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: now(), code, message };
}

/** Staff-recorded attendance for an active run: the no-phone fallback from the office. */
export const staffRecord = mutation({
  args: {
    runId: v.string(),
    assignmentId: v.string(),
    status: v.union(v.literal("boarded"), v.literal("not_boarded")),
  },
  handler: async (ctx, args): Promise<StaffActionResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "checkIn.staffRecord", "runs", args.runId, "denied");
      return denied(caller.reason);
    }
    const runId = ctx.db.normalizeId("runs", args.runId);
    const run = runId ? await ctx.db.get(runId) : null;
    const assignmentId = ctx.db.normalizeId("assignments", args.assignmentId);
    const assignment = assignmentId ? await ctx.db.get(assignmentId) : null;
    if (!run || !assignment || assignment.routeVersionId !== run.routeVersionId || assignment.status !== "approved") {
      return staffRefused("not_found", "That student isn't on this trip.");
    }
    if (run.state !== "active") return staffRefused("run_not_active", "This trip isn't running.");
    const outcome = await recordOnce(ctx, {
      run,
      assignment,
      status: args.status,
      source: "staff_recorded",
      recordedByUserId: caller.user._id,
      recordedAtMs: now(),
    });
    if (outcome.status === "accepted") {
      await audit(ctx, caller.user, "checkIn.staffRecord", "checkIns", outcome.row._id, "allowed", { source: "staff_web" });
    }
    return { schemaVersion: SCHEMA_VERSION, status: outcome.status, serverNowMs: now(), checkIn: toRecord(outcome.row) };
  },
});

/** Office corrections and completed-trip amendments append against the exact current row. */
export const staffCorrect = mutation({
  args: {
    requestId: v.string(), runId: v.string(), assignmentId: v.string(),
    correctsCheckInId: v.string(), reason: v.string(),
    historicalAmendment: v.optional(v.literal(true)),
    status: v.union(v.literal("boarded"), v.literal("not_boarded")),
  },
  handler: async (ctx, args): Promise<StaffAttendanceCorrectionResult> => {
    const refused = (code: StaffCorrectionRefusal, message: string): StaffAttendanceCorrectionResult =>
      ({ schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: now(), code, message });
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "checkIn.correct", "runs", args.runId, "denied");
      return denied(caller.reason);
    }
    if (!isRequestId(args.requestId)) return refused("invalid_request", "Start a new correction and try again.");
    const scope = `staff-correction:${caller.user._id}`;
    const fingerprint = JSON.stringify([args.runId, args.assignmentId, args.correctsCheckInId, args.status, args.reason,
      ...(args.historicalAmendment ? [true] : []),
    ]);
    const prior = await receiptFor(ctx, scope, args.requestId);
    if (prior && prior.fingerprint !== fingerprint) {
      return refused("request_id_conflict", "This request was already used for different details. Review attendance before starting a new correction.");
    }
    const refuseAndRemember = async (code: StaffCorrectionRefusal, message: string) => {
      await storeReceipt(ctx, { scope, requestId: args.requestId, fingerprint, status: "rejected", code, message });
      return refused(code, message);
    };
    const runId = ctx.db.normalizeId("runs", args.runId);
    const run = runId ? await ctx.db.get(runId) : null;
    const assignmentId = ctx.db.normalizeId("assignments", args.assignmentId);
    const assignment = assignmentId ? await ctx.db.get(assignmentId) : null;
    // A live correction requires current approval. For completed trips, current
    // staff authority and the exact stored record establish historical scope.
    const onTripRoute = run && assignment && (args.historicalAmendment
      ? (await assignmentVersionIds(ctx, assignment)).has(run.routeVersionId)
      : assignment.routeVersionId === run.routeVersionId && assignment.status === "approved");
    if (!run || !assignment || !onTripRoute) {
      const message = args.historicalAmendment ? "That record isn't on this trip." : "That student isn't currently approved for this trip's route.";
      return prior ? refused("not_found", message) : await refuseAndRemember("not_found", message);
    }
    if (prior) {
      if (prior.status === "accepted" && prior.checkInId) {
        const row = await ctx.db.get(prior.checkInId);
        if (row && row.runId === run._id && row.studentId === assignment.studentId &&
          (!args.historicalAmendment || row.assignmentId === assignment._id)) {
          return { schemaVersion: SCHEMA_VERSION, status: "accepted", serverNowMs: now(), requestId: args.requestId, checkIn: toRecord(row) };
        }
      }
      if (prior.status === "rejected" && STAFF_CORRECTION_REFUSALS.includes(prior.code as StaffCorrectionRefusal)) {
        return refused(prior.code as StaffCorrectionRefusal, prior.message ?? "Review attendance before trying again.");
      }
      return refused("request_id_conflict", "This request cannot be replayed. Review attendance before starting a new correction.");
    }
    const requiredState = args.historicalAmendment ? "completed" : "active";
    if (run.state !== requiredState) {
      return await refuseAndRemember("run_not_active", args.historicalAmendment
        ? "Historical amendments are only available after a trip is completed."
        : "This trip isn't running. Office corrections are only available during active trips.");
    }
    const reason = boundedText(args.reason, MAX_DRIVER_NOTE_LENGTH);
    if (!reason) return await refuseAndRemember("reason_required", `Give a reason between 1 and ${MAX_DRIVER_NOTE_LENGTH} characters.`);
    const history = await historyFor(ctx, run._id, assignment.studentId);
    const current = currentOf(history);
    const invalidTarget = () => refuseAndRemember("correction_target_invalid",
      "Attendance changed or the target doesn't match this student. Review the latest record before starting a new correction.");
    if (!current || current._id !== args.correctsCheckInId ||
      (args.historicalAmendment && current.assignmentId !== assignment._id)) return await invalidTarget();
    const original = args.historicalAmendment
      ? history.find((row) => row.assignmentId === assignment._id) ?? current
      : null;
    const row = await appendCorrection(ctx, {
      run, assignment, corrects: current, status: args.status, reason,
      ...(original ? { originalRecordedAtMs: original.recordedAtMs } : {}),
      recordedByUserId: caller.user._id, recordedAtMs: now(),
    });
    await storeReceipt(ctx, { scope, requestId: args.requestId, fingerprint, status: "accepted", checkInId: row._id });
    await audit(ctx, caller.user, args.historicalAmendment ? "checkIn.amend" : "checkIn.correct",
      "checkIns", row._id, "allowed", { source: "staff_web", reason });
    return { schemaVersion: SCHEMA_VERSION, status: "accepted", serverNowMs: now(), requestId: args.requestId, checkIn: toRecord(row) };
  },
});

export const runAttendance = query({
  args: { runId: v.string() },
  handler: async (ctx, { runId }): Promise<RunAttendanceResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const id = ctx.db.normalizeId("runs", runId);
    const run = id ? await ctx.db.get(id) : null;
    if (!run) return { schemaVersion: SCHEMA_VERSION, status: "not_found", serverNowMs: now() };
    const versionId = ctx.db.normalizeId("routeVersions", run.routeVersionId);
    const version = versionId ? await ctx.db.get(versionId) : null;
    const students: RunAttendanceStudent[] = [];
    const manifest = await expectedRoster(ctx, run);
    const members = new Map<Id<"students">, Pick<Doc<"runRoster">, "assignmentId" | "studentDisplayName" | "stopLabel" | "seatLabel" | "driverNote">>(
      (manifest ?? []).map((entry) => [entry.studentId, entry]),
    );
    // An authorized record for a later enrollment remains an event, but never
    // changes the frozen expected count. Its labels are current fallback labels.
    const recorded = await ctx.db.query("checkIns").withIndex("by_run", (q) => q.eq("runId", run._id)).collect();
    for (const row of recorded) {
      if (members.has(row.studentId)) continue;
      const assignment = await ctx.db.get(row.assignmentId);
      const student = await ctx.db.get(row.studentId);
      const stop = assignment ? await ctx.db.get(assignment.stopId) : null;
      members.set(row.studentId, {
        assignmentId: row.assignmentId,
        studentDisplayName: student?.displayName ?? "Student",
        stopLabel: stop?.label ?? "Stop",
        seatLabel: assignment?.seatLabel,
        driverNote: assignment?.driverNote,
      });
    }
    // Active rows target today's approval for recording, while labels and the
    // expected roster stay frozen. The mutation rechecks approval at write time.
    const recordingAssignments = new Map<Id<"students">, Id<"assignments">>();
    if (run.state === "active" && versionId) {
      const assignments = await ctx.db.query("assignments")
        .withIndex("by_route_version", (q) => q.eq("routeVersionId", versionId)).collect();
      for (const assignment of assignments) {
        if (assignment.status === "approved") recordingAssignments.set(assignment.studentId, assignment._id);
      }
    }
    for (const [studentId, member] of members) {
      const history = await historyFor(ctx, run._id, studentId);
      const current = currentOf(history);
      const names = new Map<Id<"users">, string | null>();
      const rows = [];
      for (const row of history) {
        if (!names.has(row.recordedByUserId)) {
          names.set(row.recordedByUserId, (await ctx.db.get(row.recordedByUserId))?.displayName ?? null);
        }
        rows.push({ ...toRecord(row), recordedByName: names.get(row.recordedByUserId) ?? null, reason: row.reason ?? null });
      }
      students.push({
        assignmentId: recordingAssignments.get(studentId) ?? member.assignmentId,
        ...(run.state === "completed" && current && current.assignmentId !== member.assignmentId
          ? { amendmentAssignmentId: current.assignmentId }
          : {}),
        studentDisplayName: member.studentDisplayName,
        stopLabel: member.stopLabel,
        seatLabel: member.seatLabel ?? null,
        driverNote: member.driverNote ?? null,
        current: current ? toRecord(current) : null,
        history: rows,
      });
    }
    students.sort((x, y) => x.studentDisplayName.localeCompare(y.studentDisplayName));
    return {
      schemaVersion: SCHEMA_VERSION,
      status: "ready",
      serverNowMs: now(),
      runId: run._id,
      routeLabel: version?.label ?? "Route",
      runState: run.state,
      startedAtMs: run.startedAtMs ?? null,
      ...(run.startCapturedAtMs !== undefined ? { startCapturedAtMs: run.startCapturedAtMs } : {}),
      students,
      expectedRosterAvailable: manifest !== null,
      reports: await staffReports(ctx, await reportsForRun(ctx, run._id)),
      ...(await runHistory(ctx, run)),
    };
  },
});

/** Recent runs with roster and boarded counts, newest first. */
export const recentRuns = query({
  args: {},
  handler: async (ctx): Promise<RecentRunsResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const runs: RecentRun[] = [];
    for (const run of await ctx.db.query("runs").order("desc").take(30)) {
      runs.push(await summarizeRun(ctx, run));
    }
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(), runs };
  },
});

/** Staff-only bounded history; legacy latest-30 remains compatible. */
export const tripPage = query({
  args: { cursor: v.optional(v.string()), state: v.optional(v.union(
    v.literal("scheduled"), v.literal("active"), v.literal("completed"), v.literal("cancelled"),
  )), fromServiceDate: v.optional(v.string()), throughServiceDate: v.optional(v.string()),
  order: v.optional(v.union(v.literal("service"), v.literal("receipt"))),
  routeVersionId: v.optional(v.string()), deviceId: v.optional(v.id("devices")),
  busLabelAtAcceptance: v.optional(v.string()), studentId: v.optional(v.id("students")),
  recordContext: v.optional(v.union(v.literal("recorded_boarded"), v.literal("recorded_not_boarded"), v.literal("no_record"))) },
  handler: async (ctx, args): Promise<StaffTripPageResult> => {
    const { cursor, state, fromServiceDate, throughServiceDate, order, routeVersionId, deviceId,
      busLabelAtAcceptance, studentId, recordContext } = args;
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    if (busLabelAtAcceptance !== undefined && (!busLabelAtAcceptance || busLabelAtAcceptance.length > MAX_BUS_LABEL_LENGTH)) {
      throw new Error("Invalid recorded bus name");
    }
    if ((fromServiceDate !== undefined && !isCalendarDate(fromServiceDate))
      || (throughServiceDate !== undefined && !isCalendarDate(throughServiceDate))
      || (fromServiceDate && throughServiceDate && fromServiceDate > throughServiceDate)) {
      throw new Error("Invalid school service date range");
    }
    if (recordContext !== undefined && studentId === undefined) throw new Error("Choose a student for the attendance filter");
    const first = fromServiceDate ?? "0001-01-01";
    const last = throughServiceDate ?? "9999-12-31";
    const dated = fromServiceDate !== undefined || throughServiceDate !== undefined;
    const runs = ctx.db.query("runs");
    const service = order === "service";
    function trips() {
      if (routeVersionId === undefined && deviceId === undefined && busLabelAtAcceptance === undefined) {
        // Keep pre-filter cursors valid by preserving the original operations.
        const receipt = state ? runs.withIndex("by_state", q => q.eq("state", state)) : runs;
        return service
          ? runs.withIndex("by_service_date", q => q.gte("serviceDate", first).lte("serviceDate", last))
            .filter(q => state ? q.eq(q.field("state"), state) : true)
          : dated ? receipt.filter(q => q.and(q.gte(q.field("serviceDate"), first), q.lte(q.field("serviceDate"), last)))
            : receipt;
      }

      // Bus name takes precedence because it can be reused across devices.
      function indexed() {
        if (busLabelAtAcceptance !== undefined) {
          return service
            ? runs.withIndex("by_accepted_bus_service_date", q => q.eq("tripIdentity.busLabel", busLabelAtAcceptance)
              .gte("serviceDate", first).lte("serviceDate", last))
            : runs.withIndex("by_accepted_bus_receipt", q => q.eq("tripIdentity.busLabel", busLabelAtAcceptance));
        }
        if (routeVersionId !== undefined) {
          return service
            ? runs.withIndex("by_route_version_service_date", q => q.eq("routeVersionId", routeVersionId)
              .gte("serviceDate", first).lte("serviceDate", last))
            : runs.withIndex("by_route_version_receipt", q => q.eq("routeVersionId", routeVersionId));
        }
        if (deviceId !== undefined) {
          return service
            ? runs.withIndex("by_device_service_date", q => q.eq("deviceId", deviceId)
              .gte("serviceDate", first).lte("serviceDate", last))
            : runs.withIndex("by_device_receipt", q => q.eq("deviceId", deviceId));
        }
        throw new Error("Trip context is missing");
      }
      return indexed().filter(q => q.and(
        routeVersionId !== undefined && busLabelAtAcceptance !== undefined
          ? q.eq(q.field("routeVersionId"), routeVersionId) : true,
        state ? q.eq(q.field("state"), state) : true,
        deviceId !== undefined ? q.eq(q.field("deviceId"), deviceId) : true,
        !service && dated ? q.and(q.gte(q.field("serviceDate"), first), q.lte(q.field("serviceDate"), last)) : true,
      ));
    }
    const result = await trips().order("desc").paginate({ cursor: cursor ?? null, numItems: 10, maximumRowsRead: 256 });
    // Apply exact-student constraints only to this bounded trip page. A sparse
    // match can leave an empty page with a valid continuation in the same order.
    const rows = await Promise.all(result.page.map(async run => {
      const studentAttendance = studentId
        ? await tripStudentAttendance(ctx, run._id, studentId, recordContext)
        : null;
      if (studentId && !studentAttendance) return null;
      return {
        ...await summarizeRun(ctx, run, true),
        ...(studentAttendance ? { studentAttendance } : {}),
        ...(run.tripIdentity ? { busLabelAtAcceptance: run.tripIdentity.busLabel } : {}),
        ...(run.serviceDate ? { serviceDate: run.serviceDate } : {}),
        ...(run.startCapturedAtMs !== undefined ? { startCapturedAtMs: run.startCapturedAtMs } : {}),
        receivedAtMs: run._creationTime,
      };
    }));
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(),
      runs: rows.filter(row => row !== null), nextCursor: result.isDone ? null : result.continueCursor };
  },
});

async function tripStudentAttendance(
  ctx: QueryCtx, runId: Id<"runs">, studentId: Id<"students">, recordContext?: StaffTripRecordContext,
): Promise<StaffTripStudentAttendance | null> {
  const [member, correction] = await Promise.all([
    ctx.db.query("runRoster").withIndex("by_run_student", q => q.eq("runId", runId).eq("studentId", studentId)).first(),
    ctx.db.query("checkIns").withIndex("by_run_student_phase_source", q =>
      q.eq("runId", runId).eq("studentId", studentId).eq("phase", "boarding").eq("source", "staff_correction"))
      .order("desc").first(),
  ]);
  const record = correction ?? await ctx.db.query("checkIns").withIndex("by_run_student_phase", q =>
    q.eq("runId", runId).eq("studentId", studentId).eq("phase", "boarding")).first();
  if (!member && !record) return null;
  if (recordContext === "recorded_boarded" && record?.status !== "boarded") return null;
  if (recordContext === "recorded_not_boarded" && record?.status !== "not_boarded") return null;
  if (recordContext === "no_record" && (!member || record)) return null;
  return {
    roster: member ? { studentDisplayName: member.studentDisplayName, stopLabel: member.stopLabel } : null,
    checkIn: record ? toRecord(record) : null,
  };
}

/** Search approved route versions, including the versions used by earlier trips. */
export const tripRouteChoices = query({
  args: { cursor: v.optional(v.string()), text: v.optional(v.string()) },
  handler: async (ctx, { cursor, text }): Promise<StaffTripRouteChoicesResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const term = text?.trim() ?? "";
    if (!inventorySearchRunnable(term)) {
      return { schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: now(), code: "invalid_search",
        message: `Use at most ${MAX_INVENTORY_SEARCH_TERMS} words and ${MAX_INVENTORY_SEARCH_LENGTH} characters, with letters or numbers.` };
    }
    const versions = ctx.db.query("routeVersions");
    const listing = term ? versions.withSearchIndex("search_label", q => q.search("label", term)) : versions.order("desc");
    const result = await listing.paginate({ cursor: cursor ?? null, numItems: 10, maximumRowsRead: 256, maximumBytesRead: 4_000_000 });
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(),
      versions: await Promise.all(result.page.map(async version => {
        const [route, terminal] = await Promise.all([
          version.routeId ? ctx.db.get(version.routeId) : null,
          ctx.db.query("stops").withIndex("by_route_version_sequence",
            q => q.eq("routeVersionId", version._id).gte("sequence", 0)).order("desc").first(),
        ]);
        return { routeVersionId: version._id, label: version.label,
          ...(terminal ? { terminalStopLabel: terminal.label } : {}),
          ...(version.versionNumber === undefined ? {} : { versionNumber: version.versionNumber }),
          ...(route ? { direction: route.direction } : {}) };
      })),
      nextCursor: result.isDone ? null : result.continueCursor };
  },
});

/** Historical names come from accepted runs rather than mutable device inventory. */
export const tripBusChoices = query({
  args: { cursor: v.optional(v.string()), text: v.optional(v.string()) },
  handler: async (ctx, { cursor, text }): Promise<StaffTripBusChoicesResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const term = text?.trim() ?? "";
    if (!inventorySearchRunnable(term)) {
      return { schemaVersion: SCHEMA_VERSION, status: "refused", serverNowMs: now(), code: "invalid_search",
        message: `Use at most ${MAX_INVENTORY_SEARCH_TERMS} words and ${MAX_INVENTORY_SEARCH_LENGTH} characters, with letters or numbers.` };
    }
    const names = ctx.db.query("tripBusNames");
    const listing = term ? names.withSearchIndex("search_label", q => q.search("label", term)) : names.withIndex("by_label");
    const result = await listing.paginate({ cursor: cursor ?? null, numItems: 10, maximumRowsRead: 256 });
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: now(),
      names: result.page.map(({ label }) => ({ label })), nextCursor: result.isDone ? null : result.continueCursor };
  },
});

async function summarizeRun(ctx: QueryCtx, run: Doc<"runs">, includeContext = false): Promise<RecentRun> {
  const versionId = ctx.db.normalizeId("routeVersions", run.routeVersionId);
  const version = versionId ? await ctx.db.get(versionId) : null;
  const route = version?.routeId ? await ctx.db.get(version.routeId) : null;
  const device = await ctx.db.get(run.deviceId);
  const manifest = await expectedRoster(ctx, run);
  let boarded = 0;
  const rows = await ctx.db.query("checkIns").withIndex("by_run", (q) => q.eq("runId", run._id)).collect();
  const byStudent = new Map<string, Doc<"checkIns">[]>();
  for (const row of rows) byStudent.set(row.studentId, [...(byStudent.get(row.studentId) ?? []), row]);
  for (const history of byStudent.values()) if (currentOf(history)?.status === "boarded") boarded++;
  return {
    runId: run._id,
    ...(includeContext ? { routeVersionId: run.routeVersionId, deviceId: run.deviceId,
      ...(route ? { direction: route.direction } : {}) } : {}),
    routeLabel: (includeContext ? version?.label : route?.label) ?? version?.label ?? "Route",
    busLabel: device?.busLabel ?? null,
    state: run.state,
    startedAtMs: run.startedAtMs ?? null,
    endedAtMs: run.endedAtMs ?? null,
    assignedCount: manifest?.length ?? 0,
    expectedRosterAvailable: manifest !== null,
    boardedCount: boarded,
  };
}
