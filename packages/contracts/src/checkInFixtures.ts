import type {
  AssignmentCheckInResult,
  FamilyTripReceiptsResult,
  StaffAttendanceCorrection,
  StaffAttendanceCorrectionResult,
  RecentRunsResult,
  StaffTripPageResult,
  RunAttendanceResult,
  QrCodeRequest,
  QrCodeResponse,
  RecordCheckInResult,
  RemoveAssignmentAction,
  RecordAttendanceAction,
  RosterActionResult,
  RosterRequest,
  RosterResponse,
  RouteRosterResponse,
} from "./checkIns.js";

/**
 * Canonical fictional check-in and roster fixtures (docs/08 §9.2). Fake IDs,
 * grant and people; never paste these into a real deployment. `bun run
 * fixtures` writes them to `fixtures/*.json` for the device and Swift tests.
 */

const GRANT = "EXAMPLE_ONLY_NOT_A_REAL_GRANT_0000000";

export const checkInAccepted: RecordCheckInResult = {
  schemaVersion: 1,
  status: "accepted",
  serverNowMs: 1795608300000,
  requestId: "0b5b9a4e-1c2d-4e3f-8a9b-0c1d2e3f4a5b",
  runId: "demo_run_001",
  checkIn: {
    checkInId: "demo_check_in_001",
    status: "boarded",
    source: "student_qr_claim",
    recordedAtMs: 1795608300000,
    receivedAtMs: 1795608300000,
  },
};

export const checkInAlreadyRecorded: RecordCheckInResult = { ...checkInAccepted, status: "already_recorded", serverNowMs: 1795608360000 };

export const checkInRejected: RecordCheckInResult = {
  schemaVersion: 1,
  status: "rejected",
  serverNowMs: 1795608300000,
  code: "run_not_active",
  message: "This trip isn't running now.",
};

export const checkInExpired: RecordCheckInResult = {
  schemaVersion: 1,
  status: "token_problem",
  serverNowMs: 1795608300000,
  problem: "expired",
};

export const assignmentCheckInReady: AssignmentCheckInResult = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: 1795608400000,
  assignmentId: "demo_assignment_001",
  runId: "demo_run_001",
  checkIn: checkInAccepted.status === "accepted" ? checkInAccepted.checkIn : null,
};

export const familyTripReceipts = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795612000000,
  assignmentId: "demo_assignment_001", nextCursor: null,
  receipts: [{
    runId: "demo_run_001", routeLabel: "Route 17 Morning", studentDisplayName: "Sam Example",
    stopLabel: "Maple Court", state: "completed", rosterCapturedAtMs: 1795608001000,
    startedAtMs: 1795608000000, endedAtMs: 1795611600000,
    checkIn: { checkInId: "demo_correction_001", status: "not_boarded", source: "staff_correction",
      recordedAtMs: 1795611700000, receivedAtMs: 1795611701000, originalRecordedAtMs: 1795608300000 },
  }, {
    runId: "demo_run_older", routeLabel: "Route 17 Morning", studentDisplayName: "Sam Example",
    stopLabel: "Oak & Pine", state: "cancelled", rosterCapturedAtMs: 1795521601000,
    startedAtMs: 1795521600000, endedAtMs: 1795525200000, checkIn: null,
  }],
} satisfies FamilyTripReceiptsResult;

export const qrCodeRequest: QrCodeRequest = {
  schemaVersion: 1,
  driverOperatingGrant: GRANT,
  purpose: "trip_check_in",
  runId: "demo_run_001",
};

export const qrCodeResponse: QrCodeResponse = {
  schemaVersion: 1,
  purpose: "trip_check_in",
  token: "EXMP-LEN0-TREA-LT0K-EN00",
  linkPath: "/checkin",
  expiresAtMs: 1795608600000,
  serverNowMs: 1795608000000,
};

export const rosterRequest: RosterRequest = { schemaVersion: 1, driverOperatingGrant: GRANT, runId: "demo_run_001" };

export const rosterResponse: RosterResponse = {
  routeMap: {
    busLabel: "Bus 12 (demo)", routeLabel: "Route 17 Morning (demo)",
    path: [{ latitude: 34.1, longitude: -83.98 }, { latitude: 34.11, longitude: -83.98 }],
    nextStopId: null, progressCapturedAtMs: 1795608399000, eta: null,
  },
  schemaVersion: 1,
  runId: "demo_run_001",
  routeVersionId: "demo_route_version_003",
  students: [
    {
      assignmentId: "demo_assignment_002",
      studentDisplayName: "Blake Example",
      stopId: "demo_stop_001",
      stopLabel: "Oak & Pine",
      stopSequence: 0,
      seatLabel: null,
      driverNote: null,
      checkIn: null,
    },
    {
      assignmentId: "demo_assignment_001",
      studentDisplayName: "Sam Example",
      stopId: "demo_stop_002",
      stopLabel: "Maple Court",
      stopSequence: 1,
      seatLabel: "4A",
      driverNote: "Sits near the front",
      checkIn: {
        checkInId: "demo_check_in_001",
        status: "boarded",
        source: "student_qr_claim",
        recordedAtMs: 1795608300000,
        receivedAtMs: 1795608300000,
      },
    },
  ],
  // Every approved stop, with students or not (the last one has none).
  stops: [
    { stopId: "demo_stop_001", label: "Oak & Pine", sequence: 0, latitude: 34.0951, longitude: -83.9998 },
    { stopId: "demo_stop_002", label: "Maple Court", sequence: 1, latitude: 34.0978, longitude: -84.0012 },
    { stopId: "demo_stop_003", label: "Cedar Loop", sequence: 2, latitude: 34.1003, longitude: -84.0031 },
  ],
  serverNowMs: 1795608400000,
};

