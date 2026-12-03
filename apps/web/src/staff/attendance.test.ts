import type { StaffTripPageResult } from "@itssb/contracts";
import { legacyRunAttendance, mixedRecentRuns, recordedRunAttendance } from "@itssb/contracts/fixtures";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AttendancePage, RunAttendancePage } from "./EnrollmentPages";
import { dateTime } from "./format";
import { queryState, type StaffSource } from "./source";
import { useStaffQuery } from "./ui";
import { useTripHistory } from "./useTripHistory";
vi.mock("./useTripHistory", () => ({ useTripHistory: vi.fn<typeof useTripHistory>() }));

vi.mock("./ui", async (importOriginal) => ({
  ...await importOriginal<typeof import("./ui")>(),
  useStaffQuery: vi.fn<typeof useStaffQuery>(),
}));

const source: StaffSource = {
  serverTime: async () => { throw new Error("Unexpected time check"); },
  watch: () => () => {},
  mutate: async () => { throw new Error("Unexpected mutation"); },
  act: async () => { throw new Error("Unexpected action"); },
};

function receive(value: unknown) {
  vi.mocked(useTripHistory).mockReturnValue({ state: { kind: "ready", value: value as Extract<StaffTripPageResult, { status: "ready" }> }, filter: "", page: 1, dates: { from: "", through: "" }, order: "receipt", scope: {}, recordContext: "", changeScope: () => {}, changeRecordContext: () => {}, changeDates: () => {}, changeOrder: () => {},
    setFilter: () => {}, first: () => {}, previous: () => {}, next: () => {} });
  vi.mocked(useStaffQuery).mockReturnValue({ state: { kind: "ready", value }, receivedAtWallMs: 0, retry: () => {} });
}

afterEach(() => vi.clearAllMocks());

