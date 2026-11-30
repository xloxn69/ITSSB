import { describe, expect, it } from "vitest";
import { mapEta, mapRouteAge, mapProgressStale, mapPositionCurrent, type MapObservation } from "./mapState.js";
import { observed, snapshot } from "./testing.js";

function data(): MapObservation {
  return { receivedAt: 100, error: null, data: {
    runId: "demo_run", generatedAtMs: 1_000_000, serverNowMs: 1_000_000,
    routeAgeMs: 1_000, routeStale: false, stops: [],
    position: { latitude: 34.1, longitude: -83.98, capturedAtMs: 1_000_000, ageMs: 1000, current: true },
    routeMap: { busLabel: "Bus 12 (demo)", routeLabel: "Demo route", path: [], nextStopId: null, progressCapturedAtMs: 1_000_000,
      eta: { arrivalAtMs: 1_180_000, generatedAtMs: 1_000_000, validUntilMs: 1_030_000,
        lowerArrivalAtMs: null, upperArrivalAtMs: null, algorithmVersion: "demo", sourceEventId: "demo_event" } },
  } };
}
const current = () => observed(snapshot({ run: { runId: "demo_run", state: "active" }, gps: { status: "valid", gpsd: "connected" } }));

describe("map freshness", () => {
  it("ages a stationary marker even when the map request stalls", () => {
    expect(mapPositionCurrent(current(), data(), 100)).toBe(true);
    expect(mapPositionCurrent(current(), data(), 4_101)).toBe(false);
  });
  it("never marks a no-fix report, failed request or different run current", () => {
    expect(mapPositionCurrent(observed(snapshot()), data(), 100)).toBe(false);
    expect(mapPositionCurrent(current(), { ...data(), error: "timeout" }, 100)).toBe(false);
    expect(mapPositionCurrent(observed(snapshot({ run: null, gps: { status: "valid", gpsd: "connected" } })), data(), 100)).toBe(false);
  });
  it("expires server estimates locally and suppresses offline cached estimates", () => {
    expect(mapEta(data(), 100)).toContain("~3 min");
    expect(mapEta(data(), 29_100)).toBe("ETA expired");
    const stale = data(); stale.data!.routeStale = true;
    expect(mapEta(stale, 100)).toBe("ETA unavailable");
  });
});

describe("next-stop progress age", () => {
  it("keeps aging progress when map polling stalls and marks it last known", () => {
    expect(mapRouteAge(data(), 100)).toBe(1000);
    expect(mapRouteAge(data(), 6100)).toBe(7000);
    expect(mapProgressStale(data(), 100)).toBe(false);
    expect(mapProgressStale(data(), 6100)).toBe(true);
    expect(mapProgressStale({ ...data(), error: "timeout" }, 100)).toBe(true);
    const cached = data(); cached.data!.routeStale = true;
    expect(mapProgressStale(cached, 100)).toBe(true);
  });
});

it("successful roster refreshes do not rejuvenate old telemetry progress", () => {
  const refreshed = data(); refreshed.data!.routeAgeMs = 0;
  refreshed.data!.routeMap!.progressCapturedAtMs = 900_000;
  expect(mapRouteAge(refreshed, 100)).toBe(100_000);
  expect(mapProgressStale(refreshed, 100)).toBe(true);
  delete refreshed.data!.routeMap!.progressCapturedAtMs;
  expect(mapRouteAge(refreshed, 100)).toBeNull();
});
