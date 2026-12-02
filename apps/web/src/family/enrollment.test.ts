import {
  checkInAccepted,
  checkInAlreadyRecorded,
  checkInExpired,
  checkInRejected,
  enrollmentRequestRefused,
  enrollmentRequestSubmitted,
  guardianLinkRequestSubmitted,
} from "@itssb/contracts/fixtures";
import { describe, expect, it } from "vitest";
import { checkInLine, commandView, tokenProblemText } from "./enrollmentModel";

describe("commandView", () => {
  it("shows a request as sent only when the server says submitted", () => {
    expect(commandView(enrollmentRequestSubmitted)).toMatchObject({ kind: "sent", status: "pending", id: "demo_enrollment_request_001" });
    expect(commandView(guardianLinkRequestSubmitted)).toMatchObject({ kind: "sent", id: "demo_link_request_001" });
    expect(commandView(enrollmentRequestRefused)).toMatchObject({ kind: "refused", code: "stop_not_eligible" });
  });

  it("shows a staff invitation as joined only when the server says joined", () => {
    expect(commandView({ schemaVersion: 1, status: "joined", serverNowMs: 1, displayName: "Jamie Staff" })).toMatchObject({ kind: "sent", status: "joined" });
    expect(commandView({ schemaVersion: 1, status: "refused", serverNowMs: 1, code: "invalid_code", message: "No" })).toMatchObject({ kind: "refused", code: "invalid_code" });
    expect(commandView({ schemaVersion: 2, status: "joined" })).toEqual({ kind: "unconfirmed" });
  });

  it("a lost or unreadable answer is unconfirmed, never sent", () => {
    for (const raw of [undefined, null, {}, { schemaVersion: 2, status: "submitted" }, { schemaVersion: 1, status: "accepted" }]) {
      expect(commandView(raw).kind).toBe("unconfirmed");
    }
  });

  it("reads check-in results and token problems", () => {
    expect(commandView(checkInAccepted)).toMatchObject({ kind: "sent", status: "accepted" });
    expect(commandView(checkInAlreadyRecorded)).toMatchObject({ kind: "sent", status: "already_recorded" });
    expect(commandView(checkInExpired)).toEqual({ kind: "token_problem", problem: "expired" });
    expect(commandView(checkInRejected)).toMatchObject({ kind: "refused", code: "run_not_active" });
  });

  it("separates signed out from not permitted", () => {
    expect(commandView({ schemaVersion: 1, status: "access_unavailable", reason: "unauthenticated" }).kind).toBe("signed_out");
    expect(commandView({ schemaVersion: 1, status: "access_unavailable", reason: "not_permitted" }).kind).toBe("not_permitted");
  });

  it("a check-in line names its source and never says verified", () => {
    const c = checkInAccepted.status === "accepted" ? checkInAccepted.checkIn : null;
    const line = checkInLine(c as NonNullable<typeof c>, () => "7:42");
    expect(line).toBe("Checked in at 7:42, your scan");
    expect(line.toLowerCase()).not.toContain("verified");
  });

  it("a check-in line records an event and never claims where the student is now", () => {
    const at = (status: "boarded" | "not_boarded", source: "student_qr_claim" | "staff_recorded" | "staff_correction") =>
      checkInLine({ checkInId: "c1", status, source, recordedAtMs: 1000, receivedAtMs: 1000 }, () => "7:42");
    expect(at("boarded", "staff_recorded")).toBe("Boarding recorded at 7:42, recorded by staff");
    expect(at("not_boarded", "staff_correction")).toBe("Recorded as not boarded at 7:42, corrected by staff");
    for (const status of ["boarded", "not_boarded"] as const) {
      for (const source of ["student_qr_claim", "staff_recorded", "staff_correction"] as const) {
        expect(at(status, source)).not.toMatch(/on the bus|off the bus|aboard|onboard/i);
      }
    }
  });
});

describe("takeLinkedCode", () => {
  it("maps each link path to its page and keeps only the token", async () => {
    const { takeLinkedCode } = await import("./FamilyApp");
    expect(takeLinkedCode({ pathname: "/join", search: "?token=ABCD-EFGH", hash: "" })).toEqual({ page: "join", code: "ABCD-EFGH" });
    expect(takeLinkedCode({ pathname: "/link", search: "?token=X", hash: "" })).toEqual({ page: "link", code: "X" });
    expect(takeLinkedCode({ pathname: "/checkin", search: "", hash: "" })).toEqual({ page: "checkin", code: "" });
    expect(takeLinkedCode({ pathname: "/", search: "?token=X", hash: "" })).toBeNull();
    expect(takeLinkedCode({ pathname: "/join", search: `?token=${"A".repeat(500)}`, hash: "" })?.code).toHaveLength(64);
  });
});

describe("code problems name the next step for their own kind of code", () => {
  const text = (purpose: Parameters<typeof tokenProblemText>[0], problem: Parameters<typeof tokenProblemText>[1]) => {
    const t = tokenProblemText(purpose, problem);
    return `${t.title} ${t.detail}`;
  };
  const problems = ["invalid", "expired", "wrong_purpose", "already_used", "unavailable"] as const;

  it("an expired code points to where that kind of code comes from", () => {
    expect(text("guardian_link", "expired")).toMatch(/new guardian code/);
    expect(text("guardian_link", "expired")).not.toMatch(/bus/);
    expect(text("trip_check_in", "expired")).toMatch(/bus screen/);
    expect(text("trip_check_in", "expired")).toMatch(/driver to record you/);
    expect(text("route_enrollment", "expired")).toMatch(/route code/);
  });

  it("never suggests another kind of code, which could bypass staff approval", () => {
    for (const problem of problems) {
      expect(text("guardian_link", problem)).not.toMatch(/route code|check-in/i);
      expect(text("route_enrollment", problem)).not.toMatch(/guardian|check-in/i);
      expect(text("trip_check_in", problem)).not.toMatch(/guardian|route code/i);
    }
  });

  it("an unavailable code states no specific cause", () => {
    for (const purpose of ["route_enrollment", "guardian_link", "trip_check_in", undefined] as const) {
      expect(text(purpose, "unavailable")).not.toMatch(/approv|isn't open|doesn't exist/i);
    }
  });
});
