import { describe, expect, it } from "vitest";
import activeRunConflict from "../fixtures/tripEvent.activeRunConflict.json" with { type: "json" };
import endAccepted from "../fixtures/tripEvent.endRun.accepted.json" with { type: "json" };
import endRequest from "../fixtures/tripEvent.endRun.request.json" with { type: "json" };
import endRunCancelled from "../fixtures/tripEvent.endRun.runCancelled.json" with { type: "json" };
import startPrepared from "../fixtures/tripEvent.startRun.prepared.json" with { type: "json" };
import startAccepted from "../fixtures/tripEvent.startRun.accepted.json" with { type: "json" };
import startRequest from "../fixtures/tripEvent.startRun.request.json" with { type: "json" };
import { tripEventFixtureFiles } from "./tripEventFixtures.js";
import { endOfLocalDayMs, isValidTimeZone, localDate, validateTripEventRequest } from "./tripEvents.js";

const json: Record<keyof typeof tripEventFixtureFiles, unknown> = {
  "tripEvent.startRun.request": startRequest,
  "tripEvent.startRun.accepted": startAccepted,
  "tripEvent.startRun.prepared": startPrepared,
  "tripEvent.endRun.request": endRequest,
  "tripEvent.endRun.accepted": endAccepted,
  "tripEvent.activeRunConflict": activeRunConflict,
  "tripEvent.endRun.runCancelled": endRunCancelled,
};

describe("trip-event fixtures", () => {
  it.each(Object.keys(tripEventFixtureFiles) as (keyof typeof tripEventFixtureFiles)[])(
    "fixtures/%s.json matches the typed fixture (run `bun run fixtures` if not)",
    (name) => {
      expect(json[name]).toEqual(tripEventFixtureFiles[name]);
    },
  );

  it("the canonical requests validate", () => {
    expect(validateTripEventRequest(startRequest)).toEqual({ ok: true, request: startRequest });
    expect(validateTripEventRequest(endRequest)).toEqual({ ok: true, request: endRequest });
    expect(validateTripEventRequest({ ...endRequest, lastRunSequence: null }).ok).toBe(true);
  });
});

describe("validateTripEventRequest", () => {
  it.each([
    ["unknown type", { ...startRequest, type: "patchRow" }],
    ["requestId not a UUID", { ...startRequest, requestId: "1" }],
    ["missing grant", { ...startRequest, driverOperatingGrant: undefined }],
    ["short grant (a PIN is not a grant)", { ...startRequest, driverOperatingGrant: "1234" }],
    ["impossible date", { ...startRequest, serviceDate: "2026-02-30" }],
    ["ISO time as date", { ...startRequest, serviceDate: "2026-11-25T08:00:00Z" }],
    ["unknown time zone", { ...startRequest, serviceTimezone: "Mars/Olympus" }],
    ["fractional time", { ...startRequest, capturedAtMs: 1795608000.5 }],
    ["negative lastRunSequence", { ...endRequest, lastRunSequence: -1 }],
    ["missing lastRunSequence", { ...endRequest, lastRunSequence: undefined }],
    ["missing runId", { ...endRequest, runId: "" }],
  ])("rejects %s", (_label, body) => {
    expect(validateTripEventRequest(body)).toMatchObject({ ok: false, code: "INVALID_REQUEST" });
  });

  it("rejects another schema version distinctly", () => {
    expect(validateTripEventRequest({ ...startRequest, schemaVersion: 2 })).toMatchObject({
      ok: false,
      code: "UNSUPPORTED_SCHEMA_VERSION",
    });
  });

  it("drops fields outside the contract, such as a caller-asserted deviceId or driverId", () => {
    const checked = validateTripEventRequest({ ...startRequest, deviceId: "x", driverId: "y" });
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(Object.keys(checked.request)).not.toContain("deviceId");
    expect(Object.keys(checked.request)).not.toContain("driverId");
  });
});

describe("localDate", () => {
  it("uses the service time zone, not UTC", () => {
    // 2026-11-26 03:00 UTC is still 25 November in New York.
    const atMs = Date.UTC(2026, 10, 26, 3, 0, 0);
    expect(localDate(atMs, "America/New_York")).toBe("2026-11-25");
    expect(localDate(atMs, "UTC")).toBe("2026-11-26");
  });
});

describe("endOfLocalDayMs", () => {
  it("covers every zone the validator accepts, and the validator stops short of ±24:00", () => {
    expect(isValidTimeZone("+23:59")).toBe(true);
    expect(isValidTimeZone("-23:59")).toBe(true);
    expect(isValidTimeZone("+24:00")).toBe(false);
  });

  it.each([
    // Ordinary day, and both daylight-saving changes in New York (23 h and 25 h days).
    ["2026-11-25", "America/New_York", Date.UTC(2026, 10, 26, 5)],
    ["2026-03-08", "America/New_York", Date.UTC(2026, 2, 9, 4)],
    ["2026-11-01", "America/New_York", Date.UTC(2026, 10, 2, 5)],
    ["2026-11-25", "UTC", Date.UTC(2026, 10, 26)],
    ["2026-11-25", "Pacific/Kiritimati", Date.UTC(2026, 10, 25, 10)],
    // Santiago skips local midnight on 6 September: 00:00 becomes 01:00 (-04 to -03).
    ["2026-09-05", "America/Santiago", Date.UTC(2026, 8, 6, 4)],
    // Santiago falls back at midnight on 5 April: 00:00 -03 becomes 23:00 -04 on the 4th, so the 4th runs 25 h.
    ["2026-04-04", "America/Santiago", Date.UTC(2026, 3, 5, 4)],
    ["2026-04-05", "America/Santiago", Date.UTC(2026, 3, 6, 4)],
    // Numeric offsets the time-zone validator accepts, out to its limits.
    ["2026-11-25", "+16:00", Date.UTC(2026, 10, 25, 8)],
    ["2026-11-25", "+23:59", Date.UTC(2026, 10, 25, 0, 1)],
    ["2026-11-25", "-23:59", Date.UTC(2026, 10, 26, 23, 59)],
  ])("%s in %s ends when the next local date begins", (date, zone, expected) => {
    const end = endOfLocalDayMs(date, zone);
    expect(end).toBe(expected);
    expect(localDate(end - 1, zone)).toBe(date);
    expect(localDate(end, zone)).not.toBe(date);
  });
});
