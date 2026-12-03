/**
 * Paged staff inventories (docs/08 §11, docs/12 §3): devices, drivers and
 * each driver's current grants, a bounded page at a time, with server-side
 * name search. Staff web ↔ backend only. A page is never a total: its size
 * says nothing about how many records exist, and `nextCursor` only says
 * whether more follow.
 */
import type { InvitationSummary } from "./enrollment.js";
import type { SCHEMA_VERSION } from "./index.js";
import type { DeviceSummary, DriverGrantSummary, DriverSummary, GrantableRouteVersion, RouteDirection, StaffInvitationSummary } from "./staff.js";
import type { AccessUnavailable } from "./tracking.js";

type Ready<T> = { schemaVersion: typeof SCHEMA_VERSION; status: "ready"; serverNowMs: number } & T;

/** Records on one devices or drivers page. */
export const STAFF_INVENTORY_PAGE_SIZE = 25;

/** Longest inventory search text: the longest device or person name. */
export const MAX_INVENTORY_SEARCH_LENGTH = 80;

/** Most search terms a server search index accepts in one search. */
export const MAX_INVENTORY_SEARCH_TERMS = 16;

/**
 * Search terms as the server's search index splits them: runs of letters and
 * digits. Punctuation separates terms, so "Pi-12" is two.
 */
export function countSearchTerms(text: string): number {
  return text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
}

/**
 * Whether the server can run this search. Empty text is no search; anything
 * else needs 1 to 16 terms and at most 80 characters after trimming.
 */
export function inventorySearchRunnable(text: string): boolean {
  const term = text.trim();
  if (term === "") return true;
  const terms = countSearchTerms(term);
  return term.length <= MAX_INVENTORY_SEARCH_LENGTH && terms >= 1 && terms <= MAX_INVENTORY_SEARCH_TERMS;
}

/** A search the server cannot run: answered, never thrown, so a retry is not the fix. */
export type InventorySearchRefused = {
  schemaVersion: typeof SCHEMA_VERSION;
  status: "refused";
  serverNowMs: number;
  code: "invalid_search";
  message: string;
};

/**
 * The older unpaged staff reads (`fleet:listDevices`, `fleet:listDrivers`,
 * `driverGrants:listForStaff`) stop at this many records. They remain for
 * staff pages that are already open and for choice lists; a list of this
 * length may be incomplete.
 */
export const STAFF_SNAPSHOT_LIMIT = 500;

/** Which device name a search matches: the internal device name or the bus name families see. */
export const DEVICE_SEARCH_FIELDS = ["label", "busLabel"] as const;
export type DeviceSearchField = (typeof DEVICE_SEARCH_FIELDS)[number];

/**
 * `fleet:pageDevices`. Without `text`, devices in device-name order; with
 * `text`, devices whose `field` matches it, closest match first. `nextCursor`
 * continues the same listing and is null on its last page.
 */
export type DevicePageResult = Ready<{ devices: DeviceSummary[]; nextCursor: string | null }> | InventorySearchRefused | AccessUnavailable;

/**
 * A grant in a paged staff read. Route names are read within a bound (each
 * route version document carries its recorded path), so `moreRouteVersions`
 * counts the route versions the grant names beyond those in `routeVersions`;
 * absent when all are listed. A finishing trip's route name is read before
 * any grant's; if even that bound is spent, `finishingTrip.routeLabelOmitted`
 * is true and `routeLabel` is null: the name was not read, not unknown.
 */
export interface InventoryGrantSummary extends DriverGrantSummary {
  moreRouteVersions?: number;
  finishingTrip?: DriverGrantSummary["finishingTrip"] & { routeLabelOmitted?: boolean };
}

/**
 * One driver's current grants from a lookup scoped to that driver: not
 * revoked and not expired, plus any expired grant that can still end the trip
 * it started (narrow completion, docs/08 §6), soonest expiry first. `complete`
 * is false when the driver has more current grants than a row lists, or more
 * recently expired grants than one check covers; an empty list then proves
 * nothing.
 */
export interface DriverCurrentGrants {
  grants: InventoryGrantSummary[];
  complete: boolean;
}

export interface DriverInventoryRow extends DriverSummary {
  currentGrants: DriverCurrentGrants;
}

/**
 * `fleet:pageDrivers`. Without `text`, drivers in name order; with `text`,
 * drivers whose name matches it, closest match first.
 */
export type DriverPageResult = Ready<{ drivers: DriverInventoryRow[]; nextCursor: string | null }> | InventorySearchRefused | AccessUnavailable;

/**
 * `driverGrants:forDriver`: one driver's unexpired grants, latest expiry
 * first, a page at a time. The first page (no cursor) also lists expired
 * grants that can still end their trip. `finishingComplete`, on every page,
 * is false when the driver has more recently expired grants than one check
 * covers, so one that can still end its trip may be missing. The driver has
 * no current grant exactly when the first page is empty, `nextCursor` is null
 * and `finishingComplete` is true. `not_found` when the ID is not a driver.
 */