describe("staff historical attendance rendering", () => {
  it("keeps mixed trips reachable, shows the captured denominator, and hides the legacy placeholder", () => {
    receive(mixedRecentRuns);
    const html = renderToStaticMarkup(createElement(AttendancePage, { source }));
    expect(html).toContain("1 of 3");
    expect(html).toContain("0 recorded · expected count unavailable");
    expect(html).toContain("#/staff/attendance/demo_run_legacy");
    expect(html).toContain('data-label="Started">Start time unrecorded');
    expect(html).not.toContain("0 of 0");
  });

  it("shows the bus-recorded start for a delayed receipt and preserves the server time separately", () => {
    const row = { ...mixedRecentRuns.runs[0]!, startCapturedAtMs: 1795597200000, receivedAtMs: 1795608300000 };
    receive({ ...mixedRecentRuns, runs: [row] });
    const html = renderToStaticMarkup(createElement(AttendancePage, { source }));
    expect(html).toContain(`data-label="Started">${dateTime(row.startCapturedAtMs)}`);
    expect(html).toContain(`data-label="Server receipt">${dateTime(row.receivedAtMs)}`);
    expect(html).not.toContain(dateTime(row.startedAtMs));
  });

  it("labels a trip's recorded start and server acceptance separately", () => {
    const { startedAtMs, startCapturedAtMs, runId } = recordedRunAttendance;
    receive(recordedRunAttendance);
    const html = renderToStaticMarkup(createElement(RunAttendancePage, { source, runId }));
    expect(html).toContain(`Started ${dateTime(startCapturedAtMs)}`);
    expect(html).toContain(`Server accepted start ${dateTime(startedAtMs)}`);
  });

  it("labels the legacy acceptance time without presenting it as the actual start", () => {
    receive({ ...legacyRunAttendance, history: [
      { kind: "started", atMs: legacyRunAttendance.startedAtMs, driverName: "Dana Driver", busLabel: null },
      ...legacyRunAttendance.history,
    ] });
    const html = renderToStaticMarkup(createElement(RunAttendancePage, { source, runId: legacyRunAttendance.runId }));
    expect(html).toContain("Start time unrecorded");
    expect(html).toContain(`Server accepted start ${dateTime(legacyRunAttendance.startedAtMs)}`);
    expect(html).toContain("Server accepted start on a bus not recorded");
  });

  it("treats an older server's missing marker as unknown, even with a nonzero assignedCount", () => {
    const { expectedRosterAvailable: _marker, ...olderRun } = mixedRecentRuns.runs[0]!;
    receive({ ...mixedRecentRuns, runs: [{ ...olderRun, assignedCount: 42 }] });
    const html = renderToStaticMarkup(createElement(AttendancePage, { source }));
    expect(html).toContain("1 recorded · expected count unavailable");
    expect(html).not.toContain("of 42");
  });

  it("shows legacy events, authors, original and correction times without implying known membership", () => {
    receive(legacyRunAttendance);
    const html = renderToStaticMarkup(createElement(RunAttendancePage, { source, runId: legacyRunAttendance.runId }));
    expect(html).toContain("Expected roster unavailable");
    expect(html).toContain("historical membership is unknown");
    expect(html).toContain("Sam Example");
    expect(html).toContain("Checked in · Student QR claim");
    expect(html).toContain("Recorded as not boarded · Staff correction");
    expect(html).toContain("Dana Driver");
    expect(html).toContain("Mistaken scan");
    expect(html).toContain(dateTime(1795521700000));
    expect(html).toContain(dateTime(1795521900000));
    expect(html).not.toContain("No students are assigned");
    // Counts cover only students with records, in the right number, and never offer "nothing recorded".
    expect(html).toContain("Recorded attendance only: 1 student with records · 0 recorded boarded · 1 recorded not boarded. Records are reports, not a headcount.");
    expect(html).toContain("Showing the only student.");
    expect(html).not.toContain('value="none"');
  });

  it("offers correction beside an existing active record and keeps all history reachable, without post-run controls", () => {
    receive({ ...legacyRunAttendance, runState: "active", expectedRosterAvailable: true });
    const active = renderToStaticMarkup(createElement(RunAttendancePage, { source, runId: legacyRunAttendance.runId }));
    expect(active).toContain(">Correct attendance</button>");
    expect(active).toContain("History (2)");
    receive(legacyRunAttendance);
    const ended = renderToStaticMarkup(createElement(RunAttendancePage, { source, runId: legacyRunAttendance.runId }));
    expect(ended).not.toContain(">Correct attendance</button>");
    expect(ended).toContain("History (2)");
  });

  it("a legacy trip without events says no records, and an omitted marker is still unknown", () => {
    const { expectedRosterAvailable: _marker, ...olderTrip } = legacyRunAttendance;
    receive({ ...olderTrip, students: [{
      ...olderTrip.students[0], studentDisplayName: "Unverified Later", current: null, history: [],
    }] });
    const html = renderToStaticMarkup(createElement(RunAttendancePage, { source, runId: olderTrip.runId }));
    expect(html).toContain("Expected roster unavailable");
    expect(html).toContain("No attendance records for this trip");
    expect(html).not.toContain("No riders were expected");
    expect(html).not.toContain("Unverified Later");
  });

  it("distinguishes a captured empty roster from an unavailable legacy roster", () => {
    receive({ ...legacyRunAttendance, expectedRosterAvailable: true, students: [] });
    const html = renderToStaticMarkup(createElement(RunAttendancePage, { source, runId: legacyRunAttendance.runId }));
    expect(html).toContain("No riders were expected when this trip started");
    expect(html).not.toContain("Expected roster unavailable");
  });
});

describe("staff roster availability validation", () => {
  it("accepts optional boolean markers and older envelopes", () => {
    expect(queryState(legacyRunAttendance, "checkIns:runAttendance").kind).toBe("ready");
    expect(queryState(mixedRecentRuns, "checkIns:recentRuns").kind).toBe("ready");
    const { expectedRosterAvailable: _marker, ...olderTrip } = legacyRunAttendance;
    expect(queryState(olderTrip, "checkIns:runAttendance").kind).toBe("ready");
  });

  it("accepts recorded start times and rejects invalid ones", () => {
    expect(queryState(recordedRunAttendance, "checkIns:runAttendance").kind).toBe("ready");
    expect(queryState({ ...recordedRunAttendance, startCapturedAtMs: "yesterday" }, "checkIns:runAttendance").kind).toBe("failed");
  });

  it.each(["false", null, 1])("rejects malformed availability %s instead of trusting its denominator", (marker) => {
    expect(queryState({ ...legacyRunAttendance, expectedRosterAvailable: marker }, "checkIns:runAttendance").kind).toBe("failed");
    expect(queryState({ ...mixedRecentRuns, runs: [{ ...mixedRecentRuns.runs[0], expectedRosterAvailable: marker }] }, "checkIns:recentRuns").kind).toBe("failed");
  });
});
