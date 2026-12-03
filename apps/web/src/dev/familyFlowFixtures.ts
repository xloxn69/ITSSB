/**
 * Development-only family enrollment, link and check-in answers, built from
 * the canonical fictional fixtures. `?fixture=family-flows&v=<variant>`.
 * The real rules live in apps/backend/convex.
 */
import { normalizeToken } from "@itssb/contracts";
import {
  checkInAccepted,
  demoSchoolTransportContact,
  familyTripReceipts,
  myAssignmentsReady,
  myEnrollmentRequestsReady,
  myGuardianLinkRequestsReady,
  previewInvitationReady,
} from "@itssb/contracts/fixtures";
import type { FamilyMutationName, FamilyQueryName, FamilySource } from "../family/familySource";

export const FAMILY_FLOW_VARIANTS = ["default", "guardian", "account-unknown", "no-trip", "done", "offline", "empty", "loading", "requests-legacy-direction", "receipts", "receipts-corrected", "receipts-empty", "receipts-denied", "receipts-failed", "receipts-guardian", "receipts-loading", "receipts-offline", "receipts-no-trip"] as const;
export type FamilyFlowVariant = (typeof FAMILY_FLOW_VARIANTS)[number];

const env = (body: object) => ({ schemaVersion: 1, serverNowMs: Date.now(), ...body });

