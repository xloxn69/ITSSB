import {
  type DeviceSummary,
  type DriverGrantSummary,
  type DriverSummary,
  type GrantableRouteVersion,
  INVITATION_SCOPE_PAGE_SIZE,
  type InvitationSummary,
  STAFF_INVENTORY_PAGE_SIZE,
  type StaffInvitationSummary,
} from "@itssb/contracts";
import type { StaffQueryName, StaffSource } from "../staff/source";

/**
 * Development and browser-test fixtures only. Answers the paged staff
 * inventory reads (docs/08 §11) from a fixture's older snapshot reads, so
 * fixtures written for those keep working: offset cursors, the server's name
 * order, and its search rule (some search word starts a word of the name,
 * ignoring case). A snapshot that is not ready (denied, loading, failed)
 * passes through unchanged.
 */
export function withPagedInventory(base: StaffSource): StaffSource {
  return {
    ...base,
    watch(name, args, onValue, onError) {
      switch (name) {
        case "fleet:pageDevices":
          return combine(base, ["fleet:listDevices"], onValue, onError, (fleet) => {
            const field = args.field === "busLabel" ? "busLabel" : "label";
            const devices = (fleet.devices as DeviceSummary[]).toSorted((a, b) => byName(a.label, b.label))
              .filter((d) => matches(args.text, d[field]));
            return { ...fleet, ...page(devices, args.cursor, "devices") };
          });
        case "fleet:pageDrivers":
          return combine(base, ["fleet:listDrivers", "driverGrants:listForStaff"], onValue, onError, (roster, granted) => {
            const grants = granted.grants as DriverGrantSummary[];
            const drivers = (roster.drivers as DriverSummary[]).toSorted((a, b) => byName(a.displayName, b.displayName))
              .filter((d) => matches(args.text, d.displayName))
              .map((d) => {
                const own = grants.filter((g) => g.driverUserId === d.userId).toSorted((a, b) => a.expiresAtMs - b.expiresAtMs);
                return { ...d, currentGrants: { grants: own.slice(0, 3), complete: own.length <= 3 } };
              });
            return { ...roster, ...page(drivers, args.cursor, "drivers") };
          });
        case "driverGrants:forDriver":
          return combine(base, ["fleet:listDrivers", "driverGrants:listForStaff"], onValue, onError, (roster, granted) => {
            const driver = (roster.drivers as DriverSummary[]).find((d) => d.userId === args.driverUserId);
            if (!driver) return { schemaVersion: 1, status: "not_found", serverNowMs: roster.serverNowMs };
            const own = (granted.grants as DriverGrantSummary[]).filter((g) => g.driverUserId === driver.userId)
              .toSorted((a, b) => b.expiresAtMs - a.expiresAtMs);
            return { ...granted, routeVersions: undefined, driver, ...page(own, args.cursor, "grants"), finishingComplete: true };
          });
        case "driverGrants:routeChoices":
          return combine(base, ["driverGrants:listForStaff"], onValue, onError, (granted) => ({
            schemaVersion: 1, status: "ready", serverNowMs: granted.serverNowMs,
            routeVersions: granted.routeVersions as GrantableRouteVersion[], complete: true,
          }));
        // Invitations: a fixture's invitations carry labels, not route or student IDs, so the label stands in as the scope.
        case "enrollment:invitationScopes":
          return combine(base, ["enrollment:listInvitations"], onValue, onError, (listed) => {
            const labels = (listed.invitations as InvitationSummary[]).filter((i) => i.purpose === args.purpose)
              .map((i) => i.routeLabel ?? i.studentDisplayName ?? "").filter((label) => label && matches(args.text, label));
            const scopes = [...new Set(labels)].map((label) => ({ scopeId: label, label, direction: null }));
            return { ...listed, invitations: undefined, ...page(scopes, args.cursor, "scopes", INVITATION_SCOPE_PAGE_SIZE) };
          });
        case "enrollment:pageInvitations":
          return combine(base, ["enrollment:listInvitations"], onValue, onError, (listed) => {
            const own = (listed.invitations as InvitationSummary[]).filter((i) => i.purpose === args.purpose);
            const scoped = args.scopeId ? own.filter((i) => (i.routeLabel ?? i.studentDisplayName) === args.scopeId) : own;
            if (args.scopeId && scoped.length === 0) return { schemaVersion: 1, status: "not_found", serverNowMs: listed.serverNowMs };
            return { ...listed, ...page(scoped, args.cursor, "invitations") };
          });
        case "staffInvitations:page":
          return combine(base, ["staffInvitations:list"], onValue, onError, (listed) => ({
            ...listed,
            ...page((listed.invitations as StaffInvitationSummary[]).filter((i) => matches(args.text, i.displayName)), args.cursor, "invitations"),
          }));
        default:
          return base.watch(name, args, onValue, onError);
      }
    },
  };
}

type Envelope = Record<string, unknown> & { status?: unknown; serverNowMs?: unknown };

/** Watches each snapshot; answers once all are in, passing the first one that isn't ready through. */
function combine(
  base: StaffSource,
  names: StaffQueryName[],
  onValue: (raw: unknown) => void,
  onError: (error: unknown) => void,
  answer: (...ready: Envelope[]) => unknown,
) {
  const latest: (Envelope | undefined)[] = names.map(() => undefined);
  const emit = () => {
    if (latest.some((raw) => raw === undefined)) return;
    const notReady = latest.find((raw) => raw?.status !== "ready");
    onValue(notReady ?? answer(...(latest as Envelope[])));
  };
  const stops = names.map((name, i) => base.watch(name, {}, (raw) => {
    latest[i] = raw as Envelope;
    emit();
  }, onError));
  return () => { for (const stop of stops) stop(); };
}

/** Index order on the server compares names as stored, code unit by code unit. */
function byName(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function matches(text: string | undefined, name: string | null | undefined) {
  const terms = (text ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const words = (name ?? "").toLowerCase().split(/\s+/);
  return name !== null && name !== undefined && terms.some((term) => words.some((word) => word.startsWith(term)));
}

function page<T>(rows: T[], cursor: string | undefined, key: string, size = STAFF_INVENTORY_PAGE_SIZE) {
  const offset = Number(cursor ?? 0);
  const end = offset + size;
  return { [key]: rows.slice(offset, end), nextCursor: end < rows.length ? String(end) : null };
}
