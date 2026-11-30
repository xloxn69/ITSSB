import type { AssignmentSummary } from "./model";

export interface ChildTrips {
  key: string;
  label: string;
  trips: AssignmentSummary[];
}

/** Missing identity stays separate: names and route labels never establish a child. */
export function childTrips(assignments: readonly AssignmentSummary[]): ChildTrips[] {
  const groups = new Map<string, ChildTrips>();
  for (const assignment of assignments) {
    const key = assignment.studentId ? `student:${assignment.studentId}` : `assignment:${assignment.assignmentId}`;
    const group = groups.get(key) ?? { key, label: assignment.studentDisplayName, trips: [] };
    group.trips.push(assignment);
    groups.set(key, group);
  }
  const result = [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
  for (const group of result) {
    const sameName = result.filter(other => other.trips[0]!.studentDisplayName === group.trips[0]!.studentDisplayName);
    if (sameName.length > 1) group.label += ` · School record ${sameName.indexOf(group) + 1}`;
  }
  return result;
}

export function directionTitle(assignment: AssignmentSummary): string {
  return assignment.direction === "to_school" ? "To school" : assignment.direction === "from_school" ? "From school" : "Direction unavailable";
}

export function tripTitle(assignment: AssignmentSummary, siblings: readonly AssignmentSummary[]): string {
  const label = `${directionTitle(assignment)} · ${assignment.routeLabel} · ${assignment.stopLabel}`;
  const same = siblings.filter(other => directionTitle(other) === directionTitle(assignment) && other.routeLabel === assignment.routeLabel && other.stopLabel === assignment.stopLabel)
    .sort((a, b) => a.assignmentId.localeCompare(b.assignmentId));
  return same.length > 1 ? `${label} · Trip ${same.findIndex(other => other.assignmentId === assignment.assignmentId) + 1}` : label;
}
