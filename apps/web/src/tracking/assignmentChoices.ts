import type { AssignmentSummary } from "./model";

export interface ChildTrips {
  key: string;
  label: string;
  trips: AssignmentSummary[];
}

export function familyStudentTitle(assignment: AssignmentSummary): string {
  return assignment.familyLabel ? `${assignment.studentDisplayName} · ${assignment.familyLabel}` : assignment.studentDisplayName;
}

/** Missing identity stays separate: names and route labels never establish a child. */
export function childTrips(assignments: readonly AssignmentSummary[]): ChildTrips[] {
  const groups = new Map<string, ChildTrips>();
  for (const assignment of assignments) {
    const key = assignment.studentId ? `student:${assignment.studentId}` : `assignment:${assignment.assignmentId}`;
    const label = familyStudentTitle(assignment);
    const group = groups.get(key) ?? { key, label, trips: [] };
    group.trips.push(assignment);
    groups.set(key, group);
  }
  const ordered = [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
  const reserved = new Set(ordered.map(group => group.label));
  const nextNumber = new Map<string, number>();
  return ordered.map(group => {
    if (!ordered.some(other => other.key !== group.key && other.label === group.label)) return group;
    let number = nextNumber.get(group.label) ?? 1;
    let label = `${group.label} · School record ${number}`;
    while (reserved.has(label)) {
      number++;
      label = `${group.label} · School record ${number}`;
    }
    reserved.add(label);
    nextNumber.set(group.label, number + 1);
    return { ...group, label };
  });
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
