import type { StartedTripIdentity } from "@itssb/contracts";

/**
 * The device service's local snapshot (`GET /health`, docs/04 §12; the
 * field table is in apps/device/README.md). This is a local API between the
 * Pi service and its own screen, not a cloud contract, so it lives here and
 * not in @itssb/contracts.
 *
 * Every field the screen reads is optional or nullable on purpose: an older
 * or newer device service may omit it, and a missing field must render as
 * "unknown", never as a healthy default.
 */

export type GpsStatus = "valid" | "no_fix" | "receiver_missing" | "unknown";
export type NetworkStatus = "unknown" | "online" | "offline";
export type RunState = "scheduled" | "active" | "completed" | "cancelled";

export interface GpsPart {
  status: GpsStatus;
  gpsd: "connecting" | "connected" | "unreachable";
  gpsdError?: string | null;
  receivers?: number | null;
  lastReportAgeMs?: number | null;
  lastValidFixCapturedAtMs?: number | null;
  lastValidFixAgeMs?: number | null;
  lastValidFixMode?: number | null;
  lastRejectReason?: string | null;
}

export interface LinkPart {
  status: string;
  detail?: string | null;
  lastCheckedAtMs?: number | null;
}

export interface NetworkPart extends LinkPart {
  status: NetworkStatus;
  lastOnlineAtMs?: number | null;
}

export interface BackendPart extends LinkPart {
  httpStatus?: number | null;
  lastOkAtMs?: number | null;
}

export interface OutboxPart {
  pending: number | null;
  acknowledged?: number | null;
  rejected?: number | null;
  oldestPendingCapturedAtMs?: number | null;
}

export interface RunPart {
  runId: string;
  state: RunState;
  nextRunSequence?: number;
  tripIdentity?: StartedTripIdentity;
}

export type StorageLevel = "unknown" | "ok" | "warning" | "critical";

/** Free space and queue depth against their limits (device storage.py, docs/04 §8). */
export interface StoragePart {
  level: StorageLevel;
  /** "reduced" while critical: one position per `reducedIntervalS`. */
  recording: "normal" | "reduced";
  reducedIntervalS: number;
  disk: { level: StorageLevel; freeBytes: number | null; totalBytes?: number | null; warnFreeBytes: number; criticalFreeBytes: number; error?: string | null };
  queue: { level: StorageLevel; pending: number | null; warnPending: number; criticalPending: number };
}

/** Telemetry upload attempts since the device software started (docs/13 §10). */
export interface UploadPart {
  consecutiveFailures: number;
  retriesSinceStart: number;
  /** An exception class name or `http_NNN`; kept after recovery. */
  lastErrorClass: string | null;
  lastErrorAtMs: number | null;
}

/** Read when the snapshot was made; null = this device cannot measure it. */
export interface SystemPart {
  processRssBytes: number | null;
  memAvailableBytes: number | null;
  cpuTemperatureC: number | null;
  databaseBytes: number | null;
}

export interface RecorderPart {
  lastRecordedAtMs?: number | null;
  observationsThisBoot?: number;
  fault?: string | null;
  faultSinceMs?: number | null;
}

/**
 * Motion as the service judges it. `parked` is true only when the driver
 * confirmed a safe stop AND a current fix does not contradict it (docs/05 §3).
 * GPS speed alone never sets it, and unknown motion keeps it false.
 */
export interface MotionPart {
  state: "moving" | "stopped" | "unknown";
  parked: boolean;
  parkedSinceMs?: number | null;
}

export interface SessionPart {
  driverId?: string;
  unlocked: boolean;
  driverName?: string | null;
  /** Managed shift end (school server time), shown as a clock time. */
  shiftEndsAtMs?: number | null;
  /** Time left on the managed shift by the device's monotonic clock when the snapshot was made. */
  shiftRemainingMs?: number;
}

/** What this device software and its server connection can do today. */
export interface Capability {
  available: boolean;
  reason?: string | null;
}

