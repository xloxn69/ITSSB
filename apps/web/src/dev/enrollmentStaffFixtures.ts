/**
 * Development-only enrollment, attendance and audit data for the staff
 * pages: fictional people and places held in memory, with the server's
 * rules mirrored loosely so each page state can be seen. The real rules live
 * in apps/backend/convex/{enrollment,guardianLinks,checkIns,routes}.ts.
 */
import { localDate } from "@itssb/contracts";
import type {
  AuditEntry,
  CheckInRecord,
  EnrollmentRequestForReview,
  GuardianLinkRequestForReview,
  InvitationSummary,
  RecentRun,
  RunAttendanceStudent,
  RunHistoryEvent,
  StudentSummary,
} from "@itssb/contracts";

const MIN = 60_000;
const env = (body: object) => ({ schemaVersion: 1, serverNowMs: Date.now(), ...body });
const refuse = (code: string, message: string) => env({ status: "refused", code, message });

const STOPS = [
  { stopId: "demo_stop_001", label: "Oak & Pine", sequence: 0, instructions: "North corner" },
  { stopId: "demo_stop_002", label: "Maple Court", sequence: 1, instructions: null },
  { stopId: "demo_stop_003", label: "Cedar Park", sequence: 2, instructions: null },
];

function record(partial: Partial<CheckInRecord> & Pick<CheckInRecord, "checkInId">): CheckInRecord {
  const at = Date.now() - 12 * MIN;
  return { status: "boarded", source: "student_qr_claim", recordedAtMs: at, receivedAtMs: at, ...partial };
}

