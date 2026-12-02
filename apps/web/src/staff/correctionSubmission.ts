import { STAFF_CORRECTION_REFUSALS, type StaffAttendanceCorrection, type StaffAttendanceCorrectionResult } from "@itssb/contracts";
import type { StaffSource } from "./source";

/** An uncertain submission keeps its exact command until the server answers. */
export class AttendanceCorrectionSubmission {
  readonly command: Readonly<StaffAttendanceCorrection>;
  constructor(command: StaffAttendanceCorrection) {
    this.command = Object.freeze({ ...command });
  }

  async send(source: StaffSource): Promise<StaffAttendanceCorrectionResult> {
    const raw = await source.mutate("checkIns:staffCorrect", { ...this.command });
    if (!raw || typeof raw !== "object") throw new Error("Unreadable correction result");
    const result = raw as StaffAttendanceCorrectionResult;
    if (result.schemaVersion !== 1 || !Number.isFinite(result.serverNowMs)) throw new Error("Unreadable correction result");
    if (result.status === "accepted") {
      const row = result.checkIn;
      if (result.requestId !== this.command.requestId || !row || typeof row.checkInId !== "string" ||
        row.status !== this.command.status || row.source !== "staff_correction" ||
        (this.command.historicalAmendment ? !Number.isFinite(row.originalRecordedAtMs) : row.originalRecordedAtMs !== undefined) ||
        !Number.isFinite(row.recordedAtMs) || !Number.isFinite(row.receivedAtMs)) throw new Error("Unreadable correction receipt");
      return result;
    }
    if (result.status === "refused" && STAFF_CORRECTION_REFUSALS.includes(result.code) && typeof result.message === "string") return result;
    if (result.status === "access_unavailable" && (result.reason === "unauthenticated" || result.reason === "not_permitted")) return result;
    throw new Error("Unreadable correction result");
  }
}