export function familyFlowSource(variant: FamilyFlowVariant): FamilySource {
  let recorded = (variant === "done" || variant === "receipts" || variant === "receipts-guardian") && checkInAccepted.status === "accepted" ? { ...checkInAccepted.checkIn, recordedAtMs: Date.now() - 4 * 60_000, receivedAtMs: Date.now() - 3 * 60_000 } : null;
  if (variant === "receipts-corrected" && familyTripReceipts.status === "ready") {
    const { originalRecordedAtMs, ...correction } = familyTripReceipts.receipts[0]!.checkIn!;
    recorded = { ...correction, recordedAtMs: originalRecordedAtMs, receivedAtMs: originalRecordedAtMs };
  }
  const listeners = new Set<() => void>();

  function answer(name: FamilyQueryName, args: Record<string, string | null>): unknown {
    switch (name) {
      case "enrollment:previewInvitation": {
        const t = normalizeToken(args.token ?? "") ?? "";
        if (t.startsWith("EXP")) return env({ status: "token_problem", problem: "expired" });
        if (t.startsWith("GRD")) return env({ status: "token_problem", problem: "wrong_purpose" });
        return { ...previewInvitationReady,
          applicantAccount: variant === "account-unknown" ? undefined : variant === "guardian"
            ? { displayName: "Jordan Guardian", verifiedEmail: "jordan@example.invalid" } : previewInvitationReady.status === "ready" ? previewInvitationReady.applicantAccount : undefined,
          serverNowMs: Date.now(), expiresAtMs: Date.now() + 3 * 24 * 3600_000 };
      }
      case "schoolContact:get":
        return env({ status: "ready", contact: variant === "empty" ? null : demoSchoolTransportContact });
      case "enrollment:myRequests":
        if (variant === "requests-legacy-direction" && myEnrollmentRequestsReady.status === "ready") {
          const requests = myEnrollmentRequestsReady.requests.map((request, index) => {
            const row = { ...request };
            if (index === 0) delete row.requestedDirection;
            return row;
          });
          return { ...myEnrollmentRequestsReady, requests };
        }
        return variant === "empty" ? env({ status: "ready", requests: [] }) : myEnrollmentRequestsReady;
      case "guardianLinks:myRequests":
        return variant === "empty" ? env({ status: "ready", requests: [] }) : myGuardianLinkRequestsReady;
      case "tracking:myAssignments":
        if ((variant === "guardian" || variant === "receipts-guardian") && myAssignmentsReady.status === "ready") {
          return { ...myAssignmentsReady, assignments: myAssignmentsReady.assignments.map((a) => ({ ...a, relationship: "guardian" })) };
        }
        return myAssignmentsReady;
      case "checkIns:receiptsForAssignment": {
        if (variant === "receipts-denied") return env({ status: "access_unavailable", reason: "not_permitted" });
        const sample = familyTripReceipts.receipts[0]!;
        const rows = variant === "receipts-empty" ? [] : Array.from({ length: 12 }, (_, index) => {
          const shift = index * 86_400_000;
          const record = index === 1 && checkInAccepted.status === "accepted" ? checkInAccepted.checkIn : sample.checkIn;
          return { ...sample,
          runId: `fictional_receipt_${index}`,
          studentDisplayName: args.assignmentId === "demo_assignment_002" ? "Jordan Example" : sample.studentDisplayName,
          routeLabel: args.assignmentId === "demo_assignment_002" ? "Route 17 Morning" : sample.routeLabel,
          rosterCapturedAtMs: sample.rosterCapturedAtMs - shift,
          startedAtMs: sample.startedAtMs === null ? null : sample.startedAtMs - shift,
          endedAtMs: sample.endedAtMs === null ? null : sample.endedAtMs - shift,
          checkIn: index % 4 === 3 || !record ? null : { ...record,
            recordedAtMs: record.recordedAtMs - shift, receivedAtMs: record.receivedAtMs - shift,
            ...("originalRecordedAtMs" in record && typeof record.originalRecordedAtMs === "number"
              ? { originalRecordedAtMs: record.originalRecordedAtMs - shift }
              : {}) } };
        });
        return env({ status: "ready", assignmentId: args.assignmentId,
          receipts: args.cursor ? rows.slice(10) : rows.slice(0, 10),
          nextCursor: !args.cursor && rows.length > 10 ? "fictional_page_2" : null });
      }
      case "checkIns:forAssignment":
        if (variant === "receipts-denied") return env({ status: "access_unavailable", reason: "not_permitted" });
        return env({ status: "ready", assignmentId: args.assignmentId,
          runId: variant === "no-trip" || variant === "receipts-no-trip" ? null : "demo_run_001",
          checkIn: args.assignmentId === "demo_assignment_002" ? null : recorded });
    }
  }

  function mutate(name: FamilyMutationName, args: Record<string, string | null>): unknown {
    if (variant === "offline") throw new Error("fixture: offline");
    switch (name) {
      case "enrollment:request":
        if ((args.studentName ?? "").toLowerCase().includes("refuse")) {
          return env({ status: "refused", code: "already_requested", message: "A request for this route is already waiting for the school." });
        }
        return env({ status: "submitted", enrollmentRequestId: "demo_enrollment_request_009", requestStatus: "pending" });
      case "guardianLinks:request":
        return env({ status: "submitted", linkRequestId: "demo_link_request_009", requestStatus: "pending" });
      case "staffInvitations:redeem": {
        // Codes starting "BAD" stand in for every unusable code; "LNK" for a sign-in already linked.
        const t = normalizeToken(args.token ?? "") ?? "";
        if (t.startsWith("BAD")) {
          return env({ status: "refused", code: "invalid_code", message: "This code can't be used. Ask the person who invited you for a new one." });
        }
        if (t.startsWith("LNK")) {
          return env({ status: "refused", code: "already_linked", message: "This sign-in already belongs to an account. Sign in with a different email to join as staff." });
        }
        return env({ status: "joined", displayName: "Jamie Staff" });
      }
      case "checkIns:record": {
        const t = normalizeToken(args.token ?? "") ?? "";
        if (t.startsWith("EXP")) return env({ status: "token_problem", problem: "expired" });
        const first = !recorded;
        recorded ??= {
          checkInId: "demo_check_in_009",
          status: "boarded",
          source: "student_qr_claim",
          recordedAtMs: Date.now(),
          receivedAtMs: Date.now(),
        };
        for (const l of listeners) l();
        return env({ status: first ? "accepted" : "already_recorded", requestId: args.requestId, runId: args.runId, checkIn: recorded });
      }
    }
  }

  return {
    watch(name, args, onValue, onError) {
      if (variant === "loading" || (variant === "receipts-loading" && name.startsWith("checkIns:"))) return () => {};
      if (variant === "offline" && name === "schoolContact:get") {
        onError(new Error("Fictional contact read failure"));
        return () => {};
      }
      if (variant === "receipts-failed" && name.startsWith("checkIns:")) {
        onError(new Error("Fictional receipt read failure"));
        return () => {};
      }
      const emit = () => onValue(structuredClone(answer(name, args)));
      const t = setTimeout(emit, 0);
      listeners.add(emit);
      return () => {
        clearTimeout(t);
        listeners.delete(emit);
      };
    },
    mutate: async (name, args) => mutate(name, args),
  };
}