export function enrollmentFixtureState(empty: boolean) {
  const now = Date.now();
  if (empty) {
    return {
      requests: [] as EnrollmentRequestForReview[],
      links: [] as GuardianLinkRequestForReview[],
      invitations: [] as InvitationSummary[],
      students: [] as StudentSummary[],
      runs: [] as RecentRun[],
      correctionReceipts: new Map<string, { fingerprint: string; result: unknown }>(),
      attendance: new Map<string, RunAttendanceStudent[]>(),
      audit: [] as AuditEntry[],
      histories: new Map<string, RunHistoryEvent[]>(),
    };
  }
  const requests: EnrollmentRequestForReview[] = [
    {
      relationship: "guardian",
      applicantName: "Jordan Guardian",
      applicantAccount: { displayName: "Jordan Guardian", verifiedEmail: "jordan@example.invalid" },
      enrollmentRequestId: "demo_enrollment_request_001",
      routeId: "demo_route_017",
      routeLabel: "Route 17 Morning",
      direction: "to_school",
      studentName: "Alex Fictional",
      address: "12 Fictional Lane, Exampletown",
      note: "Starts next Monday.",
      requestedStopId: "demo_stop_002",
      requestedStopLabel: "Maple Court",
      eligibleStops: STOPS,
      status: "pending",
      submittedAtMs: now - 35 * MIN,
      decidedAtMs: null,
      reviewerName: null,
      decisionReason: null,
      assignmentId: null,
    },
    {
      enrollmentRequestId: "demo_enrollment_request_002",
      routeId: "demo_route_017",
      routeLabel: "Route 17 Morning",
      direction: "to_school",
      studentName: "Jamie Sample",
      address: "48 Imaginary Road, Exampletown",
      note: null,
      requestedStopId: null,
      requestedStopLabel: null,
      eligibleStops: STOPS,
      status: "pending",
      submittedAtMs: now - 3 * 60 * MIN,
      decidedAtMs: null,
      reviewerName: null,
      decisionReason: null,
      assignmentId: null,
    },
    {
      enrollmentRequestId: "demo_enrollment_request_003",
      routeId: "demo_route_004",
      routeLabel: "Route 4 Afternoon",
      direction: "from_school",
      studentName: "Robin Placeholder",
      address: "3 Nowhere Court, Exampletown",
      note: null,
      requestedStopId: null,
      requestedStopLabel: null,
      eligibleStops: [],
      status: "rejected",
      submittedAtMs: now - 2 * 24 * 60 * MIN,
      decidedAtMs: now - 24 * 60 * MIN,
      reviewerName: "Riley Staff",
      decisionReason: "Outside the service area; walking distance to school.",
      assignmentId: null,
    },
  ];
  const links: GuardianLinkRequestForReview[] = [
    {
      linkRequestId: "demo_link_request_001",
      guardianName: "Jordan Guardian",
      applicantAccount: { displayName: "Jordan Guardian", verifiedEmail: "jordan.guardian@example.invalid" },
      studentId: "demo_student_001",
      studentDisplayName: "Sam Example",
      status: "pending",
      submittedAtMs: now - 20 * MIN,
      decidedAtMs: null,
      reviewerName: null,
      decisionReason: null,
    },
  ];
  const invitations: InvitationSummary[] = [
    {
      invitationId: "demo_invitation_001",
      purpose: "route_enrollment",
      routeLabel: "Route 17 Morning",
      studentDisplayName: null,
      issuedAtMs: now - 2 * 24 * 60 * MIN,
      issuedByName: "Riley Staff",
      expiresAtMs: now + 5 * 24 * 60 * MIN,
      revoked: false,
      usedAtMs: null,
    },
    {
      invitationId: "demo_invitation_002",
      purpose: "guardian_link",
      routeLabel: null,
      studentDisplayName: "Sam Example",
      issuedAtMs: now - 24 * 60 * MIN,
      issuedByName: "Riley Staff",
      expiresAtMs: now + 6 * 24 * 60 * MIN,
      revoked: false,
      usedAtMs: now - 20 * MIN,
    },
    {
      invitationId: "demo_invitation_003",
      purpose: "route_enrollment",
      routeLabel: "Route 4 Afternoon",
      studentDisplayName: null,
      issuedAtMs: now - 40 * 24 * 60 * MIN,
      issuedByName: "Riley Staff",
      expiresAtMs: now - 10 * 24 * 60 * MIN,
      revoked: false,
      usedAtMs: null,
    },
  ];
  const students: StudentSummary[] = [
    {
      studentId: "demo_student_001",
      displayName: "Sam Example",
      hasOwnAccount: true,
      assignments: [
        { assignmentId: "demo_assignment_001", routeLabel: "Route 17 Morning", direction: "to_school", stopLabel: "Oak & Pine", status: "approved" },
      ],
      guardians: [{ guardianLinkId: "demo_link_001", guardianName: "Pat Parent", status: "approved" }],
    },
    {
      studentId: "demo_student_002",
      displayName: "Drew NoPhone",
      hasOwnAccount: false,
      assignments: [
        { assignmentId: "demo_assignment_002", routeLabel: "Route 17 Morning", direction: "to_school", stopLabel: "Maple Court", status: "approved" },
        { assignmentId: "demo_assignment_003", routeLabel: "Route 4 Afternoon", direction: "from_school", stopLabel: "Willow Lane", status: "revoked" },
      ],
      guardians: [],
    },
  ];
  const runs: RecentRun[] = [
    {
      runId: "demo_run_001",
      routeVersionId: "demo_route_version_003",
      deviceId: "demo_device_001",
      busLabelAtAcceptance: "Bus 12",
      direction: "to_school",
      routeLabel: "Route 17 Morning",
      busLabel: "Bus 12",
      state: "active",
      serviceDate: localDate(now - 22 * MIN, "America/New_York"),
      startedAtMs: now - 22 * MIN,
      startCapturedAtMs: now - 27 * MIN,
      receivedAtMs: now - 22 * MIN,
      endedAtMs: null,
      expectedRosterAvailable: true,
      assignedCount: 3,
      boardedCount: 1,
    },
    {
      runId: "demo_run_003",
      routeLabel: "Route 9 Morning",
      busLabel: "Bus 30",
      state: "active",
      startedAtMs: now - 40 * MIN,
      endedAtMs: null,
      expectedRosterAvailable: true,
      assignedCount: 1,
      boardedCount: 0,
    },
    {
      runId: "demo_run_002",
      routeLabel: "Route 9 Morning",
      busLabel: "Bus 21",
      state: "cancelled",
      startedAtMs: now - 75 * MIN,
      endedAtMs: now - 55 * MIN,
      expectedRosterAvailable: true,
      assignedCount: 1,
      boardedCount: 0,
    },
    {
      runId: "demo_run_000",
      routeVersionId: "demo_route_version_unrecorded",
      deviceId: "demo_device_002",
      routeLabel: "Route 4 Afternoon",
      busLabel: "Bus 7",
      state: "completed",
      startedAtMs: now - 20 * 60 * MIN,
      endedAtMs: now - 19 * 60 * MIN,
      expectedRosterAvailable: false,
      assignedCount: 0,
      boardedCount: 0,
    },
  ];
  const original = record({ checkInId: "demo_check_in_010", recordedAtMs: now - 15 * MIN, receivedAtMs: now - 15 * MIN });
  const correction = record({
    checkInId: "demo_check_in_011",
    status: "not_boarded",
    source: "staff_correction",
    recordedAtMs: now - 9 * MIN,
    receivedAtMs: now - 4 * MIN,
  });
  const attendance = new Map<string, RunAttendanceStudent[]>([
    [
      "demo_run_001",
      [
        {
          assignmentId: "demo_assignment_001",
          studentDisplayName: "Sam Example",
          stopLabel: "Oak & Pine",
          seatLabel: "4A",
          driverNote: "Sits near the front.",
          current: record({ checkInId: "demo_check_in_001" }),
          history: [{ ...record({ checkInId: "demo_check_in_001" }), recordedByName: "Sam Example", reason: null }],
        },
        {
          assignmentId: "demo_assignment_004",
          studentDisplayName: "Casey Sample",
          stopLabel: "Cedar Park",
          seatLabel: null,
          driverNote: null,
          current: correction,
          history: [
            { ...original, recordedByName: "Casey Sample", reason: null },
            { ...correction, recordedByName: "Dana Driver", reason: "Scanned at the stop but stayed home." },
          ],
        },
        {
          assignmentId: "demo_assignment_002",
          studentDisplayName: "Drew NoPhone",
          stopLabel: "Maple Court",
          seatLabel: null,
          driverNote: null,
          current: null,
          history: [],
        },
      ],
    ],
  ]);
  // Legacy membership is unknown: show events only, including their correction history.
  const legacyOriginal = { ...original, recordedAtMs: now - 20 * 60 * MIN + 5 * MIN, receivedAtMs: now - 20 * 60 * MIN + 5 * MIN };
  const legacyCorrection = { ...correction, recordedAtMs: now - 20 * 60 * MIN + 10 * MIN, receivedAtMs: now - 20 * 60 * MIN + 15 * MIN };
  attendance.set("demo_run_000", [{
    assignmentId: "demo_assignment_legacy", studentDisplayName: "Sam Example", stopLabel: "Maple Court",
    seatLabel: null, driverNote: null, current: legacyCorrection,
    history: [
      { ...legacyOriginal, recordedByName: "Sam Example", reason: null },
      { ...legacyCorrection, recordedByName: "Dana Driver", reason: "Mistaken scan" },
    ],
  }]);
  const audit: AuditEntry[] = [
    {
      auditId: "demo_audit_003",
      atMs: now - 4 * MIN,
      actorName: "Dana Driver",
      action: "checkIn.correct",
      resourceType: "checkIns",
      resourceId: "demo_check_in_011",
      result: "allowed",
      reason: "Scanned at the stop but stayed home.",
      source: "driver_device",
      capturedAtMs: now - 9 * MIN,
    },
    {
      auditId: "demo_audit_002",
      atMs: now - 20 * MIN,
      actorName: "Applicant (not yet approved)",
      action: "guardianLink.request",
      resourceType: "guardianLinkRequests",
      resourceId: "demo_link_request_001",
      result: "allowed",
      reason: null,
      source: "family_app",
      capturedAtMs: null,
    },
    {
      auditId: "demo_audit_001",
      atMs: now - 60 * MIN,
      actorName: "Morgan Driver",
      action: "enrollment.approve",
      resourceType: "enrollmentRequests",
      resourceId: "demo_enrollment_request_009",
      result: "denied",
      reason: null,
      source: null,
      capturedAtMs: null,
    },
  ];
  const histories = new Map<string, RunHistoryEvent[]>([
    ["demo_run_001", [{ kind: "started", atMs: now - 27 * MIN, driverName: "Dana Driver", busLabel: "Bus 12" }]],
    [
      "demo_run_002",
      [
        { kind: "started", atMs: now - 75 * MIN, driverName: "Dana Driver", busLabel: "Bus 21" },
        {
          kind: "assignment_removed",
          atMs: now - 70 * MIN,
          receivedAtMs: now - 50 * MIN,
          studentDisplayName: "Jordan Sample",
          byName: "Dana Driver",
          reason: "Family moved to another school.",
          source: "driver_device",
        },
        { kind: "cancelled", atMs: now - 55 * MIN, byName: "Riley Staff", reason: "Flat tire at Cedar Park.",
          replacementBusLabel: null, replacementSelected: true },
        { kind: "replaced_by", atMs: now - 40 * MIN, run: { runId: "demo_run_003", busLabel: "Bus 30", state: "active" } },
      ],
    ],
    [
      "demo_run_003",
      [
        { kind: "started", atMs: now - 40 * MIN, driverName: "Morgan Driver", busLabel: "Bus 30" },
        { kind: "replaces", atMs: now - 40 * MIN, run: { runId: "demo_run_002", busLabel: "Bus 21", state: "cancelled" } },
      ],
    ],
  ]);
  return { requests, links, invitations, students, runs, attendance, audit, histories, correctionReceipts: new Map<string, { fingerprint: string; result: unknown }>() };
}