export const rosterActionRecordAttendance: RecordAttendanceAction = {
  schemaVersion: 1,
  requestId: "7d3c2b1a-0f9e-4d8c-b7a6-5e4d3c2b1a09",
  driverOperatingGrant: GRANT,
  capturedAtMs: 1795608500000,
  type: "recordAttendance",
  assignmentId: "demo_assignment_002",
  runId: "demo_run_001",
  status: "boarded",
};

export const rosterActionRemoveAssignment: RemoveAssignmentAction = {
  schemaVersion: 1,
  requestId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  driverOperatingGrant: GRANT,
  capturedAtMs: 1795608500000,
  type: "removeAssignment",
  assignmentId: "demo_assignment_002",
  reason: "Moved to another school",
};

export const rosterActionAccepted: RosterActionResult = {
  schemaVersion: 1,
  requestId: rosterActionRecordAttendance.requestId,
  status: "accepted",
  checkIn: {
    checkInId: "demo_check_in_002",
    status: "boarded",
    source: "staff_recorded",
    recordedAtMs: 1795608500000,
    receivedAtMs: 1795608900000,
  },
  serverNowMs: 1795608900000,
};

export const rosterActionRejected: RosterActionResult = {
  schemaVersion: 1,
  requestId: rosterActionRemoveAssignment.requestId,
  status: "rejected",
  code: "grant_not_authorized",
  message: "The driver was not authorized for this when it was recorded.",
  serverNowMs: 1795608900000,
};

/** Staff-only history: no Python or Swift consumer of these query envelopes. */
export const legacyRunAttendance = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: 1795608900000,
  runId: "demo_run_legacy",
  routeLabel: "Route 4 Afternoon",
  runState: "completed",
  startedAtMs: 1795521600000,
  expectedRosterAvailable: false,
  students: [{
    assignmentId: "demo_assignment_legacy",
    studentDisplayName: "Sam Example",
    stopLabel: "Maple Court",
    seatLabel: null,
    driverNote: null,
    current: {
      checkInId: "demo_correction_legacy", status: "not_boarded", source: "staff_correction",
      recordedAtMs: 1795521900000, receivedAtMs: 1795522200000,
    },
    history: [
      { checkInId: "demo_claim_legacy", status: "boarded", source: "student_qr_claim",
        recordedAtMs: 1795521700000, receivedAtMs: 1795521701000, recordedByName: "Sam Example", reason: null },
      { checkInId: "demo_correction_legacy", status: "not_boarded", source: "staff_correction",
        recordedAtMs: 1795521900000, receivedAtMs: 1795522200000, recordedByName: "Dana Driver", reason: "Mistaken scan" },
    ],
  }],
  history: [{ kind: "ended", atMs: 1795525200000, driverName: "Dana Driver", busLabel: "Bus 7" }],
} satisfies RunAttendanceResult;

export const mixedRecentRuns = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: 1795608900000,
  runs: [
    { runId: "demo_run_001", routeLabel: "Route 17 Morning", busLabel: "Bus 12", state: "completed",
      startedAtMs: 1795608000000, endedAtMs: 1795611600000,
      expectedRosterAvailable: true, assignedCount: 3, boardedCount: 1 },
    { runId: "demo_run_legacy", routeLabel: "Route 4 Afternoon", busLabel: "Bus 7", state: "completed",
      startedAtMs: 1795521600000, endedAtMs: 1795525200000,
      expectedRosterAvailable: false, assignedCount: 0, boardedCount: 0 },
  ],
} satisfies RecentRunsResult;

export const staffTripHistoryPage = {
  ...mixedRecentRuns,
  runs: [
    { ...mixedRecentRuns.runs[0]!, routeVersionId: "demo_route_version_001", deviceId: "demo_device_001",
      direction: "to_school", busLabelAtAcceptance: "Bus 12", serviceDate: "2026-11-25", startCapturedAtMs: 1795607999000, receivedAtMs: 1795608000200,
      studentAttendance: { roster: { studentDisplayName: "Sam Example", stopLabel: "Oak & Pine" },
        checkIn: { checkInId: "demo_check_in_001", status: "boarded", source: "student_qr_claim", recordedAtMs: 1795608300000, receivedAtMs: 1795608300000 } } },
    { ...mixedRecentRuns.runs[1]!, receivedAtMs: 1795521600300 },
  ],
  nextCursor: null,
} satisfies StaffTripPageResult;

