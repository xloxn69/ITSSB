import { tripCaption } from "./tripIdentity.js";
import { formatAge } from "./format.js";
import { gpsIndicator } from "./indicators.js";
import { ageNow, type Observed, serviceAnswering } from "./snapshot.js";

/** Read-only guidance. A GPS fault never grants a parked or trip-end override. */
export function gpsRecovery(o: Observed): { title: string; identity: string; fix: string; office: string; supportId: string | null; next: string } | null {
  const s = o.snapshot;
  if (!s || !serviceAnswering(o) || gpsIndicator(o).level === "ok") return null;
  const active = s.run?.state === "active";
  const age = ageNow(s.gps.lastValidFixAgeMs, o);
  const at = s.gps.lastValidFixCapturedAtMs;
  const time = typeof at === "number" && Number.isFinite(at) ? new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;
  return {
    title: active ? "Trip still active · GPS unavailable" : "GPS unavailable",
    identity: s.run?.tripIdentity ? tripCaption(s.run)
      : `${s.operatingHelp?.busLabel || "Bus label not configured"} · ${tripCaption(s.run)}`,
    fix: age === null ? "No usable fix recorded since restart." : `Last usable fix${time ? ` at ${time}` : ""}: ${formatAge(age)}.`,
    supportId: active ? s.run?.runId ?? null : null,
    office: s.operatingHelp?.officeContact || "Office contact not configured; use the school's usual dispatch channel.",
    next: "Stay focused on driving; stop safely before contacting the transport office. Ask the office to verify cancellation or handover. No manual motion override.",
  };
}
