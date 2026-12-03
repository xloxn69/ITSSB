import type { InventorySearchRefused } from "./staffInventory.js";
/**
 * Staff console contract (docs/08 §11). Staff web ↔ backend only: the Pi
 * and the iOS app never call these. Every function resolves the caller from
 * the authenticated identity and requires active `staff` access on the server; a
 * browser path such as `/staff` is not access control (docs/12 §1).
 *
 * Every nullable field is sent explicitly as `null`, never omitted.
 */
import type { SCHEMA_VERSION } from "./index.js";
import type { StaffRunReport } from "./runReports.js";
import type { AccessUnavailable, RoutePoint } from "./tracking.js";

export const ROUTE_DIRECTIONS = ["to_school", "from_school"] as const;
export type RouteDirection = (typeof ROUTE_DIRECTIONS)[number];

export const DRAFT_STATUSES = ["submitted", "approved", "rejected"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

/** Consecutive recorded points farther apart than this are flagged as a gap. */
export const ROUTE_GAP_WARNING_M = 100;
/** A stop farther than this from every path point is flagged. */
export const STOP_OFF_PATH_WARNING_M = 150;

type Ready<T> = { schemaVersion: typeof SCHEMA_VERSION; status: "ready"; serverNowMs: number } & T;

// MARK: routes:list

export interface ApprovedVersionSummary {
  routeVersionId: string;
  /** Null for versions created before route review existed. */
  versionNumber: number | null;
  approvedAtMs: number | null;
  approvedByName: string | null;
  effectiveFromMs: number | null;
  stopCount: number;
}

export interface RouteSummary {
  routeId: string;
  label: string;
  direction: RouteDirection;
  /** The version a new run pins; null until the first approval. */
  currentVersion: ApprovedVersionSummary | null;
}

export type ListRoutesResult = Ready<{ routes: RouteSummary[] }> | AccessUnavailable;

export type RouteInventoryPageResult =
  | Ready<{ routes: RouteSummary[]; nextCursor: string | null }>
  | AccessUnavailable | InventorySearchRefused;

// MARK: routes:listDrafts, routes:getDraft

export interface DraftSummary {
  draftId: string;
  /** The route this draft revises, or null for a new route. */
  routeId: string | null;
  label: string;
  direction: RouteDirection;
  status: DraftStatus;
  submittedAtMs: number;
  pointCount: number;
  stopCount: number;
  reviewedAtMs: number | null;
  reviewerName: string | null;
  decisionReason: string | null;
  approvedVersionId: string | null;
}

export const ROUTE_CHECK_CODES = [
  "too_few_points",
  "too_many_points",
  "invalid_coordinate",
  "no_stops",
  "path_gap",
  "stop_off_path",
  /** The receiver lost the fix while recording; the line across it is not measured travel. */
  "gap_in_recording",
] as const;
export type RouteCheckCode = (typeof ROUTE_CHECK_CODES)[number];

/** A validation result shown before approval. `blocking` prevents approval. */
export interface RouteCheck {
  code: RouteCheckCode;
  severity: "blocking" | "warning";
  message: string;
}

export interface DraftStop extends RoutePoint {
  /** Travel order, from 0. */
  sequence: number;
  label: string;
  instructions: string | null;
}

export interface DraftDetail extends DraftSummary {
  path: RoutePoint[];
  /**
   * Indexes into `path` of points recorded right after the receiver lost the
   * fix: the segment ending at each is not measured travel. Empty when none
   * or unknown (drafts recorded before device submission).
   */
  gapBeforeIndexes?: number[];
  stops: DraftStop[];
  checks: RouteCheck[];
  /** Staff-only comparison. Omitted by older servers; null when no approved version exists. */
  currentApprovedVersion?: ApprovedRouteReview | null;
}

export interface ApprovedRouteReview {
  routeVersionId: string;
  label: string;
  versionNumber: number | null;
  approvedAtMs: number | null;
  path: RoutePoint[];
  /** A null sequence means a legacy stop has no recorded order. */
  stops: (Omit<DraftStop, "sequence"> & { sequence: number | null })[];
}

export interface ApproveDraftArgs {
  draftId: string;
  /** Optional for older clients; saved as decisionReason, never changes an earlier decision. */
  reason?: string;
}

export type ListDraftsResult = Ready<{ drafts: DraftSummary[] }> | AccessUnavailable;

export type DraftInventoryPageResult =
  | Ready<{ drafts: DraftSummary[]; nextCursor: string | null }>
  | AccessUnavailable;

export type GetDraftResult =
  | Ready<{ draft: DraftDetail }>
  | { schemaVersion: typeof SCHEMA_VERSION; status: "not_found"; serverNowMs: number }
  | AccessUnavailable;

// MARK: routes:approveDraft, routes:rejectDraft

export const REVIEW_REFUSAL_CODES = [
  /** No such draft. */
  "not_found",
  /** Already rejected (or, for reject, already approved). */
  "already_decided",
  /** A blocking check failed; see `routes:getDraft`. */
  "blocking_checks",
  /**
   * Approved assignments still point at the route's current version. Plain
   * approval would leave those families without a visible trip, so it is
   * refused; `routeMigrations:approveRevision` moves or removes them with it.
   */
  "route_has_assignments",
  /** A revision's direction differs from its route's; record it as a new route instead. */
  "direction_mismatch",
  /** Reject needs a reason. */
  "reason_required",
] as const;
export type ReviewRefusalCode = (typeof REVIEW_REFUSAL_CODES)[number];

export type ReviewRefused = {
  schemaVersion: typeof SCHEMA_VERSION;
  status: "refused";
  serverNowMs: number;
  code: ReviewRefusalCode;
  message: string;
};

export type ApproveDraftResult =
  | {
      schemaVersion: typeof SCHEMA_VERSION;
      /** Also returned when replaying an ordinary approval. Enrolled-stop approvals use the migration entry point. */
      status: "approved";
      serverNowMs: number;
      routeId: string;
      routeVersionId: string;
      versionNumber: number;
    }
  | ReviewRefused
  | AccessUnavailable;

export type RejectDraftResult =
  | { schemaVersion: typeof SCHEMA_VERSION; status: "rejected"; serverNowMs: number }
  | ReviewRefused
  | AccessUnavailable;

// MARK: routeMigrations:plan, routeMigrations:approveRevision

/**
 * Revising a route that already has enrolled children (docs/08 §11). The new
 * version is immutable like every other. Each approved assignment on the
 * current version moves onto it at a stop staff chose, keeping its assignment
 * ID, so family history, alert choices and app selections continue; or it is
 * removed from the route with a reason. Every change is kept in an immutable
 * migration log. Staff web and backend only; the Pi and iOS never call these.
 */
export interface MigrationStopPlan {
  /** A current-version stop that has approved assignments. */
  stopId: string;
  label: string;
  sequence: number;
  students: { assignmentId: string; studentDisplayName: string }[];
  /** A revision stop with the same name, else the nearest within 75 m. Staff still confirm it. */
  suggestedSequence: number | null;
}

export type RouteMigrationPlanResult =
  | Ready<{
      draftId: string;
      routeId: string;
      routeLabel: string;
      currentVersionId: string;
      currentVersionNumber: number | null;
      /** Current stops with approved assignments, in travel order. */
      stops: MigrationStopPlan[];
      /** The revision's stops; a mapping names them by `sequence`. */
      newStops: { sequence: number; label: string }[];
      /** A trip running on the current version; approval waits until it ends. */
      activeRunId: string | null;
      /**
       * Current driver shifts (unexpired, unrevoked) that name the current
       * version. They cannot start the new version: the office approves new
       * shifts for it. Nothing is extended automatically.
       */
      shiftsNamingCurrentVersion: number;
    }>
  | { schemaVersion: typeof SCHEMA_VERSION; status: "not_applicable"; serverNowMs: number;
      reason: "not_found" | "already_decided" | "not_a_revision" | "no_assignments" }
  | AccessUnavailable;

export interface StopMappingEntry {
  /** A current-version stop with approved assignments. */
  stopId: string;
  /** The revision stop (`sequence`) its children move to, or `null` to remove them from the route. */
  toSequence: number | null;
}

export interface ApproveRevisionArgs {
  draftId: string;
  /** Exactly one entry for every current stop that has approved assignments. */
  stopMapping: StopMappingEntry[];
  /**
   * Every assignment the plan showed (`stops[].students[].assignmentId`). The
   * server refuses when the enrolled children changed since, so no child is
   * moved or removed without review.
   */
  reviewedAssignmentIds: string[];
  /** Each assignment's reviewed source stop. Older accepted approvals can be retried without it. */
  reviewedAssignmentStops?: { assignmentId: string; stopId: string }[];
  /** Required when any entry removes children; stored on each removed assignment. */
  removalReason?: string;
  /** Optional for older staff clients; kept as the route decision reason. */
  reviewReason?: string;
}

export const MIGRATION_REFUSAL_CODES = [
  ...REVIEW_REFUSAL_CODES,
  /**
   * A stop with children has no valid mapping, a mapping names a stop or
   * sequence that does not exist, or the enrolled children changed since review.
   */
  "assignment_mapping_required",
  /** A trip is running on the current version. It keeps that version; approve after it ends. */
  "route_trip_active",
  /** The draft is not a revision of a route with enrolled children; use `routes:approveDraft`. */
  "not_a_revision",
] as const;
export type MigrationRefusalCode = (typeof MIGRATION_REFUSAL_CODES)[number];

export type ApproveRevisionResult =
  | {
      schemaVersion: typeof SCHEMA_VERSION;
      /** Also returned when retrying the same recorded migration decisions. */
      status: "approved";
      serverNowMs: number;
      routeId: string;
      routeVersionId: string;
      versionNumber: number;
      /** Assignments moved onto the new version, and removed from the route, by this approval. */
      moved: number;
      removed: number;
    }
  | { schemaVersion: typeof SCHEMA_VERSION; status: "refused"; serverNowMs: number; code: MigrationRefusalCode; message: string }
  | AccessUnavailable;

/** Staff-only scheduling command. The reviewed source version and school zone are explicit. */
export interface ScheduleRouteRevisionArgs extends Omit<ApproveRevisionArgs, "reviewedAssignmentIds" | "reviewedAssignmentStops"> {
  requestId: string;
  currentVersionId: string;
  reviewedAssignmentStops: NonNullable<ApproveRevisionArgs["reviewedAssignmentStops"]>;
  effectiveServiceDate: string;
  serviceTimezone: string;
}

export interface RouteRevisionSchedule {
  scheduleId: string;
  draftId: string;
  effectiveServiceDate: string;
  serviceTimezone: string;
  effectiveAtMs: number;
  state: "scheduled" | "waiting_for_trip" | "needs_review" | "applied" | "cancelled";
  reviewMessage?: string;
  appliedVersionId?: string;
}

export type RouteRevisionScheduleResult =
  | { schemaVersion: typeof SCHEMA_VERSION; status: "ready" | "ok"; serverNowMs: number;
      serviceTimezone: string | null; schedule: RouteRevisionSchedule | null }
  | { schemaVersion: typeof SCHEMA_VERSION; status: "refused"; serverNowMs: number;
      code: MigrationRefusalCode | "invalid_effective_date" | "invalid_timezone" | "request_conflict"; message: string }
  | AccessUnavailable;

// MARK: fleet:listDevices, fleet:setBusLabel, fleet:revokeDevice, fleet:listDrivers

export interface DeviceSummary {
  deviceId: string;
  label: string;
  busLabel: string | null;
  revoked: boolean;
  activeRun: {
    runId: string;
    routeLabel: string | null;
    startedAtMs: number | null;
    /**
     * The driver shift (grant) that started this run. After `expiresAtMs` the
     * driver can still end only this run for a bounded time (docs/08 §6);
     * `withdrawn` means the office revoked it and only staff can end the trip.
     * Absent for runs started before grants were recorded.
     */
    startShift?: {
      expiresAtMs: number;
      withdrawn: boolean;
      /**
       * Last moment the driver can still end this trip on the bus with this
       * shift (narrow completion, docs/08 §6). Present only while the bus
       * could: absent when the shift is withdrawn, its driver is no longer a
       * driver, or the bus credential was revoked or replaced since a managed
       * shift was installed. Then only the office can end the trip.
       */
      endableUntilMs?: number;
    };
  } | null;
  /** Last telemetry receipt for the active run; null when unknown. Never shown as live without its age. */
  lastContactAtMs: number | null;
}

export type ListDevicesResult = Ready<{ devices: DeviceSummary[] }> | AccessUnavailable;

/** Bus labels are family-facing; at most this many characters. */
export const MAX_BUS_LABEL_LENGTH = 40;

export type FleetMutationResult =
  | { schemaVersion: typeof SCHEMA_VERSION; status: "ok"; serverNowMs: number }
  | {
      schemaVersion: typeof SCHEMA_VERSION;
      status: "refused";
      serverNowMs: number;
      code: "not_found" | "invalid_label";
      message: string;
    }
  | AccessUnavailable;

export interface DriverSummary {
  userId: string;
  displayName: string;
}

export type ListDriversResult = Ready<{ drivers: DriverSummary[] }> | AccessUnavailable;

// MARK: fleet:provisionDevice, fleet:rotateDeviceCredential (actions)

/** Internal device names ("Bench Pi"); at most this many characters. */
export const MAX_DEVICE_LABEL_LENGTH = 80;

export const CREDENTIAL_REFUSAL_CODES = ["not_found", "revoked", "invalid_label"] as const;
export type CredentialRefusalCode = (typeof CREDENTIAL_REFUSAL_CODES)[number];

/**
 * A device credential issued to the staff member who asked. `deviceSecret`
 * appears in this response only: the server keeps its SHA-256 hash, so it can
 * never be shown again. The previous secret, if any, stopped working.
 */
export type CredentialIssuedResult =
  | {
      schemaVersion: typeof SCHEMA_VERSION;
      status: "issued";
      serverNowMs: number;
      deviceId: string;
      deviceSecret: string;
    }
  | {
      schemaVersion: typeof SCHEMA_VERSION;
      status: "refused";
      serverNowMs: number;
      code: CredentialRefusalCode;
      message: string;
    }
  | AccessUnavailable;
// MARK: fleet:diagnostics

/** Limited support view (docs/12 §11): IDs, ages, versions and queue depth, never payloads, addresses or tokens. */
export interface DeviceDiagnostics {
  deviceId: string;
  label: string;
  busLabel: string | null;
  revoked: boolean;
  activeRunId: string | null;
  /** Latest server receipt of a health heartbeat or a live position; null when none. */
  lastContactAtMs: number | null;
  /** From the device's latest heartbeat; null when it never sent one. */
  softwareVersion: string | null;
  pendingCount: number | null;
  oldestPendingCapturedAtMs: number | null;
  lastRun: { runId: string; state: "scheduled" | "active" | "completed" | "cancelled"; endedAtMs: number | null } | null;
  /**
   * Measurements from the latest heartbeat (docs/13 §10). `null` when that
   * heartbeat had none (device software from before them, or no heartbeat).
   * A `null` value inside means the device cannot measure it.
   */
  metrics: DeviceMetrics | null;
  /** The newest driver report on `lastRun`, or null (docs/08 §9.4). Optional for older backends. */
  lastRunReport?: StaffRunReport | null;
}

export interface DeviceMetrics {
  /** Server receipt of the heartbeat these values came from. */
  receivedAtMs: number;
  uploadConsecutiveFailures: number | null;
  /** Since the device software last started; resets on restart. */
  uploadRetriesSinceStart: number | null;
  lastUploadErrorClass: string | null;
  processRssBytes: number | null;
  memAvailableBytes: number | null;
  cpuTemperatureC: number | null;
  databaseBytes: number | null;
}

export const NOTIFICATION_JOB_STATES = [
  "pending",
  "in_progress",
  "provider_accepted",
  "retryable_failure",
  "permanent_failure",
  "expired",
  "cancelled",
] as const;
export type NotificationJobState = (typeof NOTIFICATION_JOB_STATES)[number];

/** Push outbox health (docs/10 §9): how long jobs wait, and how they ended. */
export interface NotificationJobAge {
  /** Creation time of the oldest job still waiting to send (`pending` or `retryable_failure`); null when none. */
  oldestWaitingCreatedAtMs: number | null;
  waitingCount: number;
  /** Jobs created in the last `windowMs`, by their current state. */
  windowMs: number;
  countsByState: Record<NotificationJobState, number>;
  /** True when a scan hit its cap: the counts are lower bounds. */
  truncated: boolean;
}

export interface Diagnostics {
  deployment: {
    /** `ITSSB_RELEASE` on the deployment; null when not recorded. */
    release: string | null;
    /** `ITSSB_ENVIRONMENT` on the deployment; null when not recorded. */
    environment: string | null;
    contractSchemaVersion: number;
  };
  retention: { rawGpsDays: number; lastSweepAtMs: number | null; lastSweepDeleted: string | null };
  devices: DeviceDiagnostics[];
  notifications: NotificationJobAge;
}

export type DiagnosticsResult = Ready<Diagnostics> | AccessUnavailable;
// MARK: runOps, calendar, maintenance (docs/12 §3, §7; docs/14 §5)

/** Reasons and notices are short, human-written, and shown to staff or families. */
export const MAX_STAFF_REASON_LENGTH = 200;
export const MAX_LATE_START_MINUTES = 240;
/** A maintenance window is a bounded period, never an open-ended outage. */
export const MAX_MAINTENANCE_MS = 12 * 60 * 60 * 1000;

/** `ok`, a refusal with a stable code, or a denial. */
export type StaffOpResult<Code extends string> =
  | { schemaVersion: typeof SCHEMA_VERSION; status: "ok"; serverNowMs: number }
  | { schemaVersion: typeof SCHEMA_VERSION; status: "refused"; serverNowMs: number; code: Code; message: string }
  | AccessUnavailable;

export const RUN_OP_REFUSAL_CODES = [
  "not_found",
  "not_active",
  "reason_required",
  "device_unavailable",
  "device_busy",
  "same_device",
] as const;
export type RunOpRefusalCode = (typeof RUN_OP_REFUSAL_CODES)[number];
export type RunOpResult = StaffOpResult<RunOpRefusalCode>;

export const SERVICE_DAY_STATUSES = ["no_service", "late_start"] as const;
export type ServiceDayStatus = (typeof SERVICE_DAY_STATUSES)[number];

/** A school-wide service exception; absence does not verify a recurring schedule. */
export interface ServiceDay {
  /** `YYYY-MM-DD` in `timezone`. */
  serviceDate: string;
  timezone: string;
  status: ServiceDayStatus;
  lateStartMinutes: number | null;
  /** Family-facing notice. */
  notice: string;
  setByName: string | null;
  setAtMs: number;
}

export type ListServiceDaysResult = Ready<{
  days: ServiceDay[];
  /** Named school IANA zone; null is unconfigured, absent on older backends. */
  serviceTimezone?: string | null;
}> | AccessUnavailable;

export const CALENDAR_REFUSAL_CODES = [
  "past_date",
  "invalid_date",
  "invalid_timezone",
  "notice_required",
  "invalid_delay",
  "not_found",
] as const;
export type CalendarRefusalCode = (typeof CALENDAR_REFUSAL_CODES)[number];
export type CalendarResult = StaffOpResult<CalendarRefusalCode>;

export interface MaintenanceWindow {
  windowId: string;
  deviceId: string;
  deviceLabel: string;
  startsAtMs: number;
  endsAtMs: number;
  reason: string;
  scheduledByName: string | null;
}

export type ListMaintenanceResult = Ready<{ windows: MaintenanceWindow[] }> | AccessUnavailable;

export const MAINTENANCE_REFUSAL_CODES = [
  "device_unavailable",
  "device_busy",
  "invalid_window",
  "reason_required",
  "overlaps",
  "not_found",
] as const;
export type MaintenanceRefusalCode = (typeof MAINTENANCE_REFUSAL_CODES)[number];
export type MaintenanceResult = StaffOpResult<MaintenanceRefusalCode>;

// MARK: fleet:addDriver (docs/12 §3)

/** Names of people staff add (drivers, invited staff); at most this many characters. */
export const MAX_PERSON_NAME_LENGTH = 80;

/**
 * A driver person. Drivers unlock the bus touchscreen with a PIN and drive
 * with an operating grant; they need no app sign-in, so the row is created
 * unlinked.
 */
export type AddDriverResult =
  | { schemaVersion: typeof SCHEMA_VERSION; status: "created"; serverNowMs: number; userId: string }
  | { schemaVersion: typeof SCHEMA_VERSION; status: "refused"; serverNowMs: number; code: "invalid_name"; message: string }
  | AccessUnavailable;

// MARK: driverGrants:issueForDriver (action), driverGrants:listForStaff, driverGrants:revokeForStaff (docs/07 §6, docs/08 §6)

export const GRANT_REFUSAL_CODES = [
  /** No driver person with that ID. */
  "driver_not_found",
  /** No device with that ID, or it is revoked. */
  "device_unavailable",
  /** Empty list, too many, or a version that isn't approved for new runs. */
  "route_version_unavailable",
  "invalid_ttl",
  /** Revoke: no such grant. */
  "not_found",
] as const;
export type GrantRefusalCode = (typeof GRANT_REFUSAL_CODES)[number];

/** At most this many route versions on one grant. */
export const MAX_GRANT_ROUTE_VERSIONS = 20;

export interface GrantRouteVersion {
  routeVersionId: string;
  label: string;
}

/**
 * A grant issued to the staff member who asked. `grant` appears in this
 * response only: the server keeps its SHA-256 hash. It goes into the Pi's
 * drivers file as `operatingGrant` for `driverUserId`.
 */
export type GrantIssuedResult =
  | {
      schemaVersion: typeof SCHEMA_VERSION;
      status: "issued";
      serverNowMs: number;
      grantId: string;
      grant: string;
      expiresAtMs: number;
      driverUserId: string;
      driverName: string;
      deviceId: string;
      routeVersions: GrantRouteVersion[];
    }
  | { schemaVersion: typeof SCHEMA_VERSION; status: "refused"; serverNowMs: number; code: GrantRefusalCode; message: string }
  | AccessUnavailable;

/** An active grant: not revoked, not expired. Never its secret or hash. */
export interface DriverGrantSummary {
  grantId: string;
  driverUserId: string;
  deviceId: string;
  deviceLabel: string;
  routeVersions: GrantRouteVersion[];
  issuedAtMs: number;
  expiresAtMs: number;
  /** Null for grants issued from the command line or the dev seed. */
  issuedByName: string | null;
  /**
   * Present only on an expired grant that may still end the one active trip
   * it started (narrow completion, docs/08 §6) until `endableUntilMs`.
   * Revoking the grant stops that; the office can also cancel the trip.
   */
  finishingTrip?: { runId: string; routeLabel: string | null; endableUntilMs: number };
}

/** A route version a new run may start on, so a grant may name it. */
export interface GrantableRouteVersion extends GrantRouteVersion {
  /** Null for versions created before route review existed. */
  versionNumber: number | null;
}

export type ListDriverGrantsResult =
  | Ready<{ grants: DriverGrantSummary[]; routeVersions: GrantableRouteVersion[] }>
  | AccessUnavailable;

export type RevokeGrantResult = StaffOpResult<"not_found">;

// MARK: staffInvitations:create (action), :list, :revoke, :redeem (docs/12 §1)

/** Staff invitations are single use and last from one hour to 7 days. */
export const MAX_STAFF_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type CreateStaffInvitationResult =
  | {
      schemaVersion: typeof SCHEMA_VERSION;
      status: "created";
      serverNowMs: number;
      invitationId: string;
      /** Shown once; only its hash is stored. */
      token: string;
      expiresAtMs: number;
    }
  | {
      schemaVersion: typeof SCHEMA_VERSION;
      status: "refused";
      serverNowMs: number;
      code: "invalid_name" | "invalid_ttl";
      message: string;
    }
  | AccessUnavailable;

export interface StaffInvitationSummary {
  invitationId: string;
  /** The name the new staff account gets. */
  displayName: string;
  issuedAtMs: number;
  issuedByName: string | null;
  expiresAtMs: number;
  revoked: boolean;
  usedAtMs: number | null;
}

export type ListStaffInvitationsResult = Ready<{ invitations: StaffInvitationSummary[] }> | AccessUnavailable;

export type RevokeStaffInvitationResult = StaffOpResult<"not_found">;

/**
 * Redeeming by a signed-in person whose identity is not linked to anyone.
 * Unknown, malformed, expired, used, revoked and wrong-purpose codes all
 * answer `invalid_code`, so the answer reveals nothing about the code.
 * A retry by the person who already redeemed it answers `joined` again while
 * their staff access remains active; inactive accounts are denied.
 */
export type RedeemStaffInvitationResult =
  | { schemaVersion: typeof SCHEMA_VERSION; status: "joined"; serverNowMs: number; displayName: string }
  | {
      schemaVersion: typeof SCHEMA_VERSION;
      status: "refused";
      serverNowMs: number;
      code: "invalid_code" | "already_linked" | "identity_unverified";
      message: string;
    }
  | AccessUnavailable;

// MARK: staffAccess:list, :set (staff web only)

export const STAFF_ACCESS_REFUSAL_CODES = [
  "invalid_request", "request_id_conflict", "not_found", "reason_required",
  "confirmation_required", "last_active_staff", "already_in_state",
] as const;
export type StaffAccessRefusalCode = (typeof STAFF_ACCESS_REFUSAL_CODES)[number];
export type SetStaffAccessResult = StaffOpResult<StaffAccessRefusalCode>;

export interface StaffAccessMember {
  userId: string;
  displayName: string;
  access: "active" | "inactive";
  /** Every active staff member has the same V1 administrative capability. */
  capability: "all_staff_operations";
  isCurrentUser: boolean;
  lastChange: null | {
    access: "active" | "inactive";
    actorName: string | null;
    atMs: number;
    reason: string | null;
    source: "staff_web";
  };
}

export type ListStaffAccessResult = Ready<{ members: StaffAccessMember[] }> | AccessUnavailable;
