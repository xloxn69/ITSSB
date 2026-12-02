import { describe, expect, it } from "vitest";
import { gpsRecovery } from "./gpsRecovery.js";
import { selectScreen } from "./screens.js";
import { observed, snapshot } from "./testing.js";

const active = () => snapshot({ run: { runId: "example_trip_12", state: "active" }, session: { unlocked: true }, motion: { state: "unknown", parked: false } });
describe("GPS-loss operational handoff", () => {
  it("keeps the active trip identified without granting parked access", () => {
    const o = observed(active());
    expect(gpsRecovery(o)?.title).toContain("Trip still active");
    expect(gpsRecovery(o)?.identity).toContain("Trip name unavailable");
    expect(gpsRecovery(o)?.identity).not.toContain("example_trip_12");
    for (const screen of ["D14", "D17", "D19", "D20", "D23"] as const) expect(selectScreen(o, screen)).toBe("D13");
  });
  it("ages the original last fix and distinguishes no fix after restart", () => {
    const s = active();
    s.gps.lastValidFixAgeMs = 90_000;
    s.gps.lastValidFixCapturedAtMs = s.generatedAtMs - 90_000;
    expect(gpsRecovery(observed(s, 3_000))?.fix).toContain("93 s ago");
    expect(gpsRecovery(observed(active()))?.fix).toContain("No usable fix");
  });
  it("uses only configured public bus and office details, with an explicit missing fallback", () => {
    const s = active();
    s.operatingHelp = { busLabel: "Example Bus 12", officeContact: "Example dispatch radio channel 2" };
    expect(gpsRecovery(observed(s))).toMatchObject({ identity: "Example Bus 12 · Trip name unavailable", office: "Example dispatch radio channel 2" });
    expect(gpsRecovery(observed(active()))?.office).toContain("not configured");
  });
  it("does not replay active-trip guidance after local status stops answering", () => {
    expect(gpsRecovery(observed(active(), 6_001))).toBeNull();
    expect(gpsRecovery(observed(active(), 0, true))).toBeNull();
    expect(gpsRecovery(observed(null))).toBeNull();
  });
  it("removes the recovery card after a current fix, and restores it when that fix ages", () => {
    const s = active();
    s.gps = { status: "valid", gpsd: "connected", lastValidFixAgeMs: 100 };
    expect(gpsRecovery(observed(s))).toBeNull();
    expect(gpsRecovery(observed(s, 3_000))).not.toBeNull();
    expect(gpsRecovery(observed({ ...active(), run: null }))?.title).not.toContain("active");
  });
});