type State = ReturnType<typeof enrollmentFixtureState>;

export function enrollmentAnswer(state: State, name: string, args: Record<string, string>): unknown {
  switch (name) {
    case "enrollment:pageRequests":
    case "guardianLinks:pageRequests": {
      const rows = name === "enrollment:pageRequests" ? state.requests : state.links;
      const matches = rows.filter(row => row.status === (args.status || "pending")
        && (!args.routeId || ("routeId" in row && row.routeId === args.routeId))
        && (!args.fromDate || row.submittedAtMs >= Date.parse(args.fromDate + "T00:00:00Z"))
        && (!args.throughDate || row.submittedAtMs < Date.parse(args.throughDate + "T00:00:00Z") + 86_400_000))
        .sort((a, b) => b.submittedAtMs - a.submittedAtMs);
      const offset = Number(args.cursor || 0);
      return env({ status: "ready", requests: matches.slice(offset, offset + 10), nextCursor: offset + 10 < matches.length ? String(offset + 10) : null });
    }
    case "enrollment:listRequests":
      return env({
        status: "ready",
        requests: [...state.requests.filter((r) => r.status === "pending"), ...state.requests.filter((r) => r.status !== "pending")],
      });
    case "guardianLinks:listRequests":
      return env({ status: "ready", requests: state.links });
    case "enrollment:listInvitations":
      return env({ status: "ready", invitations: state.invitations });
    case "students:list":
      return env({ status: "ready", students: state.students });
    case "checkIns:tripBusChoices": {
      const names = [...new Set(state.runs.flatMap(run => run.busLabelAtAcceptance ? [run.busLabelAtAcceptance] : []))]
        .filter(label => !args.text || label.toLowerCase().includes(args.text.toLowerCase()))
        .sort().map(label => ({ label }));
      const offset = Number(args.cursor ?? 0);
      return env({ status: "ready", names: names.slice(offset, offset + 10),
        nextCursor: offset + 10 < names.length ? String(offset + 10) : null });
    }
    case "checkIns:tripPage": {
      const dated = args.order === "service" || args.fromServiceDate || args.throughServiceDate;
      const matches = state.runs.filter(run => (!args.state || run.state === args.state)
        && (!args.routeVersionId || run.routeVersionId === args.routeVersionId)
        && (!args.deviceId || run.deviceId === args.deviceId)
        && (!args.busLabelAtAcceptance || run.busLabelAtAcceptance === args.busLabelAtAcceptance)
        && (!dated || (run.serviceDate && run.serviceDate >= (args.fromServiceDate ?? "0001-01-01")
          && run.serviceDate <= (args.throughServiceDate ?? "9999-12-31"))));
      if (args.order === "service") matches.sort((a, b) => b.serviceDate!.localeCompare(a.serviceDate!));
      const offset = Number(args.cursor ?? 0);
      const student = args.studentId ? state.students.find(person => person.studentId === args.studentId) : null;
      const page = matches.slice(offset, offset + 10);
      const runs = args.studentId ? page.flatMap(run => {
        const rider = state.attendance.get(run.runId)?.find(row =>
          student?.assignments.some(assignment => assignment.assignmentId === row.assignmentId));
        if (!rider || (!run.expectedRosterAvailable && !rider.current)) return [];
        if (args.recordContext === "no_record" && (!run.expectedRosterAvailable || rider.current)) return [];
        if (args.recordContext === "recorded_boarded" && rider.current?.status !== "boarded") return [];
        if (args.recordContext === "recorded_not_boarded" && rider.current?.status !== "not_boarded") return [];
        return [{ ...run, studentAttendance: {
          roster: run.expectedRosterAvailable ? { studentDisplayName: rider.studentDisplayName, stopLabel: rider.stopLabel } : null,
          checkIn: rider.current,
        } }];
      }) : page;
      return env({ status: "ready", runs, nextCursor: offset + 10 < matches.length ? String(offset + 10) : null });
    }
    case "checkIns:recentRuns":
      return env({ status: "ready", runs: state.runs });
    case "checkIns:runAttendance": {
      const run = state.runs.find((r) => r.runId === args.runId);
      if (!run) return env({ status: "not_found" });
      return env({
        status: "ready",
        runId: run.runId,
        routeLabel: run.routeLabel,
        runState: run.state,
        startedAtMs: run.startedAtMs,
        ...(run.startCapturedAtMs !== undefined ? { startCapturedAtMs: run.startCapturedAtMs } : {}),
        expectedRosterAvailable: run.expectedRosterAvailable,
        students: state.attendance.get(run.runId) ?? [],
        history: state.histories.get(run.runId) ?? [],
        reports:
          run.runId === "demo_run_001"
            ? [
                {
                  reportId: "demo_run_report_001",
                  runId: run.runId,
                  category: "traffic",
                  expectedDelayMinutes: 10,
                  capturedAtMs: Date.now() - 6 * 60_000,
                  receivedAtMs: Date.now() - 6 * 60_000 + 900,
                  driverName: "Dana Driver",
                },
              ]
            : [],
      });
    }
    case "audit:page": {
      const entries = state.audit.filter(e => (!args.resourceType || e.resourceType === args.resourceType)
        && (!args.resourceId || e.resourceId === args.resourceId)
        && (!args.fromDate || e.atMs >= Date.parse(args.fromDate))
        && (!args.throughDate || e.atMs < Date.parse(args.throughDate) + 86_400_000)).toSorted((a, b) => b.atMs - a.atMs);
      const offset = Number(args.cursor ?? 0);
      return env({ status: "ready", entries: entries.slice(offset, offset + 25), nextCursor: offset + 25 < entries.length ? String(offset + 25) : null });
    }
    case "audit:list":
      return env({ status: "ready", entries: state.audit });
    default:
      return env({ status: "not_found" });
  }
}

