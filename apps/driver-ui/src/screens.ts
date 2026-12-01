import type { CapabilitiesPart, Observed } from "./snapshot.js";
import { serviceAnswering } from "./snapshot.js";

/**
 * Which screen to show, from authoritative device state (docs/05 §3-4).
 * The driver can ask for a screen; the device state decides whether they
 * get it. A hidden button is not access control: the device service
 * enforces the same rules on every request.
 */
export type ScreenId =
  | "D26" // staff-approved shift setup
  | "D01" // startup and self-check
  | "D04" // driver unlock
  | "D05" // driver dashboard
  | "D06" // route library (drafts on this device)
  | "D07" // record a new route
  | "D08" // recording a route
  | "D09" // add or edit a stop
  | "D10" // review recorded route (submit for review)
  | "D11" // route awaiting approval (and the decision)
  | "D12" // start-trip preflight
  | "D13" // driving view (read-only)
  | "D14" // stopped at a bus stop
  | "D15" // route enrollment QR ("Join this route")
  | "D16" // trip check-in QR ("Check in for this trip")
  | "D17" // student roster
  | "D18" // student detail, seat and note, remove from route
  | "D19" // attendance correction
  | "D20" // report a delay or issue
  | "D21" // GPS and device diagnostics
  | "D22" // offline bus operation
  | "D23" // end-trip confirmation
  | "D25" // read-only approved route preparation
  | "D24"; // trip summary

/** The four original dashboard actions, in their original order and wording. */
export const ACTIONS = [
  { id: "showQr", label: "Show QR Code" },
  { id: "recordRoute", label: "Record Route" },
  { id: "startRoute", label: "Start Route" },
  { id: "showStudents", label: "Show Students" },
] as const;

export type ActionId = (typeof ACTIONS)[number]["id"];

export interface Availability {
  enabled: boolean;
  /** Why it is unavailable, in words a driver can act on. */
  reason: string | null;
}

/** Screens that stay reachable while the bus may be moving: short and read-only. */
const MOVING_ALLOWED: ReadonlySet<ScreenId> = new Set(["D08", "D13", "D22"]);
/** Screens that need an unlocked driver. */
/** QR codes, the roster, the stop and delay reports: an unlocked driver, parked, during the active run. */
export const STUDENT_SCREENS: ReadonlySet<ScreenId> = new Set(["D14", "D15", "D16", "D17", "D18", "D19", "D20"]);
const NEEDS_DRIVER: ReadonlySet<ScreenId> = new Set(["D06", "D07", "D08", "D09", "D10", "D11", "D12", "D23", "D24", "D25", ...STUDENT_SCREENS]);
/** Screens that change a draft: parked only. D08 itself is fine while moving (read-only). */
const NEEDS_PARKED: ReadonlySet<ScreenId> = new Set(["D07", "D09", "D12", "D23", "D25", ...STUDENT_SCREENS]);

export function runActive(o: Observed): boolean {
  return o.snapshot?.run?.state === "active";
}

/** Parked only when the service says so. Missing motion data is never parked. */
export function parked(o: Observed): boolean {
  return serviceAnswering(o) && o.snapshot?.motion?.parked === true;
}

export function recordingActive(o: Observed): boolean {
  return o.snapshot?.recording?.status === "recording";
}

export function driverUnlocked(o: Observed): boolean {
  return o.snapshot?.session?.unlocked === true;
}

/**
 * A locked driver on a stopped (not moving) bus during an active run may
 * unlock. Without this, a lock or a service restart mid-run left the bus
 * stuck on the driving view: parking needs an unlocked driver, and unlocking
 * was only offered once parked. Never while moving or with motion unknown.
 */
export function unlockOfferedWhileStopped(o: Observed): boolean {
  return (
    serviceAnswering(o) &&
    runActive(o) &&
    !parked(o) &&
    !driverUnlocked(o) &&
    o.snapshot?.motion?.state === "stopped" &&
    stoppedFromFreshFix(o)
  );
}

/**
 * Checked again when the PIN is submitted, not only when the screen was
 * drawn: freshness can lapse between render and tap. Outside an unparked
 * run, unlocking is allowed as before (the device enforces the same rule).
 */
