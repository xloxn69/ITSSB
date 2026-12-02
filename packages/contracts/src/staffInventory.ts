/**
 * Paged staff inventories (docs/08 §11, docs/12 §3): devices, drivers and
 * each driver's current grants, a bounded page at a time, with server-side
 * name search. Staff web ↔ backend only. A page is never a total: its size
 * says nothing about how many records exist, and `nextCursor` only says
 * whether more follow.
 */
import type { SCHEMA_VERSION } from "./index.js";
import type { DeviceSummary, DriverGrantSummary, DriverSummary, GrantableRouteVersion } from "./staff.js";
import type { AccessUnavailable } from "./tracking.js";

type Ready<T> = { schemaVersion: typeof SCHEMA_VERSION; status: "ready"; serverNowMs: number } & T;

/** Records on one devices or drivers page. */
export const STAFF_INVENTORY_PAGE_SIZE = 25;

/** Longest inventory search text: the longest device or person name. */
export const MAX_INVENTORY_SEARCH_LENGTH = 80;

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
export type DevicePageResult = Ready<{ devices: DeviceSummary[]; nextCursor: string | null }> | AccessUnavailable;

/**
 * One driver's current grants from a lookup scoped to that driver: not
 * revoked and not expired, plus any expired grant that can still end the trip
 * it started (narrow completion, docs/08 §6), soonest expiry first. When
 * `complete` is false the driver has more current grants than a row lists;
 * the driver's own view (`driverGrants:forDriver`) pages through all of them.
 */
export interface DriverCurrentGrants {
  grants: DriverGrantSummary[];
  complete: boolean;
}

export interface DriverInventoryRow extends DriverSummary {
  currentGrants: DriverCurrentGrants;
}

/**
 * `fleet:pageDrivers`. Without `text`, drivers in name order; with `text`,
 * drivers whose name matches it, closest match first.
 */
export type DriverPageResult = Ready<{ drivers: DriverInventoryRow[]; nextCursor: string | null }> | AccessUnavailable;

/**
 * `driverGrants:forDriver`: one driver's current grants, latest expiry first,
 * a page at a time. The first page (no cursor) also lists expired grants that
 * can still end their trip. The driver has no current grant exactly when the
 * first page is empty and `nextCursor` is null. `not_found` when the ID is
 * not a driver.
 */
export type DriverGrantsResult =
  | Ready<{ driver: DriverSummary; grants: DriverGrantSummary[]; nextCursor: string | null }>
  | { schemaVersion: typeof SCHEMA_VERSION; status: "not_found"; serverNowMs: number }
  | AccessUnavailable;

/**
 * `driverGrants:routeChoices`: the route versions a new grant or shift may
 * name. `complete` is false when a route list stopped at its bound.
 */
export type GrantRouteChoicesResult = Ready<{ routeVersions: GrantableRouteVersion[]; complete: boolean }> | AccessUnavailable;
