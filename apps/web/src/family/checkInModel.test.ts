import type { CheckInRecord } from "@itssb/contracts";
import { describe, expect, it } from "vitest";
import { currentCheckInRecord } from "./checkInModel";

const scan: CheckInRecord = {
  checkInId: "scanA", status: "boarded", source: "student_qr_claim", recordedAtMs: 2000, receivedAtMs: 2000,
};
const correction: CheckInRecord = {
  checkInId: "correctionA", status: "not_boarded", source: "staff_correction", recordedAtMs: 1000, receivedAtMs: 3000,
};

describe("check-in receipt reconciliation", () => {
  it("shows a receipt before the subscription catches up, without inventing a record", () => {
    expect(currentCheckInRecord(null, null)).toBeNull();
    expect(currentCheckInRecord(null, scan)).toEqual(scan);
    expect(currentCheckInRecord(scan, correction)).toEqual(correction);
  });

  it("lets a later accepted correction win even when captured earlier offline", () => {
    expect(currentCheckInRecord(correction, scan)).toEqual(correction);
  });

  it("prefers the authoritative subscription on equal or unknown acceptance times", () => {
    expect(currentCheckInRecord(correction, { ...scan, receivedAtMs: 3000 })).toEqual(correction);
    expect(currentCheckInRecord(correction, { ...scan, receivedAtMs: Number.NaN })).toEqual(correction);
    expect(currentCheckInRecord({ ...correction, receivedAtMs: Number.NaN }, scan)?.checkInId).toBe("correctionA");
    expect(currentCheckInRecord(correction, null)).toEqual(correction);
  });
});
