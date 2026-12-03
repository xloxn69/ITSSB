import type { RunAttendanceStudent } from "@itssb/contracts";
import { describe, expect, it } from "vitest";
import { type RosterFilters, rosterCounts, rosterMatches } from "./EnrollmentPages";

const record = (status: "boarded" | "not_boarded") => ({ checkInId: `fictional-${status}`, status, source: "staff_recorded" as const, recordedAtMs: 1000, receivedAtMs: 1000 });
const rider = (studentDisplayName: string, stopLabel: string, current: ReturnType<typeof record> | null): RunAttendanceStudent => ({
  assignmentId: `fictional-${studentDisplayName}`, studentDisplayName, stopLabel, seatLabel: null, driverNote: null,
  current, history: current ? [{ ...current, recordedByName: "Dana Driver", reason: null }] : [],
});
const all: RosterFilters = { name: "", stop: "", record: "" };
const roster = [
  rider("Zoë Fictional", "Maple Court", record("boarded")),
  rider("Jordan Example", "Oak & Pine", record("not_boarded")),
  rider("Sam Example", "Maple Court", null),
];

describe("trip roster filters", () => {
  it("matches typed names regardless of case and accents, within the chosen stop and record", () => {
    expect(roster.filter(s => rosterMatches(s, { ...all, name: "  zoe fic " })).map(s => s.studentDisplayName)).toEqual(["Zoë Fictional"]);
    expect(roster.filter(s => rosterMatches(s, { ...all, stop: "Maple Court" })).map(s => s.studentDisplayName)).toEqual(["Zoë Fictional", "Sam Example"]);
    expect(roster.filter(s => rosterMatches(s, { ...all, stop: "Maple Court", record: "none" })).map(s => s.studentDisplayName)).toEqual(["Sam Example"]);
    expect(roster.filter(s => rosterMatches(s, { ...all, name: "example", record: "not_boarded" })).map(s => s.studentDisplayName)).toEqual(["Jordan Example"]);
  });

  it("counts only what the loaded roster records", () => {
    expect(rosterCounts(roster)).toEqual({ riders: 3, boarded: 1, notBoarded: 1, nothing: 1 });
    expect(rosterCounts([])).toEqual({ riders: 0, boarded: 0, notBoarded: 0, nothing: 0 });
  });
});