export interface CapabilitiesPart {
  manageShift?: Capability;
  prepareRoute?: { available: boolean; reason?: string | null };
  recordRoute?: Capability;
  startRoute?: Capability;
  showQr?: Capability;
  showStudents?: Capability;
  submitRoute?: Capability;
  reviseRoute?: Capability;
  reportDelay?: Capability;
  /**
   * The active trip outlived the managed shift that started it (docs/08 §6).
   * `available`: the driver can end only that trip with the shift PIN while
   * stopped; otherwise `reason` says who must act.
   */
  endAfterShift?: {
    available: boolean; reason?: string | null; runId: string; driverName?: string | null; shiftEndedAtMs?: number | null;
    /**
     * The shift was withdrawn: only the end already saved on this bus may be sent again, to learn
     * whether the school accepted it. Nothing new is built, and it still needs the shift PIN.
     */
    resendOnly?: boolean;
    /**
     * The latest end saved for this still-active trip; absent until one is saved. `pending`: not
     * sent yet (`sent: false`) or no answer yet (the same end goes again); `rejected`: refused
     * (`message` says what to do). An accepted end completes the trip, so it never shows here.
     * `attempts` counts every send for this trip and never goes down.
     */
    end?: { status: "pending" | "rejected"; code?: string | null; message?: string; sent?: boolean; attempts?: number };
    /**
     * Ends for this trip the bus refused before sending anything (the bus moved or its fix went
     * stale): never a send, never a school answer. `count` never goes down; `latest` while no end
     * has been sent since, so it is the trip's latest end outcome.
     */
    notSent?: { count: number; latest: boolean; message?: string };
  };
}

/**
 * Where a draft is in review (docs/08 §7.1). Only the school server's answer
 * moves a draft past `pending`: `submitted` means the server accepted it and
 * staff have not decided; `refused` means the server refused the upload.
 */
export type DraftSubmission = "not_submitted" | "pending" | "refused" | "submitted" | "approved" | "rejected" | "unknown";

export interface SubmissionDetail {
  requestId: string;
  /** When Submit was pressed, on the device clock. */
  queuedAtMs: number;
  attempts: number;
  /** Why a pending upload keeps waiting, when the server said so. */
  waitingReason: string | null;
  code: string | null;
  /** Why the server refused the upload, in driver words. */
  problem: string | null;
  /** Staff's reason for a rejection. */
  decisionReason: string | null;
  reviewedAtMs: number | null;
  /** When this device last read the review status from the server. */
  reviewCheckedAtMs: number | null;
}

/** A route draft on this device and its review state. */
export interface DraftSummary {
  draftId: string;
  name: string;
  direction: "to_school" | "from_school";
  status: "recording" | "finished";
  submission: DraftSubmission;
  /** Absent on device software older than draft submission. */
  submissionDetail?: SubmissionDetail | null;
  /** Local lineage only; capture timestamps still describe the original observations. */
  revision?: { sourceDraftId: string; createdAtMs: number; decisionReason: string | null } | null;
  startedAtMs: number;
  finishedAtMs: number | null;
  pointCount: number;
  gapCount: number;
  lastPointCapturedAtMs: number | null;
  stopCount: number;
}

export interface DraftStop {
  stopId: string;
  position: number;
  name: string;
  latitude: number;
  longitude: number;
  capturedAtMs: number;
}

export interface PathPoint {
  capturedAtMs: number;
  latitude: number;
  longitude: number;
  gapBefore: boolean;
}

export interface DraftDetail extends DraftSummary {
  stops: DraftStop[];
  path: PathPoint[];
}