export type DriverGrantsResult =
  | Ready<{ driver: DriverSummary; grants: InventoryGrantSummary[]; nextCursor: string | null; finishingComplete: boolean }>
  | { schemaVersion: typeof SCHEMA_VERSION; status: "not_found"; serverNowMs: number }
  | AccessUnavailable;

/**
 * `driverGrants:routeChoices`: the route versions a new grant or shift may
 * name. `complete` is false when a route list stopped at its bound.
 */
export type GrantRouteChoicesResult = Ready<{ routeVersions: GrantableRouteVersion[]; complete: boolean }> | AccessUnavailable;

// MARK: Invitations (docs/08 §9, §11)

/** The family invitation kinds staff list: route enrollment codes and single-use guardian codes. */
export const INVITATION_LIST_PURPOSES = ["route_enrollment", "guardian_link"] as const;
export type InvitationListPurpose = (typeof INVITATION_LIST_PURPOSES)[number];

/** Routes or students on one page of matches for an invitation search. */
export const INVITATION_SCOPE_PAGE_SIZE = 10;

/** Approved routes and guardians listed per student; `more` says when a student has others. */
export const STUDENT_IDENTITY_LIMIT = 3;

/** Other records with exactly the same name read per student; past this the count is a lower bound. */
export const NAMESAKE_LIMIT = 10;

/** Crockford base32: no I, L, O or U, so a reference reads back without confusion. */
const REFERENCE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A student record's short reference, such as `7K2-QX9`: the same one on the
 * staff Students page and on invitation lists, so staff can check one against
 * the other. Derived from the record ID (32-bit FNV-1a, 30 bits shown), so it
 * never changes. Changing this function would relabel every record.
 */
export function studentRecordReference(studentId: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < studentId.length; i++) {
    hash ^= studentId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  let reference = "";
  for (let i = 0; i < 6; i++) {
    reference += REFERENCE_ALPHABET[hash & 31];
    hash >>>= 5;
  }
  return `${reference.slice(0, 3)}-${reference.slice(3)}`;
}

/**
 * How staff tell students apart, from what the staff Students page already
 * shows and nothing more: the full record ID and its short reference,
 * approved routes and stops, approved guardians' names, and whether the
 * student has their own account. `routeLabel` is null when the stop's route
 * version is no longer any route's current one; `stopLabel` is null when the
 * stop was not read because the answer's stop-label byte budget was spent
 * (stops carry free-text instructions).
 */
export interface StudentIdentity {
  /** The full record ID: unique, so staff can always check the exact record. */
  studentId: string;
  /** `studentRecordReference(studentId)`: short, for scanning a list. */
  reference: string;
  routes: { routeLabel: string | null; stopLabel: string | null }[];
  guardians: string[];
  hasOwnAccount: boolean;
  more: boolean;
  /** Other records named exactly the same, wherever they fall in a list: at most `NAMESAKE_LIMIT + 1`. */
  namesakes: number;
  /** False when not every record with this name was read: `namesakes` and `lookalikes` are then lower bounds. */
  namesakesComplete: boolean;
  /** Of those, how many look alike: the same approved stops, the same approved guardians and the same own-account status. Advice only. */
  lookalikes: number;
}

/** A route (route invitations) or a student (guardian invitations) whose invitations staff can list. */
export interface InvitationScope {
  scopeId: string;
  label: string;
  /** The route's direction; null for a student. */
  direction: RouteDirection | null;
  /** For a student, how to tell them from others with the same name. */
  student?: StudentIdentity;
}

/**
 * `enrollment:invitationScopes`: routes (route invitations) or students
 * (guardian invitations) whose name matches `text`, closest match first, a
 * page at a time; `nextCursor` continues the same matches.
 */
export type InvitationScopesResult =
  | Ready<{ scopes: InvitationScope[]; nextCursor: string | null }>
  | InventorySearchRefused
  | AccessUnavailable;

/** An invitation in a paged staff read, with what tells its route or student apart from others of the same name. */
export interface InvitationListRow extends InvitationSummary {
  routeDirection?: RouteDirection | null;
  student?: StudentIdentity;
}

/**
 * `enrollment:pageInvitations`: one kind of invitation, newest first, a page
 * at a time; with `scopeId`, only that route's or student's. `not_found` when
 * the scope is not a route (route invitations) or a student (guardian ones).
 */
export type InvitationPageResult =
  | Ready<{ invitations: InvitationListRow[]; nextCursor: string | null }>
  | { schemaVersion: typeof SCHEMA_VERSION; status: "not_found"; serverNowMs: number }
  | AccessUnavailable;

/**
 * `staffInvitations:page`: staff invitations, newest first, or with `text`
 * those whose name matches, closest match first.
 */
export type StaffInvitationPageResult =
  | Ready<{ invitations: StaffInvitationSummary[]; nextCursor: string | null }>
  | InventorySearchRefused
  | AccessUnavailable;
