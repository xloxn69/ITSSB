import { myAssignmentsFamilyLabels, myAssignmentsReady } from "@itssb/contracts/fixtures";
import { TrackStore, type TrackingSource } from "./store";
import { describe, expect, it } from "vitest";
import { assignmentsSnapshot } from "./mapping";
import { childTrips, tripTitle } from "./assignmentChoices";
import type { AssignmentSummary } from "./model";

describe("authorized child and trip context", () => {
  it("preserves explicit identity and direction without deriving them from names", () => {
    const snapshot = assignmentsSnapshot({ schemaVersion: 1, status: "ready", serverNowMs: 1000, assignments: [
      { assignmentId: "am", relationship: "guardian", studentDisplayName: "Sam Fictional", routeLabel: "Afternoon in the label", stopLabel: "Oak", studentId: "child-one", direction: "to_school" },
      { assignmentId: "pm", relationship: "guardian", studentDisplayName: "Sam Fictional", routeLabel: "Afternoon in the label", stopLabel: "Oak", studentId: "child-one", direction: "from_school" },
      { assignmentId: "sibling", relationship: "guardian", studentDisplayName: "Sam Fictional", routeLabel: "Afternoon in the label", stopLabel: "Oak", studentId: "child-two", direction: "to_school" },
    ] });
    expect(snapshot).toMatchObject({ assignments: [
      { studentId: "child-one", direction: "to_school" }, { studentId: "child-one", direction: "from_school" },
      { studentId: "child-two", direction: "to_school" },
    ] });
  });

  it("keeps school labels with their child after another same-name record is removed", () => {
    const snapshot = assignmentsSnapshot(myAssignmentsFamilyLabels);
    if (snapshot.kind !== "ready") throw new Error("Expected ready assignments");
    expect(childTrips(snapshot.assignments).map(child => child.label)).toEqual(["Sam Example · Sam A", "Sam Example · Sam B"]);
    expect(childTrips(snapshot.assignments.slice(1)).map(child => child.label)).toEqual(["Sam Example · Sam B"]);
  });

  it("keeps generated suffixes distinct from literal school labels", () => {
    const base: AssignmentSummary = { assignmentId: "am", studentId: "one", relationship: "guardian",
      studentDisplayName: "Sam Fictional", familyLabel: "A", routeLabel: "Route 17", stopLabel: "Oak" };
    const assignments = [
      base,
      { ...base, assignmentId: "pm", studentId: "two" },
      { ...base, assignmentId: "sibling", studentId: "three", familyLabel: "A · School record 1" },
    ];
    expect(new Set(childTrips(assignments).map(child => child.label)).size).toBe(3);
  });

  it("groups directions by child identity and distinguishes equal names and equal trips", () => {
    const base: AssignmentSummary = { assignmentId: "am", studentId: "one", direction: "to_school", relationship: "guardian", studentDisplayName: "Sam Fictional", routeLabel: "Route 17", stopLabel: "Oak" };
    const choices = [base, { ...base, assignmentId: "pm", direction: "from_school" as const }, { ...base, assignmentId: "sibling", studentId: "two" }];
    const groups = childTrips(choices);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.trips.map(a => a.assignmentId)).toEqual(["am", "pm"]);
    expect(new Set(groups.map(g => g.label)).size).toBe(2);
    expect(childTrips([...choices].reverse()).map(g => [g.key, g.label])).toEqual(groups.map(g => [g.key, g.label]));
    expect(tripTitle(base, groups[0]!.trips)).not.toBe(tripTitle(choices[1]!, groups[0]!.trips));
    const duplicate = { ...base, assignmentId: "other" };
    expect(tripTitle(base, [base, duplicate])).not.toBe(tripTitle(duplicate, [base, duplicate]));
  });

  it("does not merge legacy equal-name assignments or invent a direction", () => {
    const legacy: AssignmentSummary = { assignmentId: "one", relationship: "self", studentDisplayName: "Sam Fictional", routeLabel: "Morning", stopLabel: "Oak" };
    const groups = childTrips([legacy, { ...legacy, assignmentId: "two" }]);
    expect(groups).toHaveLength(2);
    expect(tripTitle(legacy, [legacy])).toContain("Direction unavailable");
  });
});


describe("revocation update ordering", () => {
  for (const denial of ["run", "route", "assignments"] as const) {
    it(`does not choose another child when ${denial} denies before removal`, () => {
      if (myAssignmentsReady.status !== "ready") throw new Error("Expected ready assignment fixture");
      const first = myAssignmentsReady.assignments[0]!;
      const second = { ...first, assignmentId: "second-child", studentId: "another-child" };
      let assignments: (raw: unknown) => void = () => {};
      let run: (raw: unknown) => void = () => {};
      let route: (raw: unknown) => void = () => {};
      const source: TrackingSource = {
        assignments(emit) { assignments = emit; return () => {}; },
        run(_id, emit) { run = emit; return () => {}; },
        route(_id, emit) { route = emit; return () => {}; },
        serverTime: async () => 1000,
      };
      const store = new TrackStore(source);
      store.start();
      assignments({ ...myAssignmentsReady, assignments: [first, second] });
      expect(store.selectedAssignmentId).toBe(first.assignmentId);
      const refused = { schemaVersion: 1, status: "access_unavailable", reason: "not_permitted", serverNowMs: 1000 };
      ({ run, route, assignments })[denial](refused);
      expect(store.selectedAssignmentId).toBeNull();
      assignments({ ...myAssignmentsReady, assignments: [second] });
      expect(store.state.kind).toBe("access_unavailable");
      expect(store.requestedTripUnavailable).toBe(true);
      expect(store.selectedAssignmentId).toBeNull();
      store.select(second.assignmentId);
      expect(store.selectedAssignmentId).toBe(second.assignmentId);
      store.stop();
    });
  }
});