export function unlockSubmitAllowed(o: Observed): boolean {
  if (!runActive(o) || parked(o)) return true;
  return unlockOfferedWhileStopped(o);
}

/** The device's own GPS freshness limit (status.py GPS_FRESH_S). */
export const UNLOCK_FIX_FRESH_MS = 5_000;

/**
 * "Stopped" only counts while the fix behind it is fresh now: its age when the
 * snapshot was made plus the time since. A stalled poll must not keep PIN
 * entry open on a bus that may have started moving.
 */
function stoppedFromFreshFix(o: Observed): boolean {
  const gps = o.snapshot?.gps;
  if (gps?.status !== "valid" || gps.lastValidFixAgeMs == null || o.elapsedMs == null) return false;
  return gps.lastValidFixAgeMs + o.elapsedMs <= UNLOCK_FIX_FRESH_MS;
}

export function selectScreen(o: Observed, requested: ScreenId | null): ScreenId {
  if (!serviceAnswering(o)) return "D01";
  if (runActive(o) && !parked(o)) {
    if (requested === "D04" && unlockOfferedWhileStopped(o)) return "D04";
    return requested !== null && MOVING_ALLOWED.has(requested) && requested !== "D08" ? requested : "D13";
  }
  if (recordingActive(o) && !parked(o)) {
    // Recording keeps sampling while driving; the view is read-only.
    return requested === "D22" ? "D22" : "D08";
  }
  if (requested === "D26" && (runActive(o) || recordingActive(o) || o.snapshot?.motion?.state === "moving" || o.snapshot?.capabilities?.manageShift?.available !== true)) return "D05";
  if (requested === null || requested === "D01" || requested === "D13") return "D05";
  if (NEEDS_DRIVER.has(requested) && !driverUnlocked(o)) return "D04";
  if (NEEDS_PARKED.has(requested) && !parked(o)) return recordingActive(o) ? "D08" : "D05";
  if (STUDENT_SCREENS.has(requested) && requested !== "D15" && !runActive(o)) return "D05";
  if (requested === "D07" && recordingActive(o)) return "D08";
  if ((requested === "D25" || (requested === "D15" && !runActive(o))) && o.snapshot?.capabilities?.prepareRoute?.available !== true) return "D05";
  if (requested === "D25" && runActive(o)) return "D05";
  if (requested === "D12" && runActive(o)) return "D05";
  if (requested === "D23" && !runActive(o)) return o.snapshot?.lastEndedRun ? "D24" : "D05";
  return requested;
}

/** Why a draft-changing control is unavailable right now, or null if it can be used. */
export function editBlocked(o: Observed): string | null {
  if (!serviceAnswering(o)) return "The device service is not answering.";
  if (!driverUnlocked(o)) return "Unlock with your driver PIN first.";
  if (!parked(o)) return "Stop safely and confirm the bus is parked.";
  return null;
}

const UNSUPPORTED = "This device software does not support it yet.";

function capability(caps: CapabilitiesPart | undefined, id: ActionId): Availability {
  const c = caps?.[id];
  if (c?.available === true) return { enabled: true, reason: null };
  return { enabled: false, reason: c?.reason ?? UNSUPPORTED };
}

/**
 * Whether one dashboard action can be used now. Checks run in the order a
 * driver can fix them: device state, what the system supports, the run,
 * the driver's unlock, and finally the safe stop.
 */
export function actionAvailability(o: Observed, id: ActionId): Availability {
  if (!serviceAnswering(o) || o.snapshot === null) {
    return { enabled: false, reason: "The device service is not answering." };
  }
  const s = o.snapshot;
  const cap = capability(s.capabilities, id);
  if (!cap.enabled) return cap;
  const active = runActive(o);
  if (id === "startRoute" && active) return { enabled: false, reason: "A run is already active." };
  if (id === "recordRoute" && active) return { enabled: false, reason: "End the active run before recording a route." };
  if (s.session?.unlocked !== true) return { enabled: false, reason: "Unlock with your driver PIN first." };
  // A recording in progress can be reopened without parking: its view is read-only while moving.
  if (id === "recordRoute" && recordingActive(o)) return { enabled: true, reason: null };
  if (!parked(o)) return { enabled: false, reason: "Stop safely and confirm the bus is parked." };
  return { enabled: true, reason: null };
}
