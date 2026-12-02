import { type InvitationListPurpose, type InvitationScope, type StudentIdentity, studentRecordReference } from "@itssb/contracts";
import { DIRECTION_LABEL } from "./format";

/** A student record's short reference, for scanning a list. */
export function recordLabel(reference: string): string {
  return `Record ${reference}`;
}

/**
 * A student record's short reference and its full record ID, written the same
 * way on the Students page, above a chosen student's invitations and in the
 * revoke confirmation. The full ID is unique, so staff can always check the
 * exact record, whatever the short reference.
 */
export function studentRecordLabel(studentId: string): string {
  return fullRecordLabel(studentRecordReference(studentId), studentId);
}

/** The short reference with the full record ID, in the one format every page uses. */
function fullRecordLabel(reference: string, studentId: string): string {
  return `${recordLabel(reference)} (full ID ${studentId})`;
}

/**
 * How staff tell a student from others with the same name, in one line: the
 * record reference (with the full record ID when `full`), and what the staff
 * Students page already shows (approved routes and stops, guardians, own
 * account), nothing more.
 */
export function studentDetail(identity: StudentIdentity, full = false): string {
  const routes = identity.routes.length > 0
    ? identity.routes.map((r) => `${r.routeLabel ?? "Route name not loaded"}, ${r.stopLabel ?? "stop not loaded"}`).join("; ")
    : "Not on a route";
  const guardians = identity.guardians.length > 0 ? `guardians: ${identity.guardians.join(", ")}` : "no linked guardians";
  return [
    full ? fullRecordLabel(identity.reference, identity.studentId) : recordLabel(identity.reference),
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
 * Advice on a student match when other records look alike (the same stops,
 * guardians and own-account status), counted by the server wherever they fall
 * in the matches; "at least" when not every record with the name was read.
 * Never a block: the full record ID shows once staff choose.
 */
export function lookAlikeAdvice(identity: StudentIdentity): string | null {
  if (identity.lookalikes === 0) return null;
  const n = identity.lookalikes;
  return `${identity.namesakesComplete ? "" : "At least "}${n} other record${n === 1 ? " looks" : "s look"} alike: same routes, stops and guardians.`;
}

/** A plain note about matches sharing a name. */
export interface LookAlikeNote {
  /** The shared name, as the first match on the page spells it. */
  name: string;
  text: string;
}

/**
 * Notes for matches that share a name. For students the server counts other
 * records with the name wherever they fall in the matches, so one on another
 * page is never missed. `elsewhere` says where the rest are when not all of
 * them are listed here.
 */
export function lookAlikeNotes(
  scopes: InvitationScope[],
  purpose: InvitationListPurpose,
  paged: boolean,
  elsewhere = "not all on this page of matches",
): LookAlikeNote[] {
  const groups = new Map<string, InvitationScope[]>();
  for (const scope of scopes) {
    const name = scope.label.trim().toLocaleLowerCase();
    groups.set(name, [...(groups.get(name) ?? []), scope]);
  }
  const notes: LookAlikeNote[] = [];
  for (const group of groups.values()) {
    const name = group[0]!.label;
    if (purpose === "route_enrollment") {
      if (group.length < 2) continue;
      const details = group.map((scope) => scopeDetail(scope) ?? "");
      const named = `${group.length} matches${paged ? " on this page" : ""} are named ${name}`;
      notes.push({
        name,
        text: new Set(details).size < details.length
          ? `${named}, and some look the same here. Compare them on the Routes page before choosing.`
          : `${named}. Check their directions before choosing.`,
      });
      continue;
    }
    const known = group.flatMap((scope) => scope.student ? [scope.student] : []);
    const total = Math.max(group.length, ...known.map((identity) => identity.namesakes + 1));
    const complete = known.every((identity) => identity.namesakesComplete);
    if (total < 2 && complete) continue;
    const count = `${complete ? total : `At least ${total}`} records are named ${name}${total > group.length || !complete ? `, ${elsewhere}` : ""}.`;
    notes.push({
      name,
      text: known.length < group.length
        ? `${count} Some details didn't load here. Check them on the Students page before choosing.`
        : `${count} Check the record reference before choosing; the full record ID shows once you choose.`,
    });
  }
  return notes;
}
