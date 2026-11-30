import type { CheckInRecord } from "@itssb/contracts";

/** A command receipt bridges query latency; the subscription wins ties or unknown ordering. */
export function currentCheckInRecord(server: CheckInRecord | null, receipt: CheckInRecord | null): CheckInRecord | null {
  if (!server) return receipt;
  if (receipt && Number.isFinite(server.receivedAtMs) && Number.isFinite(receipt.receivedAtMs)
      && receipt.receivedAtMs > server.receivedAtMs) return receipt;
  return server;
}
