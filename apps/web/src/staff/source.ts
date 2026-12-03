/**
 * Staff console data (docs/08 §11). The server decides access on every
 * call; these pages only display what it returns, including a denial.
 */
import { isCalendarDate, type AccessUnavailableReason } from "@itssb/contracts";
import type { Unsubscribe } from "../tracking/store";

export type StaffQueryName =
  | "routes:page"
  | "routes:pageDrafts"
  | "routes:list"
  | "routes:listDrafts"
  | "routes:getDraft"
  | "fleet:listDevices"
  | "fleet:listDrivers"
  | "fleet:pageDevices"
  | "fleet:pageDrivers"
  | "fleet:diagnostics"
  | "enrollment:listRequests"
  | "enrollment:pageRequests"
  | "enrollment:listInvitations"
  | "enrollment:invitationScopes"
  | "enrollment:pageInvitations"
  | "guardianLinks:listRequests"
  | "guardianLinks:pageRequests"
  | "students:list"
  | "students:page"
  | "students:search"
  | "students:get"
  | "students:assignmentOptions"
  | "students:stopChangeOptions"
  | "checkIns:recentRuns"
  | "checkIns:tripPage"
  | "checkIns:tripRouteChoices"
  | "checkIns:tripBusChoices"
  | "checkIns:runAttendance"
  | "audit:list"
  | "audit:page"
  | "fleet:listMaintenance"
  | "schoolContact:get"
  | "calendar:listDays"
  | "driverGrants:listForStaff"
  | "driverGrants:forDriver"
  | "driverGrants:routeChoices"
  | "driverSessions:forStaff"
  | "staffInvitations:list"
  | "staffInvitations:page"
  | "staffAccess:list"
  | "routeMigrations:plan"
  | "routeMigrations:scheduledRevision";

export type StaffMutationName =
  | "students:createAndAssign"
  | "students:assign"
  | "students:setFamilyLabel"
  | "students:changeStop"
  | "routes:approveDraft"
  | "routes:rejectDraft"
  | "fleet:setBusLabel"
  | "fleet:revokeDevice"
  | "enrollment:approve"
  | "enrollment:reject"
  | "enrollment:revokeInvitation"
  | "guardianLinks:approve"
  | "guardianLinks:reject"
  | "guardianLinks:revoke"
  | "routes:removeAssignment"
  | "checkIns:staffRecord"
  | "checkIns:staffCorrect"
  | "fleet:scheduleMaintenance"
  | "fleet:cancelMaintenance"
  | "runOps:cancelRun"
  | "runOps:replaceDevice"
  | "schoolContact:save"
  | "schoolContact:clear"
  | "calendar:setServiceTimezone"
  | "calendar:setDay"
  | "calendar:removeDay"
  | "fleet:addDriver"
  | "driverGrants:revokeForStaff"
  | "driverSessions:approve"
  | "staffInvitations:revoke"
  | "staffAccess:set"
  | "routeMigrations:approveRevision"
  | "routeMigrations:scheduleRevision"
  | "routeMigrations:cancelScheduledRevision";

/** One row of a structured argument, such as a route revision's stop mapping. */
export type StaffArgRecord = Record<string, string | number | null>;
export type StaffArgs = Record<string, string | number | boolean | string[] | StaffArgRecord[]>;

/** Actions create invitation codes and secrets, which need real randomness on the server. */
export type StaffActionName =
  | "enrollment:createRouteInvitation"
  | "guardianLinks:createInvitation"
  | "fleet:provisionDevice"
  | "fleet:rotateDeviceCredential"
  | "driverGrants:issueForDriver"
  | "staffInvitations:create";

export interface StaffSource {
  /** Existing uncached server-time endpoint; query timestamps alone cannot confirm expiry. */
  serverTime(): Promise<number>;
  watch(
    name: StaffQueryName,
    args: Record<string, string>,
    onValue: (raw: unknown) => void,
    onError: (error: unknown) => void,
  ): Unsubscribe;
  mutate(name: StaffMutationName, args: StaffArgs): Promise<unknown>;
  act(name: StaffActionName, args: StaffArgs): Promise<unknown>;
  /** Whether live updates are flowing (false once a connection drops); absent means always connected, as in fixtures. */
  connection?(onChange: (connected: boolean) => void): Unsubscribe;
}

export type QueryState<T> =
  | { kind: "loading" }
  | { kind: "ready"; value: T }
  | { kind: "not_found" }
  | { kind: "access_unavailable"; reason: AccessUnavailableReason }
  | { kind: "failed" };

function availabilityValid(row: unknown): boolean {
  if (!row || typeof row !== "object") return false;
  const marker = (row as Record<string, unknown>).expectedRosterAvailable;
  return marker === undefined || typeof marker === "boolean";
}

function optionalTimestampValid(value: unknown): boolean {
  return value === undefined || (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 8.64e15);
}

/**
 * Checks a staff envelope before showing it. A malformed or unexpected
 * answer is a failure, never an empty list.
 */
