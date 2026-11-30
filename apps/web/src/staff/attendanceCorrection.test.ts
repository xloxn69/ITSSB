import type { StaffAttendanceCorrection } from "@itssb/contracts";
import { describe, expect, it } from "vitest";
import { AttendanceCorrectionSubmission } from "./correctionSubmission";
import type { StaffArgs, StaffSource } from "./source";

const command: StaffAttendanceCorrection = {
  requestId: "fictional-command-0001", runId: "fictional-run", assignmentId: "fictional-assignment",
  correctsCheckInId: "fictional-original", status: "not_boarded", reason: "Wrong student selected.",
};
const accepted = {
  schemaVersion: 1, status: "accepted", requestId: command.requestId, serverNowMs: 1000,
  checkIn: { checkInId: "fictional-correction", status: "not_boarded", source: "staff_correction", recordedAtMs: 1000, receivedAtMs: 1000 },
};
function fixture(mutate: StaffSource["mutate"]): StaffSource {
  return { serverTime: async () => { throw new Error("Unexpected time check"); },
    watch: () => () => {}, mutate, act: async () => { throw new Error("Unexpected action"); } };
}

describe("office correction submission", () => {
  it("retries the exact submitted payload after a lost reply despite edits to its source draft", async () => {
    const draft = { ...command };
    const pending = new AttendanceCorrectionSubmission(draft);
    const calls: StaffArgs[] = [];
    const source = fixture(async (name, args) => {
      expect(name).toBe("checkIns:staffCorrect");
      calls.push({ ...args });
      if (calls.length === 1) throw new Error("Lost answer after acceptance");
      return accepted;
    });
    await expect(pending.send(source)).rejects.toThrow("Lost answer");
    draft.reason = "Changed after submission";
    draft.status = "boarded";
    draft.correctsCheckInId = "newer-target";
    await expect(pending.send(source)).resolves.toEqual(accepted);
    expect(calls).toEqual([command, command]);
    expect(Object.isFrozen(pending.command)).toBe(true);
  });

  it.each([
    null, {}, { schemaVersion: 1, serverNowMs: 1000, status: "refused", message: "Unreadable refusal" }, { ...accepted, requestId: "another-command" }, { ...accepted, checkIn: null },
    { ...accepted, checkIn: { ...accepted.checkIn, status: "boarded" } },
    { ...accepted, checkIn: { ...accepted.checkIn, source: "staff_recorded" } },
  ])("keeps unreadable answers uncertain rather than allowing a new command (%j)", async (raw) => {
    const pending = new AttendanceCorrectionSubmission(command);
    await expect(pending.send(fixture(async () => raw))).rejects.toThrow(/Unreadable correction/);
    expect(pending.command).toEqual(command);
  });

  it("returns a definite concurrency refusal and retains the attempted reason", async () => {
    const pending = new AttendanceCorrectionSubmission(command);
    const refused = { schemaVersion: 1, serverNowMs: 1000, status: "refused", code: "correction_target_invalid", message: "Review the latest record." };
    await expect(pending.send(fixture(async () => refused))).resolves.toEqual(refused);
    expect(pending.command.reason).toBe(command.reason);
  });
});