export function enrollmentMutate(state: State, name: string, args: Record<string, string>): unknown {
  switch (name) {
    case "enrollment:approve": {
      const r = state.requests.find((x) => x.enrollmentRequestId === args.enrollmentRequestId);
      if (!r) return refuse("not_found", "That request doesn't exist.");
      if (r.status !== "pending") return refuse("already_decided", "This request has already been decided.");
      if (!args.relationship || (r.relationship && args.relationship !== r.relationship)) return refuse("account_conflict", "Verify the applicant's relationship before approving.");
      if (!r.eligibleStops.some((s) => s.stopId === args.stopId)) return refuse("stop_not_eligible", "Choose one of the route's current approved stops.");
      Object.assign(r, { approvedRelationship: args.relationship, status: "approved", decidedAtMs: Date.now(), reviewerName: "Riley Staff", assignmentId: "demo_assignment_new" });
      return env({ status: "approved", assignmentId: "demo_assignment_new", guardianLinkId: null });
    }
    case "enrollment:reject": {
      const r = state.requests.find((x) => x.enrollmentRequestId === args.enrollmentRequestId);
      if (!r) return refuse("not_found", "That request doesn't exist.");
      if (!args.reason?.trim()) return refuse("reason_required", "Give the family a reason.");
      Object.assign(r, { status: "rejected", decidedAtMs: Date.now(), reviewerName: "Riley Staff", decisionReason: args.reason.trim() });
      return env({ status: "rejected" });
    }
    case "guardianLinks:approve":
    case "guardianLinks:reject": {
      const r = state.links.find((x) => x.linkRequestId === args.linkRequestId);
      if (!r) return refuse("not_found", "That request doesn't exist.");
      const approved = name === "guardianLinks:approve";
      if (approved && args.identityVerified !== "true") return refuse("verification_required", "Confirm you checked this sign-in, the child's school record and the relationship against school records.");
      Object.assign(r, { status: approved ? "approved" : "rejected", decidedAtMs: Date.now(), reviewerName: "Riley Staff", decisionReason: args.reason ?? null });
      return env(approved ? { status: "approved", assignmentId: null, guardianLinkId: "demo_link_new" } : { status: "rejected" });
    }
    case "guardianLinks:revoke": {
      for (const s of state.students) for (const g of s.guardians) if (g.guardianLinkId === args.guardianLinkId) g.status = "revoked";
      return env({ status: "revoked" });
    }
    case "enrollment:revokeInvitation": {
      const i = state.invitations.find((x) => x.invitationId === args.invitationId);
      if (i) i.revoked = true;
      return env({ status: "revoked" });
    }
    case "routes:removeAssignment": {
      if (!args.reason?.trim()) return refuse("reason_required", "Give a reason for removing this student.");
      for (const s of state.students) for (const a of s.assignments) if (a.assignmentId === args.assignmentId) a.status = "revoked";
      return env({ status: "accepted", checkIn: null });
    }
    case "checkIns:staffCorrect": {
      const historical = args.historicalAmendment === "true";
      const fingerprint = JSON.stringify([args.runId, args.assignmentId, args.correctsCheckInId, args.status, args.reason, historical]);
      const prior = state.correctionReceipts.get(args.requestId ?? "");
      if (prior) return prior.fingerprint === fingerprint ? prior.result : refuse("request_id_conflict", "This request was already used for different details.");
      const trip = state.runs.find((r) => r.runId === args.runId);
      const row = state.attendance.get(args.runId ?? "")?.find((s) => s.assignmentId === args.assignmentId);
      const remember = (result: unknown) => {
        state.correctionReceipts.set(args.requestId ?? "", { fingerprint, result });
        return result;
      };
      if (!trip || !row) return remember(refuse("not_found", "That student isn't on this trip."));
      if (trip.state !== (historical ? "completed" : "active")) return remember(refuse("run_not_active", historical
        ? "Historical amendments are only available after a trip is completed."
        : "This trip isn't running. Office corrections are only available during active trips."));
      if (!args.reason?.trim()) return remember(refuse("reason_required", "Give a reason for the correction."));
      if (!row.current || row.current.checkInId !== args.correctsCheckInId) return remember(refuse("correction_target_invalid", "Attendance changed. Review the latest record before starting a new correction."));
      const rec = record({ checkInId: `demo_office_correction_${state.correctionReceipts.size}`, status: args.status === "not_boarded" ? "not_boarded" : "boarded", source: "staff_correction", recordedAtMs: Date.now(), receivedAtMs: Date.now() });
      if (historical) rec.originalRecordedAtMs = row.history[0]?.recordedAtMs ?? row.current.recordedAtMs;
      row.current = rec;
      row.history.push({ ...rec, recordedByName: "Riley Staff", reason: args.reason.trim() });
      trip.boardedCount = state.attendance.get(trip.runId)?.filter((s) => s.current?.status === "boarded").length ?? 0;
      return remember(env({ status: "accepted", requestId: args.requestId, checkIn: rec }));
    }
    case "checkIns:staffRecord": {
      const row = state.attendance.get(args.runId ?? "")?.find((s) => s.assignmentId === args.assignmentId);
      if (!row) return refuse("not_found", "That student isn't on this trip.");
      if (row.current) return env({ status: "already_recorded", checkIn: row.current });
      const rec = record({ checkInId: "demo_check_in_new", status: args.status === "not_boarded" ? "not_boarded" : "boarded", source: "staff_recorded", recordedAtMs: Date.now(), receivedAtMs: Date.now() });
      row.current = rec;
      row.history.push({ ...rec, recordedByName: "Riley Staff", reason: null });
      return env({ status: "accepted", checkIn: rec });
    }
    default:
      return refuse("not_found", "Unknown action.");
  }
}

export function enrollmentAct(state: State, name: string, args: Record<string, string | number>): unknown {
  const expiresAtMs = Date.now() + Number(args.ttlMs);
  const token = "DEMX7K2M9QXR4TVW8ZPN"; // Fictional; not a real code.
  if (name === "enrollment:createRouteInvitation") {
    const homeward = args.routeId === "demo_route_004";
    const routeLabel = homeward ? "Route 4 Afternoon" : "Route 17 Morning";
    state.invitations.unshift({
      invitationId: `demo_invitation_${state.invitations.length + 10}`,
      purpose: "route_enrollment",
      routeLabel,
      studentDisplayName: null,
      issuedAtMs: Date.now(),
      issuedByName: "Riley Staff",
      expiresAtMs,
      revoked: false,
      usedAtMs: null,
    });
    return env({ status: "created", invitationId: "demo_invitation_new", token, expiresAtMs,
      routeLabel, routeDirection: homeward ? "from_school" : "to_school" });
  }
  return env({ status: "created", invitationId: "demo_invitation_new", token, expiresAtMs });
}
