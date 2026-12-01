import { SCHEMA_VERSION, type AccessUnavailable } from "./index.js";
import type { GrantRouteVersion } from "./staff.js";

/** Office approval is required; a device credential or local PIN never grants a shift. */
export const DRIVER_PAIRING_TTL_MS = 10 * 60 * 1000;
export const MAX_DRIVER_SESSION_BODY_BYTES = 4096;
export type DriverSessionRequest = { schemaVersion: typeof SCHEMA_VERSION; requestId: string } & (
  | { operation: "prepare"; candidateHash: string; pairingHash: string }
  | { operation: "check" }
  | { operation: "acknowledge"; grantId: string; stage: "downloaded" | "installed" }
);
export interface ShiftGrant {
  grantId: string;
  driverUserId: string;
  driverName: string;
  deviceId: string;
  routeVersions: GrantRouteVersion[];
  issuedAtMs: number;
  expiresAtMs: number;
}
export type DriverSessionResult = { schemaVersion: typeof SCHEMA_VERSION; serverNowMs: number; requestId: string } & (
  | { status: "pending"; pairingExpiresAtMs: number }
  | { status: "approved" | "downloaded" | "installed"; grant: ShiftGrant;
      downloadedAtMs: number | null; installedAtMs: number | null; lastCheckedAtMs: number | null }
  | { status: "expired" | "revoked" | "superseded" }
  | { status: "refused"; code: string; message: string }
);
export type StaffShiftApproval = { deviceId: string; pairingCode: string; driverUserId: string;
  routeVersionIds: string[]; ttlMs: number };
export type StaffDriverSessionResult = DriverSessionResult | AccessUnavailable;

/** Pairing text is only a request locator; staff authentication and bus identity remain required. */
export function normalizeDriverPairing(value: string): string | null {
  const code = value.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-HJKMNP-TV-Z2-9]{10}$/.test(code) ? code : null;
}