export const recordedRunAttendance = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: 1795608900000,
  runId: "demo_run_current",
  routeLabel: "Route 17 Morning",
  runState: "active",
  startedAtMs: 1795608000000,
  startCapturedAtMs: 1795597200000,
  expectedRosterAvailable: true,
  students: [],
  history: [{ kind: "started", atMs: 1795597200000, driverName: "Dana Driver", busLabel: "Bus 12" }],
} satisfies RunAttendanceResult;

export const legacyReplacementRunAttendance = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: 1795608900000,
  runId: "demo_run_replaced",
  routeLabel: "Route 17 Morning",
  runState: "cancelled",
  startedAtMs: 1795608000000,
  students: [],
  history: [{ kind: "cancelled", atMs: 1795608900000, byName: "Riley Staff",
    reason: "Bus could not continue", replacementBusLabel: null, replacementSelected: true }],
} satisfies RunAttendanceResult;

export const staffTripRouteChoices = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795608900000,
  versions: [
    { routeVersionId: "demo_route_version_001", label: "Route 17 Morning", direction: "to_school", versionNumber: 2, terminalStopLabel: "Fictional School" },
    { routeVersionId: "demo_route_version_legacy", label: "Route 4 Afternoon" },
  ],
  nextCursor: null,
} satisfies import("./checkIns.js").StaffTripRouteChoicesResult;

export const staffTripBusChoices = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795608900000,
  names: [{ label: "Bus 12" }],
  nextCursor: null,
} satisfies import("./checkIns.js").StaffTripBusChoicesResult;

export const staffCorrectionCommand = {
  requestId: "fictional-office-command-0001", runId: "demo_run_001", assignmentId: "demo_assignment_001",
  correctsCheckInId: "demo_check_in_001", status: "not_boarded", reason: "Selected the wrong student.",
} satisfies StaffAttendanceCorrection;
export const staffCorrectionAccepted = {
  schemaVersion: 1, status: "accepted", serverNowMs: 1795608900000, requestId: staffCorrectionCommand.requestId,
  checkIn: { checkInId: "demo_office_correction_001", status: "not_boarded", source: "staff_correction", recordedAtMs: 1795608900000, receivedAtMs: 1795608900000 },
} satisfies StaffAttendanceCorrectionResult;

export const routeRosterResponse: RouteRosterResponse = {
  schemaVersion: 1, routeVersionId: rosterResponse.routeVersionId, routeLabel: "Fictional morning",
  direction: "to_school", authorizedUntilMs: rosterResponse.serverNowMs + 3600000,
  serverNowMs: rosterResponse.serverNowMs,
  students: rosterResponse.students.map(({ checkIn: _checkIn, ...student }) => student),
  stops: rosterResponse.stops ?? [],
};

/** A quick correction compares against the exact record the driver just saw. */
export const guardedDriverCorrection = {
  schemaVersion: 1, type: "correctAttendance", requestId: "fictional-quick-correction-0001",
  driverOperatingGrant: "fictional_driver_grant_not_a_credential", capturedAtMs: 1795608900000,
  runId: "demo_run_001", assignmentId: "demo_assignment_001", status: "not_boarded",
  correctsCheckInId: "demo_check_in_001", expectedCurrentCheckInId: "demo_check_in_001",
  reason: "Recorded the wrong attendance",
} satisfies import("./checkIns.js").CorrectAttendanceAction;

export const checkInFixtureFiles = {
  "checkIns.receiptsForAssignment.ready": familyTripReceipts,
  "routeRoster.response": routeRosterResponse,
  "rosterAction.guardedCorrection.request": guardedDriverCorrection,
  "checkIns.tripPage.ready": staffTripHistoryPage,
  "checkIns.tripRouteChoices.ready": staffTripRouteChoices,
  "checkIns.tripBusChoices.ready": staffTripBusChoices,
  "checkIns.staffCorrect.request": staffCorrectionCommand,
  "checkIns.staffCorrect.accepted": staffCorrectionAccepted,
  "checkIns.runAttendance.legacy": legacyRunAttendance,
  "checkIns.runAttendance.recorded": recordedRunAttendance,
  "checkIns.runAttendance.replacement": legacyReplacementRunAttendance,
  "checkIns.recentRuns.mixed": mixedRecentRuns,
  "checkIns.record.accepted": checkInAccepted,
  "checkIns.record.alreadyRecorded": checkInAlreadyRecorded,
  "checkIns.record.rejected": checkInRejected,
  "checkIns.record.expired": checkInExpired,
  "checkIns.forAssignment.ready": assignmentCheckInReady,
  "qrCode.request": qrCodeRequest,
  "qrCode.response": qrCodeResponse,
  "roster.request": rosterRequest,
  "roster.response": rosterResponse,
  "rosterAction.recordAttendance.request": rosterActionRecordAttendance,
  "rosterAction.removeAssignment.request": rosterActionRemoveAssignment,
  "rosterAction.accepted": rosterActionAccepted,
  "rosterAction.rejected": rosterActionRejected,
} as const;
