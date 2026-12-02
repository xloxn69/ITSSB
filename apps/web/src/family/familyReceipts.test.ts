import { describe, expect, it } from "vitest";
import { familyTripReceipts } from "@itssb/contracts/fixtures";
import { currentReceiptState, historyReceiptState, receiptTitle } from "./familyReceipts";

const ready = familyTripReceipts;
const row = ready.receipts[0]!;
const current = { schemaVersion: 1, serverNowMs: 3000, status: "ready", assignmentId: "a", runId: "run", checkIn: row.checkIn };
describe("family receipt validation", () => {
  it("keeps corrections, their two times and missing outcomes", () => {
    const mapped = historyReceiptState(ready, ready.assignmentId);
    expect(mapped).toEqual({ kind: "ready", value: ready });
    expect(ready.receipts[0]?.checkIn?.source).toBe("staff_correction");
    expect(ready.receipts[1]?.checkIn).toBeNull();
    expect(receiptTitle(row.checkIn!)).toBe("Recorded as not boarded · Historical amendment by staff");
    expect(row.checkIn!.originalRecordedAtMs).toBeLessThan(row.checkIn!.recordedAtMs);
    expect(currentReceiptState(current, "a")).toEqual({ kind: "ready", value: current });
  });
  it.each(["unauthenticated", "not_permitted"])("denial %s never becomes empty success", reason => {
    const denied = { schemaVersion: 1, serverNowMs: 3000, status: "access_unavailable", reason };
    const expected = { kind: reason === "unauthenticated" ? "signed_out" : "not_permitted" };
    expect(currentReceiptState(denied, "a")).toEqual(expected);
    expect(historyReceiptState(denied, "a")).toEqual(expected);
  });
  it("rejects another assignment before displaying its rows", () => {
    expect(currentReceiptState(current, "other")).toEqual({ kind: "failed" });
    expect(historyReceiptState(ready, "other")).toEqual({ kind: "failed" });
  });
  it.each([
    { ...ready, schemaVersion: 2 }, { ...ready, receipts: [row, row] },
    { ...ready, receipts: Array.from({length: 11}, (_, i) => ({ ...row, runId: `r${i}` })) },
    { ...ready, receipts: [{ ...row, state: "future_state" }] },
    { ...ready, receipts: [{ ...row, checkIn: { ...row.checkIn, source: "future_source" } }] },
    { ...ready, receipts: [{ ...row, startedAtMs: Number.NaN }] },
    { ...ready, receipts: [{ ...row, checkIn: { ...row.checkIn, receivedAtMs: Number.NaN } }] },
    { ...ready, nextCursor: "" },
  ])("rejects malformed or oversized history", raw => {
    expect(historyReceiptState(raw, ready.assignmentId)).toEqual({ kind: "failed" });
  });
  it("rejects a nonadvancing page cursor", () => {
    expect(historyReceiptState({ ...ready, nextCursor: "same" }, ready.assignmentId, "same")).toEqual({ kind: "failed" });
  });
  it("distinguishes no active trip from no recorded outcome without inventing a record", () => {
    expect(currentReceiptState({ ...current, runId: null, checkIn: null }, "a").kind).toBe("ready");
    expect(currentReceiptState({ ...current, checkIn: null }, "a").kind).toBe("ready");
    expect(currentReceiptState({ ...current, runId: null }, "a")).toEqual({ kind: "failed" });
  });
});
