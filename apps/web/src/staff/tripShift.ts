import type { DeviceSummary } from "@itssb/contracts";
import { dateTime } from "./format";

export type StartShift = NonNullable<NonNullable<DeviceSummary["activeRun"]>["startShift"]>;

const OFFICE_ONLY = "When it's over, end it here with Cancel run; families then see the trip as cancelled.";

/**
 * What staff can rely on for the driver shift behind an active trip (docs/08
 * §6). The server sends `endableUntilMs` only while the bus could end the trip
 * with that shift, so without it, or after it, only the office can.
 */
export function tripShiftNote(shift: StartShift, nowMs: number, connected = true): { tone: "aging" | "stale" | "unknown" | null; text: string } {
  // A cached answer may no longer hold (another office may have revoked the bus meanwhile).
  if (!connected) {
    return { tone: "unknown", text: "Driver shift can't be confirmed: this page isn't connected to the school server. Check again once it reconnects before telling the driver anything." };
  }
  if (shift.withdrawn) {
    return { tone: "stale", text: `Driver shift withdrawn: the driver can't end this trip on the bus. ${OFFICE_ONLY}` };
  }
  const ended = shift.expiresAtMs <= nowMs;
  const when = ended ? `Driver shift ended ${dateTime(shift.expiresAtMs)}` : `Driver shift until ${dateTime(shift.expiresAtMs)}`;
  if (shift.endableUntilMs === undefined || nowMs > shift.endableUntilMs) {
    return { tone: "stale", text: `${when}: the driver can't end this trip on the bus now. ${OFFICE_ONLY}` };
  }
  if (!ended) return { tone: null, text: `${when}.` };
  return { tone: "aging", text: `${when}. The driver can still end this trip on the bus until ${dateTime(shift.endableUntilMs)}.` };
}