export function queryState<T>(raw: unknown, name?: StaffQueryName): QueryState<T> {
  if (!raw || typeof raw !== "object") return { kind: "failed" };
  const env = raw as { schemaVersion?: unknown; status?: unknown; reason?: unknown };
  if (env.schemaVersion !== 1) return { kind: "failed" };
  if (env.status === "ready") {
    const result = raw as Record<string, unknown>;
    if (name === "checkIns:runAttendance" && (!availabilityValid(result) || !optionalTimestampValid(result.startCapturedAtMs))) {
      return { kind: "failed" };
    }
    if (name === "checkIns:tripPage" && Array.isArray(result.runs) && result.runs.some(row => {
      if (!row || typeof row !== "object") return true;
      return (row.serviceDate !== undefined && !isCalendarDate(row.serviceDate))
        || ![row.startCapturedAtMs, row.receivedAtMs].every(optionalTimestampValid);
    })) return { kind: "failed" };
    if ((name === "checkIns:recentRuns" || name === "checkIns:tripPage") && (!Array.isArray(result.runs) || !result.runs.every(availabilityValid))) {
      return { kind: "failed" };
    }
    return { kind: "ready", value: raw as T };
  }
  // A plan that does not apply (no enrolled children) is an answer, not a failure.
  if (name === "routeMigrations:plan" && env.status === "not_applicable") return { kind: "ready", value: raw as T };
  if (env.status === "not_found") return { kind: "not_found" };
  if (env.status === "access_unavailable" && (env.reason === "unauthenticated" || env.reason === "not_permitted")) {
    return { kind: "access_unavailable", reason: env.reason };
  }
  return { kind: "failed" };
}

/** What a mutation result means for the person who pressed the button. */
export type MutationOutcome =
  | { kind: "done"; message: string }
  | { kind: "refused"; message: string }
  | { kind: "access_unavailable"; reason: AccessUnavailableReason }
  | { kind: "failed"; message: string };

const DONE_STATUSES = new Set(["ok", "approved", "rejected", "revoked", "created", "accepted", "already_recorded"]);

export function mutationOutcome(raw: unknown, doneMessage: string): MutationOutcome {
  const env = (raw ?? {}) as { schemaVersion?: unknown; status?: unknown; message?: unknown; reason?: unknown };
  if (env.schemaVersion !== 1) return { kind: "failed", message: "The server's answer couldn't be read. Nothing is assumed." };
  if (env.status === "access_unavailable" && (env.reason === "unauthenticated" || env.reason === "not_permitted")) {
    return { kind: "access_unavailable", reason: env.reason };
  }
  if (env.status === "refused") {
    return { kind: "refused", message: typeof env.message === "string" ? env.message : "The server refused this action." };
  }
  if (DONE_STATUSES.has(env.status as string)) return { kind: "done", message: doneMessage };
  return { kind: "failed", message: "The server's answer couldn't be read. Nothing is assumed." };
}

/** A credential the server just issued, or why it didn't. */
export type CredentialOutcome = { kind: "issued"; deviceId: string; deviceSecret: string } | MutationOutcome;

/**
 * Reads `fleet:provisionDevice` / `fleet:rotateDeviceCredential`. Only a
 * well-formed `issued` answer shows a secret; anything else is a refusal,
 * a denial, or a failure that assumes nothing.
 */
export function credentialOutcome(raw: unknown): CredentialOutcome {
  const env = (raw ?? {}) as { schemaVersion?: unknown; status?: unknown; deviceId?: unknown; deviceSecret?: unknown };
  if (env.schemaVersion === 1 && env.status === "issued") {
    if (typeof env.deviceId === "string" && typeof env.deviceSecret === "string" && env.deviceSecret.length >= 32) {
      return { kind: "issued", deviceId: env.deviceId, deviceSecret: env.deviceSecret };
    }
    return { kind: "failed", message: "The server's answer couldn't be read. Nothing is assumed." };
  }
  const outcome = mutationOutcome(raw, "");
  return outcome.kind === "done" ? { kind: "failed", message: "The server's answer couldn't be read. Nothing is assumed." } : outcome;
}

/** A driver operating grant the server just issued, or why it didn't. */
export type GrantOutcome =
  | {
      kind: "issued";
      grant: string;
      expiresAtMs: number;
      driverUserId: string;
      driverName: string;
      routeVersions: { routeVersionId: string; label: string }[];
    }
  | MutationOutcome;

const UNREADABLE = "The server's answer couldn't be read. Nothing is assumed.";

/**
 * Reads `driverGrants:issueForDriver`. Only a well-formed `issued` answer
 * shows a grant, and only one the Pi would accept (docs/08 §6 grant shape).
 */
export function grantOutcome(raw: unknown): GrantOutcome {
  const env = (raw ?? {}) as Record<string, unknown>;
  if (env.schemaVersion === 1 && env.status === "issued") {
    const versions = Array.isArray(env.routeVersions) ? env.routeVersions : null;
    const versionsOk =
      versions !== null &&
      versions.length > 0 &&
      versions.every(
        (x) => !!x && typeof (x as Record<string, unknown>).routeVersionId === "string" && typeof (x as Record<string, unknown>).label === "string",
      );
    if (
      typeof env.grant === "string" &&
      /^[A-Za-z0-9_-]{32,512}$/.test(env.grant) &&
      typeof env.expiresAtMs === "number" &&
      typeof env.driverUserId === "string" &&
      typeof env.driverName === "string" &&
      versionsOk
    ) {
      return {
        kind: "issued",
        grant: env.grant,
        expiresAtMs: env.expiresAtMs,
        driverUserId: env.driverUserId,
        driverName: env.driverName,
        routeVersions: (versions as { routeVersionId: string; label: string }[]).map(({ routeVersionId, label }) => ({ routeVersionId, label })),
      };
    }
    return { kind: "failed", message: UNREADABLE };
  }
  const outcome = mutationOutcome(raw, "");
  return outcome.kind === "done" ? { kind: "failed", message: UNREADABLE } : outcome;
}
