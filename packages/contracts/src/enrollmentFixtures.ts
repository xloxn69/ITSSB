import type {
  EnrollmentRequestResult,
  GuardianLinkRequestResult,
  MyEnrollmentRequestsResult,
  MyGuardianLinkRequestsResult,
  PreviewInvitationResult,
  StudentDirectoryResult,
  EnrollmentRequestsPageResult,
  GuardianLinkRequestsPageResult,
} from "./enrollment.js";

/**
 * Canonical fictional enrollment fixtures (docs/08 §9). Fake IDs, people
 * and places; never paste these into a real deployment. `bun run fixtures`
 * writes them to `fixtures/*.json` for the Swift decoding tests.
 */

export const previewInvitationReady: PreviewInvitationResult = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: 1795608000000,
  applicantAccount: { displayName: "Jordan Guardian", verifiedEmail: "jordan@example.invalid" },
  routeLabel: "Route 17 Morning",
  direction: "to_school",
  expiresAtMs: 1795694400000,
  stops: [
    { stopId: "demo_stop_001", label: "Oak & Pine", sequence: 0, instructions: "North corner" },
    { stopId: "demo_stop_002", label: "Maple Court", sequence: 1, instructions: null },
  ],
};

export const previewInvitationExpired: PreviewInvitationResult = {
  schemaVersion: 1,
  status: "token_problem",
  serverNowMs: 1795608000000,
  problem: "expired",
};

export const enrollmentRequestSubmitted: EnrollmentRequestResult = {
  schemaVersion: 1,
  status: "submitted",
  serverNowMs: 1795608000000,
  enrollmentRequestId: "demo_enrollment_request_001",
  requestStatus: "pending",
};

export const enrollmentRequestRefused: EnrollmentRequestResult = {
  schemaVersion: 1,
  status: "refused",
  serverNowMs: 1795608000000,
  code: "stop_not_eligible",
  message: "That stop isn't one of this route's approved stops.",
};

export const myEnrollmentRequestsReady: MyEnrollmentRequestsResult = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: 1795608000000,
  requests: [
    {
      relationship: "guardian",
      enrollmentRequestId: "demo_enrollment_request_001",
      routeLabel: "Route 17 Morning",
      direction: "to_school",
      requestedDirection: "to_school",
      studentName: "Alex Fictional",
      requestedStopLabel: "Oak & Pine",
      status: "pending",
      submittedAtMs: 1795607000000,
      decidedAtMs: null,
      decisionReason: null,
    },
    {
      enrollmentRequestId: "demo_enrollment_request_002",
      routeLabel: "Route 4 Afternoon",
      direction: "from_school",
      requestedDirection: "from_school",
      studentName: "Alex Fictional",
      requestedStopLabel: null,
      status: "rejected",
      submittedAtMs: 1795600000000,
      decidedAtMs: 1795604000000,
      decisionReason: "Outside the service area",
    },
  ],
};

export const guardianLinkRequestSubmitted: GuardianLinkRequestResult = {
  schemaVersion: 1,
  status: "submitted",
  serverNowMs: 1795608000000,
  linkRequestId: "demo_link_request_001",
  requestStatus: "pending",
};

export const myGuardianLinkRequestsReady: MyGuardianLinkRequestsResult = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: 1795608000000,
  requests: [
    {
      linkRequestId: "demo_link_request_001",
      status: "pending",
      submittedAtMs: 1795607000000,
      decidedAtMs: null,
      decisionReason: null,
      studentDisplayName: null,
    },
    {
      linkRequestId: "demo_link_request_002",
      status: "approved",
      submittedAtMs: 1795500000000,
      decidedAtMs: 1795510000000,
      decisionReason: null,
      studentDisplayName: "Sam Example",
    },
  ],
};

export const enrollmentRequestsPageReady: EnrollmentRequestsPageResult = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795608000000, nextCursor: null,
  requests: [{ enrollmentRequestId: "demo_enrollment_request_001", routeId: "demo_route_001", routeLabel: "Route 17 Morning", direction: "to_school", studentName: "Alex Fictional", address: "12 Fictional Lane", note: null, requestedStopId: null, requestedStopLabel: null, eligibleStops: [], status: "pending", submittedAtMs: 1795607000000, decidedAtMs: null, reviewerName: null, decisionReason: null, assignmentId: null }],
};
export const guardianLinkRequestsPageReady: GuardianLinkRequestsPageResult = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795608000000, nextCursor: null,
  requests: [{ linkRequestId: "demo_link_request_001", studentId: "demo_student_001", studentDisplayName: "Alex Fictional", guardianName: "Jordan Guardian", status: "pending", submittedAtMs: 1795607000000, decidedAtMs: null, reviewerName: null, decisionReason: null }],
};

export const enrollmentFixtureFiles = {
  "enrollment.pageRequests.ready": enrollmentRequestsPageReady,
  "guardianLinks.pageRequests.ready": guardianLinkRequestsPageReady,
  "enrollment.preview.ready": previewInvitationReady,
  "enrollment.preview.expired": previewInvitationExpired,
  "enrollment.request.submitted": enrollmentRequestSubmitted,
  "enrollment.request.refused": enrollmentRequestRefused,
  "enrollment.myRequests.ready": myEnrollmentRequestsReady,
  "guardianLinks.request.submitted": guardianLinkRequestSubmitted,
  "guardianLinks.myRequests.ready": myGuardianLinkRequestsReady,
} as const;

/** Staff-only school records; never decoded by installed family or device clients. */
export const studentAssignmentAccepted = {
  schemaVersion: 1, status: "accepted", serverNowMs: 1795609085000,
  studentId: "demo_student_no_account", assignmentId: "demo_school_assignment",
} as const satisfies import("./enrollment.js").StudentAssignmentResult;
export const studentAssignmentOptionsReady = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795609085000,
  routeVersionId: "demo_route_version_003",
  stops: [{ stopId: "demo_stop_001", label: "Maple Court", sequence: 0, instructions: null }],
} as const satisfies import("./enrollment.js").StudentAssignmentOptionsResult;

export const schoolStudentReady = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795609085000,
  student: { studentId: "demo_student_no_account", displayName: "Alex Example", hasOwnAccount: false, assignments: [], guardians: [] },
} as const satisfies import("./enrollment.js").GetStudentResult;

/** Staff-only directory page; older family and device DTOs do not consume this endpoint. */
export const studentDirectoryReady: StudentDirectoryResult = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795608000000,
  students: [{ studentId: "demo_student_directory_001", displayName: "Sam Example", hasOwnAccount: false,
    assignments: [], guardians: [] }],
  nextCursor: null,
};

/** Staff-only audit page. Device and family responses remain unchanged. */
export const auditHistoryReady = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795608000000,
  entries: [{ auditId: "demo_audit_001", atMs: 1795607900000, actorName: "Example Staff", action: "student.assign",
    resourceType: "students", resourceId: "demo_student_001", result: "allowed", reason: null, source: "staff_web", capturedAtMs: null }],
  nextCursor: null,
} satisfies import("./enrollment.js").AuditPageResult;