export interface DeviceSnapshot {
  schemaVersion: number;
  generatedAtMs: number;
  process: {
    version: string;
    bootId: string;
    startedAtMs?: number;
    uptimeS: number;
    /** development | staging | production; absent on older device software. */
    environment?: string;
    /** Installed release (RELEASE.json), null for a checkout; absent on older device software. */
    release?: { version: string; sourceRevision: string | null } | null;
  };
  /** Local kiosk guidance only; absent on older service versions. */
  operatingHelp?: { busLabel: string | null; officeContact: string | null };
  gps: GpsPart;
  network: NetworkPart;
  backend: BackendPart;
  outbox: OutboxPart;
  run: RunPart | null;
  recorder?: RecorderPart;
  /** Absent on older device software. */
  upload?: UploadPart;
  /** Absent on older device software. */
  system?: SystemPart;
  /** Absent on older device software: no claim about space is made. */
  storage?: StoragePart;
  /** Absent on device software that does not report motion: treated as unknown. */
  motion?: MotionPart;
  /** Absent on device software without driver unlock: treated as locked. */
  session?: SessionPart;
  /** Absent: every action is unavailable. */
  capabilities?: CapabilitiesPart;
  /** The draft being recorded, shown only to an unlocked driver. */
  recording?: DraftSummary | null;
  /** An online start still waiting for the server's answer, and the last outcome. */
  runStart?: { pending: boolean; routeVersionId: string | null; lastStatus: string | null; lastCode: string | null };
  /** The most recently ended run and whether the server has its end. */
  lastEndedRun?: EndedRun | null;
  /** Waiting and recently rejected student changes; null while locked. Absent on older software. */
  studentChanges?: import("./students.js").StudentChanges | null;
  /** This driver's recent delay reports and their sync state; null while locked. Absent on older software. */
  runReports?: import("./stopViews.js").RunReport[] | null;
  /** The current trip's persisted closeout counts, provided only on request. */
  tripCloseout?: TripCloseout;
}

export interface PositionCounts {
  positionsRecorded: number;
  positionsWaiting: number;
  /** Absent on older device software. */
  positionsAccepted?: number;
  positionsRejected?: number;
}

export interface TripDeliveryCounts {
  waiting: number;
  refused: number;
}

export interface TripCloseout {
  runId: string;
  positions: PositionCounts;
  studentChanges: TripDeliveryCounts | null;
  reports: TripDeliveryCounts;
}

export interface EndedRun extends PositionCounts {
  runId: string;
  tripIdentity?: StartedTripIdentity;
  /** `school`: staff cancelled the run and the Pi ended it (docs/13 D14). Absent on older device software: the driver ended it. */
  endedBy?: "driver" | "school";
  /** For `school`: when staff cancelled it (null if the server gave no time), and when this bus heard. */
  cancelledAtMs?: number | null;
  cancelNotedAtMs?: number;
  /** For `school`: the driver also ended it on the bus at this time, before hearing (that end was refused). */
  driverEndedAtMs?: number;
  endedAtMs: number;
  /** `not_needed`: cancelled by the school, so there is no end to send. */
  endSync: "pending" | "accepted" | "rejected" | "not_needed";
  endError: string | null;
  endAttempts: number;
}

/**
 * What the screen knows right now: the last snapshot it received, when it
 * received it (this page's monotonic clock), and whether the latest poll
 * failed. `elapsedMs` is how long ago the snapshot arrived, so every age
 * keeps counting up between polls instead of freezing.
 */
export interface Observed {
  snapshot: DeviceSnapshot | null;
  /** Milliseconds since `snapshot` arrived; null before the first one. */
  elapsedMs: number | null;
  /** The latest poll failed (service down, timeout, bad response). */
  pollFailed: boolean;
}

/** No answer for this long means the service is not answering, whatever the last snapshot said. */
export const SERVICE_SILENT_MS = 6_000;

export function serviceAnswering(o: Observed): boolean {
  return o.snapshot !== null && !o.pollFailed && (o.elapsedMs ?? 0) <= SERVICE_SILENT_MS;
}

/** A snapshot age advanced by the time since the snapshot arrived. */
export function ageNow(ageMs: number | null | undefined, o: Observed): number | null {
  if (ageMs === null || ageMs === undefined) return null;
  return ageMs + (o.elapsedMs ?? 0);
}

/** Age of a device-clock timestamp, measured against the snapshot's own clock. */
export function ageOfTimestamp(atMs: number | null | undefined, o: Observed): number | null {
  if (atMs === null || atMs === undefined || o.snapshot === null) return null;
  return Math.max(0, o.snapshot.generatedAtMs - atMs) + (o.elapsedMs ?? 0);
}
