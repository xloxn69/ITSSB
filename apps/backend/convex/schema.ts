import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * V1 schema for the first milestone: one authorized device reports one run,
 * and authorized people read its live state. See docs/07 and docs/08.
 *
 * Times are UTC epoch milliseconds with an `Ms` suffix.
 */

export const runState = v.union(
  v.literal("scheduled"),
  v.literal("active"),
  v.literal("completed"),
  v.literal("cancelled"),
);

export const role = v.union(v.literal("staff"), v.literal("driver"), v.literal("family"));

export const routeDirection = v.union(v.literal("to_school"), v.literal("from_school"));

/** One stop in a recorded draft, in travel order. */
export const draftStop = v.object({
  label: v.string(),
  latitude: v.number(),
  longitude: v.number(),
  instructions: v.optional(v.string()),
});

export default defineSchema({
  /** People. Linked to the identity provider by `tokenIdentifier`. */
  users: defineTable({
    tokenIdentifier: v.string(),
    role,
    displayName: v.string(),
    /** Missing on legacy accounts means active. Only staffAccess:set changes this. */
    staffAccessActive: v.optional(v.boolean()),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_role", ["role"])
    // Staff driver directory: name order, and name search within one role.
    .index("by_role_display_name", ["role", "displayName"])
    .searchIndex("search_display_name", { searchField: "displayName", filterFields: ["role"] }),

  /** Immutable access commands and their original answers, scoped to the actor. */
  staffAccessRequests: defineTable({
    actorUserId: v.id("users"),
    requestId: v.string(),
    userId: v.string(),
    access: v.union(v.literal("active"), v.literal("inactive")),
    reason: v.string(),
    confirmationName: v.string(),
    atMs: v.number(),
    refusal: v.optional(v.object({ code: v.string(), message: v.string() })),
  }).index("by_actor_request", ["actorUserId", "requestId"]),

  /**
   * An enrolled Pi. The bearer credential is never stored, only its SHA-256
   * hash, so a database read cannot be replayed as a device.
   */
  devices: defineTable({
    label: v.string(),
    credentialHash: v.string(),
    revoked: v.boolean(),
    /** Family-facing name of the bus this Pi is installed in ("Bus 12"). */
    busLabel: v.optional(v.string()),
  })
    .index("by_credential_hash", ["credentialHash"])
    // Staff device inventory: device-name order, and search by either name.
    .index("by_label", ["label"])
    .searchIndex("search_label", { searchField: "label" })
    .searchIndex("search_bus_label", { searchField: "busLabel" }),

  /**
   * One execution of an approved route version. Started and ended only by
   * `POST /device/v1/trip-events` with a driver operating grant. The start and
   * end request fields are the idempotency receipts: a retry with the same
   * `requestId` and content returns the stored result.
   */
  runs: defineTable({
    deviceId: v.id("devices"),
    routeVersionId: v.string(),
    state: runState,
    startRequestId: v.string(),
    startedAtMs: v.optional(v.number()),
    /** Server acceptance time of the immutable expected roster, including an empty roster. */
    rosterCapturedAtMs: v.optional(v.number()),
    endedAtMs: v.optional(v.number()),
    // Optional so runs written before trip events existed stay valid.
    driverUserId: v.optional(v.id("users")),
    /** Grant that started / ended the run; an exact retry must present it again. */
    startGrantId: v.optional(v.id("driverGrants")),
    endGrantId: v.optional(v.id("driverGrants")),
    serviceDate: v.optional(v.string()),
    serviceTimezone: v.optional(v.string()),
    startCapturedAtMs: v.optional(v.number()),
    /** Driver-visible labels frozen in the accepted start, even after a rename. */
    tripIdentity: v.optional(v.object({
      routeVersionId: v.string(),
      routeLabel: v.string(),
      direction: v.union(routeDirection, v.null()),
      busLabel: v.union(v.string(), v.null()),
      serviceDate: v.string(),
      serviceTimezone: v.string(),
      startedAtMs: v.number(),
    })),
    endRequestId: v.optional(v.string()),
    endCapturedAtMs: v.optional(v.number()),
    endedByDriverUserId: v.optional(v.id("users")),
    /**
     * Set when the end arrived after the ending (= starting) grant expired and
     * was accepted under the narrow completion rule (docs/08 §6): that grant's expiry.
     */
    endGrantExpiredAtMs: v.optional(v.number()),
    /** Final `runSequence` boundary from the end request; bounds late history. */
    lastRunSequence: v.optional(v.union(v.number(), v.null())),
    /** Staff cancellation (docs/12 §7): who, when, and why. `endedAtMs` is set too. */
    cancelledAtMs: v.optional(v.number()),
    cancelledByUserId: v.optional(v.id("users")),
    cancelReason: v.optional(v.string()),
    /** The bus staff sent to take over this cancelled run's route. */
    replacementDeviceId: v.optional(v.id("devices")),
    /** Bus name at staff selection. Older plans may not have recorded it. */
    replacementBusLabelAtSelection: v.optional(v.union(v.string(), v.null())),
    /** The replacement bus's run that took over, and on it, the run it replaced. */
    replacedByRunId: v.optional(v.id("runs")),
    replacesRunId: v.optional(v.id("runs")),
  })
    .index("by_state", ["state"])
    .index("by_service_date", ["serviceDate"])
    .index("by_route_version_receipt", ["routeVersionId"])
    .index("by_accepted_bus_receipt", ["tripIdentity.busLabel"])
    .index("by_accepted_bus_service_date", ["tripIdentity.busLabel", "serviceDate"])
    .index("by_device_receipt", ["deviceId"])
    .index("by_route_version_service_date", ["routeVersionId", "serviceDate"])
    .index("by_device_service_date", ["deviceId", "serviceDate"])
    .index("by_device_state", ["deviceId", "state"])
    .index("by_route_version_state", ["routeVersionId", "state"])
    .index("by_route_version_state_cancelled_at", ["routeVersionId", "state", "cancelledAtMs"])
    .index("by_device_start_request", ["deviceId", "startRequestId"])
    .index("by_device_end_request", ["deviceId", "endRequestId"])
    .index("by_replacement_device", ["replacementDeviceId"]),

  /** Exact labels observed at accepted trip starts, searchable after device renames. */
  tripBusNames: defineTable({ label: v.string() })
    .index("by_label", ["label"])
    .searchIndex("search_label", { searchField: "label" }),

  /** Expected riders at accepted start; never rebuilt from current assignments. */
  runRoster: defineTable({
    runId: v.id("runs"),
    assignmentId: v.id("assignments"),
    studentId: v.id("students"),
    studentDisplayName: v.string(),
    stopLabel: v.string(),
    seatLabel: v.optional(v.string()),
    driverNote: v.optional(v.string()),
  })
    .index("by_run", ["runId"])
    .index("by_run_student", ["runId", "studentId"])
    .index("by_assignment_student", ["assignmentId", "studentId"]),

  /**
   * A driver's delay or issue report on a run (docs/08 §9.4, docs/05 D20),
   * sent from the Pi with the driver operating grant. A fixed category and
   * optional minutes only: no free text is stored. One row per device and
   * `requestId`; a retry returns it.
   */
  runReports: defineTable({
    runId: v.id("runs"),
    deviceId: v.id("devices"),
    driverUserId: v.id("users"),
    grantId: v.id("driverGrants"),
    requestId: v.string(),
    category: v.union(
      v.literal("traffic"),
      v.literal("mechanical"),
      v.literal("weather"),
      v.literal("student_incident"),
      v.literal("other"),
    ),
    expectedDelayMinutes: v.union(v.number(), v.null()),
    /** On the bus (Pi clock). */
    capturedAtMs: v.number(),
    receivedAtMs: v.number(),
  })
    .index("by_device_request", ["deviceId", "requestId"])
    .index("by_run", ["runId"]),

  /**
   * A server-issued driver operating grant (docs/07 §6, docs/08 §6): proof
   * that an authorized driver may operate this device on these route
   * versions until `expiresAtMs`. Only the SHA-256 hash is stored. A device
   * credential alone never starts or ends a run.
   */
  driverGrants: defineTable({
    tokenHash: v.string(),
    deviceId: v.id("devices"),
    driverUserId: v.id("users"),
    routeVersionIds: v.array(v.id("routeVersions")),
    issuedAtMs: v.number(),
    expiresAtMs: v.number(),
    revoked: v.boolean(),
    /** Staff member who issued it from the console; absent for command-line and seed grants. */
    issuedByUserId: v.optional(v.id("users")),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_expires", ["expiresAtMs"])
    // One driver's unrevoked grants by expiry: the scoped "current grants" lookup.
    .index("by_driver_revoked_expires", ["driverUserId", "revoked", "expiresAtMs"]),

  /** Bus-created request material contains hashes only; approval still requires staff. */
  driverSessions: defineTable({
    deviceId: v.id("devices"),
    credentialHash: v.string(),
    requestId: v.string(),
    candidateHash: v.string(),
    pairingHash: v.string(),
    createdAtMs: v.number(),
    pairingExpiresAtMs: v.number(),
    grantId: v.optional(v.id("driverGrants")),
    approvalIntent: v.optional(v.string()),
    downloadedAtMs: v.optional(v.number()),
    installedAtMs: v.optional(v.number()),
    lastCheckedAtMs: v.optional(v.number()),
  })
    .index("by_device_request", ["deviceId", "requestId"])
    .index("by_pairing_hash", ["pairingHash"])
    .index("by_candidate_hash", ["candidateHash"])
    .index("by_grant", ["grantId"])
    .index("by_device_created", ["deviceId", "createdAtMs"])
    .index("by_device_installed", ["deviceId", "installedAtMs"]),

  /** Accepted telemetry history. `eventId` makes delivery idempotent. */
  telemetryEvents: defineTable({
    eventId: v.string(),
    runId: v.id("runs"),
    deviceId: v.id("devices"),
    bootId: v.string(),
    sequence: v.number(),
    runSequence: v.number(),
    capturedAtMs: v.number(),
    receivedAtMs: v.number(),
    latitude: v.number(),
    longitude: v.number(),
    speedMps: v.union(v.number(), v.null()),
    headingDegrees: v.union(v.number(), v.null()),
    horizontalAccuracyM: v.union(v.number(), v.null()),
    fixMode: v.union(v.literal(2), v.literal(3)),
  })
    .index("by_event_id", ["eventId"])
    .index("by_run_captured", ["runId", "capturedAtMs"])
    .index("by_run_sequence", ["runId", "runSequence"]),

  /**
   * Latest health heartbeat per device (docs/08 §7). One row per device,
   * replaced by each newer report; `receivedAtMs` is server time. Holds no
   * coordinates. Lets families tell "connected, no GPS fix" from "no contact".
   */
  deviceHealth: defineTable({
    deviceId: v.id("devices"),
    bootId: v.string(),
    capturedAtMs: v.number(),
    receivedAtMs: v.number(),
    appVersion: v.string(),
    /** As reported by the Pi; informational, never used for access. */
    reportedRunId: v.union(v.string(), v.null()),
    gpsStatus: v.union(v.literal("valid"), v.literal("no_fix"), v.literal("receiver_missing"), v.literal("unknown")),
    lastValidFixAtMs: v.union(v.number(), v.null()),
    pendingCount: v.number(),
    oldestPendingCapturedAtMs: v.union(v.number(), v.null()),
    /**
     * Receipt of the report these values came from. `receivedAtMs` also moves
     * on a delayed report that replaces nothing. Absent on rows from before.
     */
    statusReceivedAtMs: v.optional(v.number()),
    // Measurements (docs/13 §10); absent when the Pi's software predates them,
    // null when the Pi cannot measure them. Staff diagnostics only.
    uploadConsecutiveFailures: v.optional(v.number()),
    uploadRetriesSinceStart: v.optional(v.number()),
    lastUploadErrorClass: v.optional(v.union(v.string(), v.null())),
    processRssBytes: v.optional(v.union(v.number(), v.null())),
    memAvailableBytes: v.optional(v.union(v.number(), v.null())),
    cpuTemperatureC: v.optional(v.union(v.number(), v.null())),
    databaseBytes: v.optional(v.union(v.number(), v.null())),
  }).index("by_device", ["deviceId"]),

  /** Compact current position per run; what clients subscribe to. */
  liveState: defineTable({
    runId: v.id("runs"),
    eventId: v.string(),
    capturedAtMs: v.number(),
    receivedAtMs: v.number(),
    latitude: v.number(),
    longitude: v.number(),
    speedMps: v.union(v.number(), v.null()),
    headingDegrees: v.union(v.number(), v.null()),
    // Optional so rows written before these fields existed stay valid.
    horizontalAccuracyM: v.optional(v.union(v.number(), v.null())),
    /** Increments each time the live position is replaced (docs/08 `liveRevision`). */
    revision: v.optional(v.number()),
  }).index("by_run", ["runId"]),

  /**
   * Route progress per run (docs/10 §2), updated from live-applied telemetry
   * in the same transaction. `alongM` is distance along the approved path and
   * never decreases; `stops` is in travel order. Arrival and departure times
   * here are inferred from GPS, never a staff-confirmed action.
   */
  runProgress: defineTable({
    runId: v.id("runs"),
    routeVersionId: v.string(),
    alongM: v.number(),
    atMs: v.number(),
    lastStatus: v.union(v.literal("on_route"), v.literal("off_route"), v.literal("ambiguous")),
    /** The newest matched fix's own distance along the path; confirms departures. */
    lastFixAlongM: v.optional(v.number()),
    /** Telemetry event most recently matched (or not) against the route. */
    lastEventId: v.string(),
    stops: v.array(
      v.object({
        stopId: v.string(),
        arrivedAtMs: v.union(v.number(), v.null()),
        departedAtMs: v.union(v.number(), v.null()),
      }),
    ),
  }).index("by_run", ["runId"]),

  /**
   * Every arrival estimate as it was made (docs/10 §4), kept for evaluation
   * against later arrival outcomes. Never rewritten after the fact.
   */
  etaPredictions: defineTable({
    runId: v.id("runs"),
    routeVersionId: v.string(),
    stopId: v.string(),
    sourceEventId: v.string(),
    sourceCapturedAtMs: v.number(),
    liveRevision: v.number(),
    generatedAtMs: v.number(),
    arrivalAtMs: v.number(),
    validUntilMs: v.number(),
    algorithmVersion: v.string(),
  }).index("by_run_stop_generated", ["runId", "stopId", "generatedAtMs"]),

  /**
   * An immutable approved route version: label, bounded path, and stops.
   * `runs.routeVersionId` stores this table's ID as a string.
   */
  routeVersions: defineTable({
    label: v.string(),
    path: v.array(v.object({ latitude: v.number(), longitude: v.number() })),
    // Approval metadata. Optional so versions created before route review existed stay valid.
    routeId: v.optional(v.id("routes")),
    versionNumber: v.optional(v.number()),
    sourceDraftId: v.optional(v.id("routeDrafts")),
    approvedByUserId: v.optional(v.id("users")),
    approvedAtMs: v.optional(v.number()),
    effectiveFromMs: v.optional(v.number()),
  }).index("by_route", ["routeId"]).searchIndex("search_label", { searchField: "label" }),

  stops: defineTable({
    routeVersionId: v.id("routeVersions"),
    label: v.string(),
    latitude: v.number(),
    longitude: v.number(),
    /** Travel order within the version, from 0. */
    sequence: v.optional(v.number()),
    instructions: v.optional(v.string()),
  }).index("by_route_version", ["routeVersionId"])
    .index("by_route_version_sequence", ["routeVersionId", "sequence"]),

  /**
   * A stable route (docs/07 `routes`). Its approved versions are immutable;
   * `currentVersionId` is the one a new run pins (lib/routeVersions.ts).
   */
  routes: defineTable({
    label: v.string(),
    direction: routeDirection,
    currentVersionId: v.optional(v.id("routeVersions")),
    scheduledRevisionId: v.optional(v.id("routeRevisionSchedules")),
    createdAtMs: v.number(),
  })
    // Staff find a route's invitations by its name, and name a student's route without reading its recorded path.
    .searchIndex("search_label", { searchField: "label" })
    .index("by_current_version", ["currentVersionId"])
    .index("by_label", ["label"]),

  /**
   * A driver-recorded route awaiting staff review (docs/12 §4). Approval
   * copies it into a new immutable `routeVersions` row; the draft is never
   * shown to families.
   */
  routeDrafts: defineTable({
    /** The route this revises, or absent for a new route. */
    routeId: v.optional(v.id("routes")),
    label: v.string(),
    direction: routeDirection,
    path: v.array(v.object({ latitude: v.number(), longitude: v.number() })),
    stops: v.array(draftStop),
    status: v.union(v.literal("submitted"), v.literal("approved"), v.literal("rejected")),
    recordedByDeviceId: v.optional(v.id("devices")),
    submittedAtMs: v.number(),
    reviewedByUserId: v.optional(v.id("users")),
    reviewedAtMs: v.optional(v.number()),
    decisionReason: v.optional(v.string()),
    approvedVersionId: v.optional(v.id("routeVersions")),
    // Set when a driver submitted it from the Pi (docs/08 §7.1); optional so
    // drafts written before device submission existed stay valid.
    /** The Pi's own draft id: one server draft per device draft. */
    deviceDraftId: v.optional(v.string()),
    /** The requestId of the submission that stored it. */
    submitRequestId: v.optional(v.string()),
    /** SHA-256 of the recording's content; a retry must match it. */
    contentHash: v.optional(v.string()),
    /** The driver whose operating grant carried the submission. */
    recordedByUserId: v.optional(v.id("users")),
    recordingStartedAtMs: v.optional(v.number()),
    recordingFinishedAtMs: v.optional(v.number()),
    /** Path indexes where the receiver lost the fix before the point: not measured travel. */
    gapBeforeIndexes: v.optional(v.array(v.number())),
  })
    .index("by_status", ["status", "submittedAtMs"])
    .index("by_device_draft", ["recordedByDeviceId", "deviceDraftId"])
    .index("by_device_request", ["recordedByDeviceId", "submitRequestId"]),

  /** Immutable school record/assignment commands, scoped to the acting staff member. */
  studentAssignmentRequests: defineTable({
    actorUserId: v.id("users"),
    requestId: v.string(),
    fingerprint: v.string(),
    atMs: v.number(),
    studentId: v.optional(v.id("students")),
    assignmentId: v.optional(v.id("assignments")),
    refusal: v.optional(v.object({ code: v.string(), message: v.string() })),
  }).index("by_actor_request", ["actorUserId", "requestId"]),

  /** A student record. `userId` is the student's own account, if they have one. */
  students: defineTable({
    displayName: v.string(),
    familyLabel: v.optional(v.string()),
    familyLabelRevision: v.optional(v.number()),
    userId: v.optional(v.id("users")),
  }).index("by_user", ["userId"]).searchIndex("search_display_name", { searchField: "displayName" })
    // Other records named exactly the same, so staff are warned wherever they fall in a list.
    .index("by_display_name", ["displayName"]),

  /** A staff-approved student → route version → stop relationship (docs/07). */
  assignments: defineTable({
    studentId: v.id("students"),
    routeVersionId: v.id("routeVersions"),
    stopId: v.id("stops"),
    status: v.union(v.literal("approved"), v.literal("revoked")),
    // Optional so assignments created before enrollment existed stay valid.
    approvedByUserId: v.optional(v.id("users")),
    approvedAtMs: v.optional(v.number()),
    enrollmentRequestId: v.optional(v.id("enrollmentRequests")),
    revokedAtMs: v.optional(v.number()),
    revokedByUserId: v.optional(v.id("users")),
    revokeReason: v.optional(v.string()),
    /** Driver-maintained seat and operational note (docs/09 §9). Staff data; never sent to families. */
    seatLabel: v.optional(v.string()),
    driverNote: v.optional(v.string()),
    /** Capture time of the change that set them; an older queued change is superseded. */
    seatNoteCapturedAtMs: v.optional(v.number()),
  })
    .index("by_student", ["studentId"])
    // A student's approved routes, read exactly however many ended before them.
    .index("by_student_status", ["studentId", "status"])
    .index("by_route_version", ["routeVersionId"]),

  /**
   * Immutable log of assignments moved onto, or removed by, an approved route
   * revision (docs/08 §11). A moved assignment keeps its ID; this row keeps
   * where it was, so history and queued trip actions stay attributable.
   */
  assignmentMigrations: defineTable({
    assignmentId: v.id("assignments"),
    studentId: v.id("students"),
    /** The revision whose approval made this change. */
    newRouteVersionId: v.id("routeVersions"),
    fromRouteVersionId: v.id("routeVersions"),
    fromStopId: v.id("stops"),
    /** Absent when the assignment was removed from the route instead of moved. */
    toStopId: v.optional(v.id("stops")),
    action: v.union(v.literal("moved"), v.literal("removed")),
    reason: v.optional(v.string()),
    byUserId: v.id("users"),
    atMs: v.number(),
  })
    .index("by_assignment", ["assignmentId", "atMs"])
    .index("by_new_version", ["newRouteVersionId"]),

  /** A staff-reviewed plan stays separate from approved versions until activation. */
  routeRevisionSchedules: defineTable({
    draftId: v.id("routeDrafts"),
    routeId: v.id("routes"),
    fromVersionId: v.id("routeVersions"),
    requestId: v.string(),
    reviewedByUserId: v.id("users"),
    reviewedAtMs: v.number(),
    effectiveServiceDate: v.string(),
    serviceTimezone: v.string(),
    effectiveAtMs: v.number(),
    reviewedAssignmentStops: v.array(v.object({ assignmentId: v.string(), stopId: v.string() })),
    stopMapping: v.array(v.object({ stopId: v.string(), toSequence: v.union(v.number(), v.null()) })),
    removalReason: v.optional(v.string()),
    reviewReason: v.optional(v.string()),
    state: v.union(v.literal("scheduled"), v.literal("waiting_for_trip"), v.literal("needs_review"),
      v.literal("applied"), v.literal("cancelled")),
    reviewMessage: v.optional(v.string()),
    appliedVersionId: v.optional(v.id("routeVersions")),
  })
    .index("by_draft", ["draftId"])
    .index("by_draft_request", ["draftId", "requestId"]),

  /** An office stop change retains the assignment identity and both stops. */
  assignmentStopChanges: defineTable({
    assignmentId: v.id("assignments"),
    routeVersionId: v.id("routeVersions"),
    fromStopId: v.id("stops"),
    fromStopLabel: v.string(),
    toStopId: v.id("stops"),
    byUserId: v.id("users"),
    atMs: v.number(),
  }).index("by_assignment", ["assignmentId", "atMs"]),

  /** A school-approved guardian → student link. Never created by a name search. */
  guardianLinks: defineTable({
    guardianUserId: v.id("users"),
    studentId: v.id("students"),
    status: v.union(v.literal("approved"), v.literal("revoked")),
    // Optional so links created before guardian linking existed stay valid.
    approvedByUserId: v.optional(v.id("users")),
    approvedAtMs: v.optional(v.number()),
    revokedAtMs: v.optional(v.number()),
    revokedByUserId: v.optional(v.id("users")),
    revokeReason: v.optional(v.string()),
  })
    .index("by_guardian", ["guardianUserId"])
    .index("by_guardian_student", ["guardianUserId", "studentId"])
    .index("by_student", ["studentId"])
    // A student's approved guardians, read exactly however many links ended before them.
    .index("by_student_status", ["studentId", "status"]),

  /**
   * A scoped opaque token (docs/09 §2–§3): a route enrollment invitation, a
   * guardian link invitation, or a trip check-in challenge. Only the SHA-256
   * hash of the token is stored. A token is checked for its own purpose,
   * expiry, revocation, and scope; it never grants anything by decoding.
   */
  scopedTokens: defineTable({
    tokenHash: v.string(),
    purpose: v.union(
      v.literal("route_enrollment"),
      v.literal("guardian_link"),
      v.literal("trip_check_in"),
      // Staff web only (docs/12 §1); never offered to families or the Pi.
      v.literal("staff_invitation"),
    ),
    /** route_enrollment: the route whose current approved stops are offered. */
    routeId: v.optional(v.id("routes")),
    /** guardian_link: the one student this invitation may link. */
    studentId: v.optional(v.id("students")),
    /** trip_check_in: the one run this challenge belongs to. */
    runId: v.optional(v.id("runs")),
    /** staff_invitation: the name the new staff account gets. */
    displayName: v.optional(v.string()),
    issuedByUserId: v.optional(v.id("users")),
    issuedByDeviceId: v.optional(v.id("devices")),
    issuedAtMs: v.number(),
    expiresAtMs: v.number(),
    revoked: v.boolean(),
    /** Single-use tokens (guardian_link, staff_invitation) record their first use. */
    singleUse: v.boolean(),
    usedAtMs: v.optional(v.number()),
    usedByTokenIdentifier: v.optional(v.string()),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_purpose", ["purpose", "issuedAtMs"])
    .index("by_run", ["runId"])
    // Staff invitation lists: one route's or one student's invitations, newest first, and staff codes by name.
    .index("by_route_issued", ["routeId", "issuedAtMs"])
    .index("by_student_issued", ["studentId", "issuedAtMs"])
    .searchIndex("search_display_name", { searchField: "displayName", filterFields: ["purpose"] }),

  /**
   * Attendance records (docs/09 §6–§9). Append-only: a correction is a new
   * row naming the one it corrects, so history is never erased. The current
   * status for a student, run and phase is the newest row.
   */
  checkIns: defineTable({
    runId: v.id("runs"),
    studentId: v.id("students"),
    assignmentId: v.id("assignments"),
    phase: v.literal("boarding"),
    status: v.union(v.literal("boarded"), v.literal("not_boarded")),
    source: v.union(v.literal("student_qr_claim"), v.literal("staff_recorded"), v.literal("staff_correction")),
    /** Student for a QR claim; the driver or staff member otherwise. */
    recordedByUserId: v.id("users"),
    viaDeviceId: v.optional(v.id("devices")),
    challengeId: v.optional(v.id("scopedTokens")),
    correctsCheckInId: v.optional(v.id("checkIns")),
    originalRecordedAtMs: v.optional(v.number()),
    reason: v.optional(v.string()),
    /** When it happened (device capture time for a queued action). */
    recordedAtMs: v.number(),
    receivedAtMs: v.number(),
  })
    .index("by_run_student_phase", ["runId", "studentId", "phase"])
    .index("by_run_student_phase_source", ["runId", "studentId", "phase", "source"])
    .index("by_run_assignment_phase", ["runId", "assignmentId", "phase"])
    .index("by_run_assignment_phase_source", ["runId", "assignmentId", "phase", "source"])
    .index("by_run", ["runId"]),

  /**
   * Idempotency receipts for check-ins and roster actions. `scope` is
   * `user:<id>`, `staff-correction:<id>` or `device:<id>`; the same scope,
   * `requestId` and `fingerprint` return the stored outcome; other content conflicts.
   */
  requestReceipts: defineTable({
    scope: v.string(),
    requestId: v.string(),
    fingerprint: v.string(),
    status: v.union(v.literal("accepted"), v.literal("already_recorded"), v.literal("superseded"), v.literal("rejected")),
    checkInId: v.optional(v.id("checkIns")),
    code: v.optional(v.string()),
    message: v.optional(v.string()),
    atMs: v.number(),
  }).index("by_scope_request", ["scope", "requestId"]),

  /**
   * A private enrollment request (docs/09 §4). Keyed by the applicant's
   * verified sign-in identity, because a new applicant has no approved
   * `users` row. Staff approval creates the account link, the student, and
   * the assignment; until then the applicant can track nothing.
   */
  enrollmentRequests: defineTable({
    applicantTokenIdentifier: v.string(),
    relationship: v.optional(v.union(v.literal("student"), v.literal("guardian"))),
    approvedRelationship: v.optional(v.union(v.literal("student"), v.literal("guardian"))),
    applicantName: v.optional(v.string()),
    applicantAccount: v.optional(v.object({ displayName: v.union(v.string(), v.null()), verifiedEmail: v.union(v.string(), v.null()) })),
    guardianLinkId: v.optional(v.id("guardianLinks")),
    requestId: v.string(),
    invitationId: v.id("scopedTokens"),
    routeId: v.id("routes"),
    /** The route version whose stops were offered. */
    routeVersionId: v.id("routeVersions"),
    /** Direction offered when submitted. Older requests can resolve it from the route. */
    requestedDirection: v.optional(routeDirection),
    studentName: v.string(),
    /** Private. Returned only to staff review, never to drivers or other families. */
    address: v.string(),
    note: v.optional(v.string()),
    requestedStopId: v.optional(v.id("stops")),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    submittedAtMs: v.number(),
    reviewedByUserId: v.optional(v.id("users")),
    reviewedAtMs: v.optional(v.number()),
    decisionReason: v.optional(v.string()),
    assignmentId: v.optional(v.id("assignments")),
  })
    .index("by_route_status", ["routeId", "status", "submittedAtMs"])
    .index("by_applicant_request", ["applicantTokenIdentifier", "requestId"])
    .index("by_applicant", ["applicantTokenIdentifier"])
    .index("by_status", ["status", "submittedAtMs"]),

  /**
   * A guardian's request to link one student, made with a school-issued
   * single-use invitation (docs/09 §5). Approval creates the `guardianLinks`
   * row; a name alone never does.
   */
  guardianLinkRequests: defineTable({
    guardianTokenIdentifier: v.string(),
    requestId: v.string(),
    invitationId: v.id("scopedTokens"),
    studentId: v.id("students"),
    /** Typed by the requester; a claim for staff to check. */
    guardianName: v.string(),
    /** Verified sign-in claims captured at request time. Absent on older rows. */
    applicantAccount: v.optional(v.object({ displayName: v.union(v.string(), v.null()), verifiedEmail: v.union(v.string(), v.null()) })),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    submittedAtMs: v.number(),
    reviewedByUserId: v.optional(v.id("users")),
    reviewedAtMs: v.optional(v.number()),
    decisionReason: v.optional(v.string()),
    guardianLinkId: v.optional(v.id("guardianLinks")),
  })
    .index("by_guardian_request", ["guardianTokenIdentifier", "requestId"])
    .index("by_guardian", ["guardianTokenIdentifier"])
    .index("by_status", ["status", "submittedAtMs"]),

  /**
   * A person's alert preference for one assignment (docs/10 §8). Separate
   * from the phone's notification permission, which `pushTokens` records.
   */
  notificationPreferences: defineTable({
    userId: v.id("users"),
    assignmentId: v.id("assignments"),
    approachingEnabled: v.boolean(),
    tripUpdatesEnabled: v.optional(v.boolean()),
    approachingMinutes: v.number(),
    updatedAtMs: v.number(),
    lastRequestId: v.string(),
    /** Recent save requestIds, newest first; a retry of any of them changes nothing. */
    recentRequestIds: v.optional(v.array(v.string())),
  }).index("by_user_assignment", ["userId", "assignmentId"]),

  /**
   * One app installation's APNs token for the signed-in account. A token
   * belongs to at most one active account; registering it for another
   * account deactivates the old association.
   */
  pushTokens: defineTable({
    userId: v.id("users"),
    installationId: v.string(),
    token: v.union(v.string(), v.null()),
    environment: v.union(v.literal("sandbox"), v.literal("production")),
    permission: v.union(
      v.literal("authorized"),
      v.literal("provisional"),
      v.literal("denied"),
      v.literal("not_determined"),
    ),
    /** False once the token moved, was replaced, or APNs rejected it permanently. */
    active: v.boolean(),
    updatedAtMs: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_installation", ["installationId"])
    .index("by_token", ["token"]),

  /**
   * One logical alert: recipient, run, assigned stop, and type
   * (`logicalKey`). Created at most once, so a fluctuating estimate never
   * repeats it. Also the in-app inbox entry.
   */
  alerts: defineTable({
    logicalKey: v.string(),
    type: v.literal("approaching"),
    userId: v.id("users"),
    assignmentId: v.id("assignments"),
    runId: v.id("runs"),
    stopId: v.id("stops"),
    createdAtMs: v.number(),
    predictedArrivalAtMs: v.number(),
    predictionGeneratedAtMs: v.number(),
    sourceEventId: v.string(),
  })
    .index("by_logical_key", ["logicalKey"])
    .index("by_user_created", ["userId", "createdAtMs"]),

  /** Historical operational facts, separate from estimate-only alerts for older clients. */
  tripAlerts: defineTable({
    logicalKey: v.string(),
    type: v.union(v.literal("trip_cancelled"), v.literal("replacement_started")),
    userId: v.id("users"),
    assignmentId: v.id("assignments"),
    runId: v.id("runs"),
    createdAtMs: v.number(),
  })
    .index("by_logical_key", ["logicalKey"])
    .index("by_user_created", ["userId", "createdAtMs"]),

  /**
   * The delivery outbox (docs/10 §9): one job per alert and push token,
   * written in the same transaction as the alert, before any send. A worker
   * claims it under a lease; every claim rechecks the run, access,
   * preference, and token.
   */
  notificationJobs: defineTable({
    alertId: v.union(v.id("alerts"), v.id("tripAlerts")),
    userId: v.id("users"),
    runId: v.id("runs"),
    pushTokenId: v.id("pushTokens"),
    state: v.union(
      v.literal("pending"),
      v.literal("in_progress"),
      v.literal("provider_accepted"),
      v.literal("retryable_failure"),
      v.literal("permanent_failure"),
      v.literal("expired"),
      v.literal("cancelled"),
    ),
    attempts: v.number(),
    nextAttemptAtMs: v.number(),
    /** After this the alert is useless; never send it. */
    expiresAtMs: v.number(),
    leaseId: v.optional(v.string()),
    leaseExpiresAtMs: v.optional(v.number()),
    /** The token the current or last attempt was sent to. */
    sentToken: v.optional(v.string()),
    endReason: v.optional(v.string()),
    updatedAtMs: v.number(),
  })
    .index("by_state_next", ["state", "nextAttemptAtMs"])
    .index("by_run_state", ["runId", "state"])
    // Convex orders every index by _creationTime last: oldest job per state.
    .index("by_state_created", ["state"]),

  /** Office information published by active staff to signed-in families. */
  schoolTransportContact: defineTable({
    scope: v.literal("school"),
    officeName: v.string(),
    phone: v.union(v.string(), v.null()),
    email: v.union(v.string(), v.null()),
    hours: v.union(v.string(), v.null()),
  }).index("by_scope", ["scope"]),

  /** Staff-configured service zone for this deployment's single school. */
  schoolServiceSettings: defineTable({
    scope: v.literal("school"),
    serviceTimezone: v.string(),
    setByUserId: v.id("users"),
    setAtMs: v.number(),
  }).index("by_scope", ["scope"]),

  /** School-wide service exceptions; existing rows retain their announced zones. */
  serviceDays: defineTable({
    serviceDate: v.string(),
    timezone: v.string(),
    status: v.union(v.literal("no_service"), v.literal("late_start")),
    lateStartMinutes: v.optional(v.number()),
    notice: v.string(),
    setByUserId: v.id("users"),
    setAtMs: v.number(),
  }).index("by_date", ["serviceDate"]),

  /**
   * A planned maintenance period for one device (docs/14 §5): when its
   * software may be updated. Cancelled windows are kept for history.
   */
  maintenanceWindows: defineTable({
    deviceId: v.id("devices"),
    startsAtMs: v.number(),
    endsAtMs: v.number(),
    reason: v.string(),
    scheduledByUserId: v.id("users"),
    scheduledAtMs: v.number(),
    cancelledAtMs: v.optional(v.number()),
    cancelledByUserId: v.optional(v.id("users")),
  }).index("by_device", ["deviceId", "startsAtMs"]),

  /** Append-only record of sensitive actions. Never update or delete rows. */
  auditLog: defineTable({
    actor: v.union(
      v.object({ kind: v.literal("user"), userId: v.id("users") }),
      v.object({ kind: v.literal("device"), deviceId: v.id("devices") }),
      v.object({ kind: v.literal("system") }),
      /** A signed-in applicant who has no approved `users` row yet. */
      v.object({ kind: v.literal("identity"), tokenIdentifier: v.string() }),
    ),
    action: v.string(),
    resourceType: v.string(),
    resourceId: v.optional(v.string()),
    result: v.union(v.literal("allowed"), v.literal("denied")),
    atMs: v.number(),
    // Optional so rows written before enrollment existed stay valid.
    /** Why, for removals, rejections, corrections. Never a token or an address. */
    reason: v.optional(v.string()),
    /** `staff_web`, `family_app`, or `driver_device`. */
    source: v.optional(v.string()),
    /** Device that carried a driver's action. */
    viaDeviceId: v.optional(v.id("devices")),
    /** Device capture time of a queued action; `atMs` is the receipt time. */
    capturedAtMs: v.optional(v.number()),
  })
    .index("by_resource", ["resourceType", "resourceId"])
    .index("by_at", ["atMs"])
    .index("by_type_at", ["resourceType", "atMs"])
    .index("by_resource_at", ["resourceType", "resourceId", "atMs"])
    /** One record's actions of one kind and result in a time range (a run's roster removals). */
    .index("by_resource_action", ["resourceType", "resourceId", "action", "result", "atMs"]),
});
