import type { AssignmentCheckInResult, CheckInRecord, FamilyTripReceipt, FamilyTripReceiptsResult } from "@itssb/contracts";

export type CurrentReceipt = Extract<AssignmentCheckInResult, { status: "ready" }>;
export type ReceiptPage = Extract<FamilyTripReceiptsResult, { status: "ready" }>;
export type ReceiptState<T> = { kind: "loading" } | { kind: "ready"; value: T } | { kind: "failed" }
  | { kind: "signed_out" } | { kind: "not_permitted" };

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const time = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const optionalTime = (value: unknown) => value === null || time(value);

export function isReceiptRecord(value: unknown): value is CheckInRecord {
  return object(value) && text(value.checkInId) && ["boarded", "not_boarded"].includes(String(value.status))
    && ["student_qr_claim", "staff_recorded", "staff_correction"].includes(String(value.source))
    && time(value.recordedAtMs) && time(value.receivedAtMs)
    && (value.originalRecordedAtMs === undefined || (value.source === "staff_correction" && time(value.originalRecordedAtMs)));
}
function isTripReceipt(value: unknown): value is FamilyTripReceipt {
  return object(value) && text(value.runId) && text(value.studentDisplayName) && text(value.routeLabel)
    && text(value.stopLabel) && ["scheduled", "active", "completed", "cancelled"].includes(String(value.state))
    && time(value.rosterCapturedAtMs) && optionalTime(value.startedAtMs) && optionalTime(value.endedAtMs)
    && (value.checkIn === null || isReceiptRecord(value.checkIn));
}
function envelope(raw: unknown) {
  return object(raw) && raw.schemaVersion === 1 && time(raw.serverNowMs) ? raw : null;
}
function denial(raw: Record<string, unknown>): { kind: "signed_out" | "not_permitted" } | null {
  return raw.status === "access_unavailable"
    ? { kind: raw.reason === "unauthenticated" ? "signed_out" : "not_permitted" } : null;
}
export function currentReceiptState(raw: unknown, assignmentId: string): ReceiptState<CurrentReceipt> {
  const result = envelope(raw);
  if (!result) return { kind: "failed" };
  const denied = denial(result); if (denied) return denied;
  if (result.status !== "ready" || result.assignmentId !== assignmentId
    || !(result.runId === null || text(result.runId))
    || !(result.checkIn === null || isReceiptRecord(result.checkIn))
    || (result.runId === null && result.checkIn !== null)) return { kind: "failed" };
  return { kind: "ready", value: result as unknown as CurrentReceipt };
}
export function historyReceiptState(raw: unknown, assignmentId: string, cursor?: string): ReceiptState<ReceiptPage> {
  const result = envelope(raw);
  if (!result) return { kind: "failed" };
  const denied = denial(result); if (denied) return denied;
  if (result.status !== "ready" || result.assignmentId !== assignmentId || !Array.isArray(result.receipts)
    || result.receipts.length > 10 || !result.receipts.every(isTripReceipt)
    || new Set(result.receipts.map(row => row.runId)).size !== result.receipts.length
    || !(result.nextCursor === null || (text(result.nextCursor) && result.nextCursor !== cursor))) {
    return { kind: "failed" };
  }
  return { kind: "ready", value: result as unknown as ReceiptPage };
}
/** Third person remains correct for guardians reading a student's own claim. */
export function receiptTitle(record: CheckInRecord): string {
  if (record.originalRecordedAtMs !== undefined) {
    const status = record.status === "boarded" ? "Boarding recorded" : "Recorded as not boarded";
    return `${status} · Historical amendment by staff`;
  }
  switch (record.source) {
    case "student_qr_claim": return "Student scan recorded";
    case "staff_recorded": return record.status === "boarded" ? "Boarding recorded by staff" : "Not boarded recorded by staff";
    case "staff_correction": return record.status === "boarded" ? "Corrected to boarded by staff" : "Corrected to not boarded by staff";
  }
}
