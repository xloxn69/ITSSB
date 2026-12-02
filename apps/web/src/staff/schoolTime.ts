import { isValidTimeZone } from "@itssb/contracts";

/** Every named zone this browser knows, offered by city in the school time zone picker. */
export const TIME_ZONES: readonly string[] = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];

/** The place a zone is named after: "America/New_York" reads "New York". */
export function cityOf(zone: string): string {
  return (zone.split("/").pop() ?? zone).replace(/_/g, " ");
}

/**
 * The zone an office user meant: a listed zone in any letter case, or a city
 * that names exactly one listed zone. A valid Area/Location zone the list
 * lacks (an older or newer name) is kept as typed. Abbreviations and offsets
 * ("EST", "UTC", "+05:00", "Etc/GMT+5") are refused: they name no place, and
 * most never change for daylight saving, so school days would drift.
 */
export function resolveZone(text: string, zones: readonly string[] = TIME_ZONES): string | null {
  const typed = text.trim();
  if (!typed) return null;
  const key = typed.toLowerCase();
  const listed = zones.find((zone) => zone.toLowerCase() === key);
  if (listed) return listed;
  const city = key.replace(/_/g, " ");
  const byCity = zones.filter((zone) => cityOf(zone).toLowerCase() === city);
  if (byCity.length === 1) return byCity[0]!;
  const named = /^[A-Za-z]+\/[A-Za-z0-9_+\-/]+$/.test(typed) && !/^etc\//i.test(typed);
  return named && isValidTimeZone(typed) ? typed : null;
}

/** A moment on the school's clock: in the school's zone, never this computer's. Null if this browser lacks the zone. */
export function schoolClock(zone: string, atMs: number): string | null {
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: zone, weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    }).format(atMs);
  } catch {
    return null;
  }
}
