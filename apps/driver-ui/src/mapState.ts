import type { DeviceRouteMap, RosterStop } from "@itssb/contracts";
import { formatAge } from "./format.js";
import type { Observed } from "./snapshot.js";
import { serviceAnswering } from "./snapshot.js";

export interface LiveMapResponse {
  runId: string | null;
  generatedAtMs: number;
  serverNowMs: number | null;
  routeMap: DeviceRouteMap | null;
  stops: RosterStop[];
  routeAgeMs: number | null;
  routeStale: boolean;
  position: { latitude: number; longitude: number; capturedAtMs: number; ageMs: number; current: boolean } | null;
}
export interface MapObservation {
  data: LiveMapResponse | null; receivedAt: number; error: string | null;
  /** The device refused the map for this driver session (HTTP 403). */
  denied?: boolean;
}

/**
 * What the map area says while no map is drawn. Trip identity comes from the
 * authoritative active-run state, and only GPS-specific wording comes from the
 * GPS observation: valid GPS without a trip never reads as waiting for GPS.
 * Each state names the control on screen that moves it on.
 */
export function mapPlaceholder(o: Observed, live?: MapObservation): { title: string; detail: string } {
  const s = o.snapshot;
  const trip = s?.run?.state === "active";
  const gps = s?.gps.status === "valid";
  if (s?.session?.unlocked !== true) {
    return trip && s?.capabilities?.endAfterShift
      ? { title: "Driver access ended", detail: "The shift that started this trip has ended. The map needs a current driver shift." }
      : { title: "Unlock to see the map", detail: "Your driver PIN opens the live map." };
  }
  if (live?.denied) return { title: "Driver access unavailable", detail: "This bus refused the map for this driver. Unlock again with your driver PIN." };
  if (live?.error) return { title: "Map unavailable", detail: live.error };
  if (!trip) {
    return { title: "No active trip", detail: gps
      ? "This bus's position appears here once loaded. Start Route begins a trip."
      : "GPS has no current fix, so this bus's position cannot be shown. Start Route begins a trip." };
  }
  if (!gps) return { title: "Waiting for GPS", detail: "No current fix from this bus's GPS. The approved route appears here once it arrives." };
  if (!live?.data) return { title: "Loading the trip map", detail: "Getting this trip's approved route and the bus position." };
  return { title: "Approved route unavailable", detail: "No route for this trip from the school yet. The map checks again automatically." };
}

/** Ages continue advancing if either HTTP poll stalls. No old fix keeps a live marker. */
export function mapPositionCurrent(o: Observed, map: MapObservation, now: number): boolean {
  const p = map.data?.position;
  return !!p && serviceAnswering(o) && o.snapshot?.gps.status === "valid" &&
    map.data?.runId === (o.snapshot?.run?.runId ?? null) && p.current && p.ageMs + Math.max(0, now - map.receivedAt) <= 5_000 && !map.error;
}
export function mapEta(map: MapObservation, now: number): string {
  const d = map.data, eta = d?.routeMap?.eta;
  if (!eta || d?.serverNowMs == null || d.routeStale || map.error) return "ETA unavailable";
  const serverNow = d.serverNowMs + (d.routeAgeMs ?? 0) + Math.max(0, now - map.receivedAt);
  if (serverNow >= eta.validUntilMs) return "ETA expired";
  return `~${Math.max(1, Math.ceil((eta.arrivalAtMs - serverNow) / 60_000))} min · made ${formatAge((d.routeAgeMs ?? 0) + Math.max(0, now - map.receivedAt) + d.serverNowMs - eta.generatedAtMs)}`;
}


/** Route progress shares the roster's five-second cache window, with a visible age. */
export function mapRouteAge(map: MapObservation, now: number): number | null {
  const d = map.data;
  if (d?.serverNowMs == null || d.routeMap?.progressCapturedAtMs == null || d.routeAgeMs == null) return null;
  return Math.max(0, d.serverNowMs - d.routeMap.progressCapturedAtMs) + d.routeAgeMs + Math.max(0, now - map.receivedAt);
}
export function mapProgressStale(map: MapObservation, now: number): boolean {
  const age = mapRouteAge(map, now);
  return !!map.error || !!map.data?.routeStale || age == null || age > 5_000;
}
