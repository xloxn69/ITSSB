import { preparedStartRun } from "@itssb/contracts/fixtures";
import { describe, expect, it } from "vitest";
import { tripCaption } from "./tripIdentity";

describe("school-local trip identity", () => {
  it("distinguishes an overnight start from the saved service date", () => {
    const tripIdentity = {
      ...preparedStartRun.tripIdentity,
      serviceTimezone: "America/New_York",
      serviceDate: "2026-11-25",
      startedAtMs: Date.UTC(2026, 10, 26, 5, 1),
    };
    const date = new Intl.DateTimeFormat(undefined, {
      month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York",
    });
    const startDay = date.format(tripIdentity.startedAtMs);
    const serviceDay = date.format(Date.UTC(2026, 10, 25, 12));
    const caption = tripCaption({ tripIdentity });
    expect(caption).toContain(`Service date ${serviceDay}`);
    expect(caption).toContain(`Started ${startDay} at `);
  });
});
