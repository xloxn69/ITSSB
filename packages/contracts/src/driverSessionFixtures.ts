import type { DriverSessionResult } from "./driverSessions.js";

/** Fictional delivery receipt; contains neither a PIN nor an operating secret. */
export const installedDriverSession = {
  schemaVersion: 1, serverNowMs: 1795608400000, requestId: "demo_shift_001", status: "installed",
  grant: {
    grantId: "demo_grant_001", driverUserId: "demo_driver_001", driverName: "Dana Driver",
    deviceId: "demo_device_001", routeVersions: [{ routeVersionId: "demo_route_version_003", label: "Route 17 Morning" }],
    issuedAtMs: 1795608000000, expiresAtMs: 1795622400000,
  },
  downloadedAtMs: 1795608010000, installedAtMs: 1795608011000, lastCheckedAtMs: 1795608400000,
} satisfies DriverSessionResult;
export const driverSessionFixtureFiles = { "driverSession.installed": installedDriverSession };
