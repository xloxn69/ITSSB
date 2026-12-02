import type { InvitationListPurpose, InvitationScope, StudentIdentity } from "@itssb/contracts";
import { DIRECTION_LABEL } from "./format";

/**
 * How staff tell a student from others with the same name, in one line: what
 * the staff Students page already shows (approved routes and stops, guardians,
 * own account), nothing more.
 */
export function studentDetail(identity: StudentIdentity): string {
  const routes = identity.routes.length > 0
    ? identity.routes.map((r) => `${r.routeLabel ?? "Route name not loaded"}, ${r.stopLabel}`).join("; ")
    : "Not on a route";
  const guardians = identity.guardians.length > 0 ? `guardians: ${identity.guardians.join(", ")}` : "no linked guardians";
  return [
    routes,
    guardians,
    ...(identity.hasOwnAccount ? ["has own account"] : []),
    ...(identity.more ? ["more on the Students page"] : []),
  ].join(" · ");
}

/** A student's details or a route's direction, or null when the server sent neither. */
export function scopeDetail(scope: Pick<InvitationScope, "direction" | "student">): string | null {
  if (scope.student) return studentDetail(scope.student);
  return scope.direction ? DIRECTION_LABEL[scope.direction] : null;
}

/**
 * Plain notes for matches on this page that share a name. When even their
 * details are the same (or missing), staff are sent to the page that shows
 * the full record before choosing.
 */
export function lookAlikeNotes(scopes: InvitationScope[], purpose: InvitationListPurpose, paged: boolean): string[] {
  const groups = new Map<string, InvitationScope[]>();
  for (const scope of scopes) {
    const name = scope.label.trim().toLocaleLowerCase();
    groups.set(name, [...(groups.get(name) ?? []), scope]);
  }
  const student = purpose === "guardian_link";
  const notes: string[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const details = group.map((scope) => scopeDetail(scope) ?? "");
    const named = `${group.length} matches${paged ? " on this page" : ""} are named ${group[0]!.label}`;
    notes.push(new Set(details).size < details.length
      ? `${named}, and some look the same here. Compare them on the ${student ? "Students" : "Routes"} page before choosing.`
      : `${named}. Check their ${student ? "routes, stops and guardians" : "directions"} before choosing.`);
  }
  return notes;
}
