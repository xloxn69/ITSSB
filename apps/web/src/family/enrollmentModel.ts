import type { CheckInRecord, CheckInSource, TokenProblem, TokenPurpose } from "@itssb/contracts";

/**
 * What a family command's answer means on screen. Only an answer the server
 * actually gave is shown as sent or recorded; anything else is
 * "not confirmed", and the retry reuses the same request identity.
 */

type ProblemText = { title: string; detail: string };

/**
 * What a code problem means on the step the family is on (docs/09). Each
 * names that step's own next action and never suggests another kind of code,
 * which could read as a way around staff approval. `unavailable` states no
 * cause: the server keeps the reason private.
 */
export const TOKEN_PROBLEM_TEXT: Record<TokenPurpose, Record<TokenProblem, ProblemText>> = {
  route_enrollment: {
    invalid: { title: "That code didn't work", detail: "Check the route code and try again." },
    expired: { title: "This route code has expired", detail: "Ask the school or the driver for a current route code." },
    wrong_purpose: { title: "That isn't a route code", detail: "Joining a route needs a route code from the school or the driver." },
    already_used: { title: "This route code can't be used again", detail: "Ask the school or the driver for a current route code." },
    unavailable: { title: "This code can't be used right now", detail: "Try again later, or ask the school." },
  },
  guardian_link: {
    invalid: { title: "That code didn't work", detail: "Check the guardian code from the school and try again." },
    expired: { title: "This guardian code has expired", detail: "Ask the school for a new guardian code for your child." },
    wrong_purpose: { title: "That isn't a guardian code", detail: "Connecting to your child needs the guardian code the school gave you for that child." },
    already_used: { title: "This guardian code was already used", detail: "Guardian codes work once. Ask the school for a new one." },
    unavailable: { title: "This code can't be used right now", detail: "Ask the school for help." },
  },
  trip_check_in: {
    invalid: { title: "That code didn't work", detail: "Scan the check-in code on the bus screen again, or ask the driver to record you." },
    expired: { title: "This check-in code has expired", detail: "Scan the current code on the bus screen, or ask the driver to record you." },
    wrong_purpose: { title: "That isn't a check-in code", detail: "Checking in needs the code on the bus screen. You can also ask the driver to record you." },
    already_used: { title: "This check-in code was already used", detail: "Scan the current code on the bus screen, or ask the driver to record you." },
    unavailable: { title: "Check-in isn't available right now", detail: "Ask the driver to record you." },
  },
};

/** Without a known step, no step-specific advice. */
const ANY_CODE_PROBLEM: Record<TokenProblem, ProblemText> = {
  invalid: { title: "That code didn't work", detail: "Check the code and try again." },
  expired: { title: "This code has expired", detail: "Ask whoever gave you the code for a new one." },
  wrong_purpose: { title: "That's a different kind of code", detail: "This code is for something else." },
  already_used: { title: "This code was already used", detail: "Ask whoever gave you the code for a new one." },
  unavailable: { title: "This code can't be used right now", detail: "Try again later." },
};

export function tokenProblemText(purpose: TokenPurpose | undefined, problem: TokenProblem): ProblemText {
  return purpose ? TOKEN_PROBLEM_TEXT[purpose][problem] : ANY_CODE_PROBLEM[problem];
}

export type CommandView =
  | { kind: "sent"; status: string; id: string | null; checkIn: CheckInRecord | null }
  | { kind: "token_problem"; problem: TokenProblem }
  | { kind: "refused"; code: string; message: string }
  | { kind: "signed_out" }
  | { kind: "not_permitted" }
  | { kind: "unconfirmed" };

const PROBLEMS = new Set(["invalid", "expired", "wrong_purpose", "already_used", "unavailable"]);

export function commandView(raw: unknown): CommandView {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r.schemaVersion !== 1) return { kind: "unconfirmed" };
  switch (r.status) {
    case "submitted":
      return {
        kind: "sent",
        status: typeof r.requestStatus === "string" ? r.requestStatus : "pending",
        id: (r.enrollmentRequestId ?? r.linkRequestId ?? null) as string | null,
        checkIn: null,
      };
    case "joined":
      return { kind: "sent", status: "joined", id: null, checkIn: null };
    case "accepted":
    case "already_recorded":
      if (!isRecord(r.checkIn)) return { kind: "unconfirmed" };
      return { kind: "sent", status: r.status, id: null, checkIn: r.checkIn };
    case "token_problem":
      return PROBLEMS.has(r.problem as string) ? { kind: "token_problem", problem: r.problem as TokenProblem } : { kind: "unconfirmed" };
    case "refused":
    case "rejected":
      return {
        kind: "refused",
        code: typeof r.code === "string" ? r.code : "unknown",
        message: typeof r.message === "string" ? r.message : "The school's system didn't accept this.",
      };
    case "access_unavailable":
      return r.reason === "unauthenticated" ? { kind: "signed_out" } : { kind: "not_permitted" };
    default:
      return { kind: "unconfirmed" };
  }
}

function isRecord(x: unknown): x is CheckInRecord {
  const c = x as Partial<CheckInRecord> | null;
  return !!c && typeof c.checkInId === "string" && typeof c.recordedAtMs === "number" && typeof c.source === "string";
}

/** Plain words for where a record came from. A scan is a claim, not proof of boarding. */
export const FAMILY_SOURCE_TEXT: Record<CheckInSource, string> = {
  student_qr_claim: "your scan",
  staff_recorded: "recorded by staff",
  staff_correction: "corrected by staff",
};

/**
 * One recorded event, in the words staff and trip records use: what was
 * recorded, when and by whom. A record never says where the student is now
 * (a boarding record is not occupancy; not boarded is not "off the bus").
 */
export function checkInLine(c: CheckInRecord, time: (ms: number) => string): string {
  const what = c.status === "not_boarded" ? "Recorded as not boarded"
    : c.source === "student_qr_claim" ? "Checked in" : "Boarding recorded";
  return `${what} at ${time(c.recordedAtMs)}, ${FAMILY_SOURCE_TEXT[c.source]}`;
}

/**
 * Editing the join form clears an old answer so the person can fix it (A07:
 * a `stop_not_eligible` refusal, then a permitted stop or "school chooses").
 * An unconfirmed answer stays: that request may exist, so its resend must be
 * unchanged under the same identity.
 */
export function clearsOnEdit(view: CommandView | null): boolean {
  return view !== null && view.kind !== "unconfirmed";
}

/** The `enrollment:request` arguments. `"none"` is "the school chooses": no stop is sent. */
export function enrollmentRequestArgs(form: {
  relationship?: "student" | "guardian";
  applicantName?: string;
  requestId: string;
  token: string;
  studentName: string;
  address: string;
  stopId: string;
  note: string;
}) {
  return {
    ...(form.relationship ? { relationship: form.relationship } : {}),
    ...(form.applicantName ? { applicantName: form.applicantName } : {}),
    requestId: form.requestId,
    token: form.token,
    studentName: form.studentName,
    address: form.address,
    stopId: form.stopId === "none" ? null : form.stopId,
    note: form.note.trim() ? form.note : null,
  };
}
