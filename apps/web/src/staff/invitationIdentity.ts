import { type InvitationListPurpose, type InvitationScope, type StudentIdentity, studentRecordReference } from "@itssb/contracts";
import { DIRECTION_LABEL } from "./format";

/** How a student record's short reference reads, on the Students page and on invitation lists alike. */
export function recordLabel(reference: string): string {
  return `Record ${reference}`;
}

/** A student record's reference label, from its record ID: the one invitation lists show for it. */
export function studentRecordLabel(studentId: string): string {
  return recordLabel(studentRecordReference(studentId));
}

/**
 * How staff tell a student from others with the same name, in one line: the
 * record reference and what the staff Students page already shows (approved
 * routes and stops, guardians, own account), nothing more.
 */
export function studentDetail(identity: StudentIdentity): string {
  const routes = identity.routes.length > 0
    ? identity.routes.map((r) => `${r.routeLabel ?? "Route name not loaded"}, ${r.stopLabel}`).join("; ")
    : "Not on a route";
  const guardians = identity.guardians.length > 0 ? `guardians: ${identity.guardians.join(", ")}` : "no linked guardians";
  return [
    recordLabel(identity.reference),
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
 * The records that look exactly like this one, even by record reference,
 * with this one first; empty when the reference tells them apart. Only then
 * is revoking blocked: staff open each record instead.
 */
export function indistinguishableRecords(identity: StudentIdentity): string[] {
  const same = identity.lookalikes.filter((other) => other.reference === identity.reference).map((other) => other.studentId);
  return same.length > 0 ? [identity.studentId, ...same] : [];
}

/** A plain note about matches sharing a name, with the records to open when they can't be told apart. */
export interface LookAlikeNote {
  /** The shared name, as the first match on the page spells it. */
  name: string;
  text: string;
  /** Student record IDs to open, in order; empty unless revoking is blocked for them. */
  records: string[];
}

/**
 * Notes for matches that share a name. For students the server counts other
 * records with the name and the ones that also look the same, wherever they
 * fall in the matches, so a twin on another page is never missed.
 */
export function lookAlikeNotes(scopes: InvitationScope[], purpose: InvitationListPurpose, paged: boolean): LookAlikeNote[] {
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
        records: [],
      });
      continue;
    }
    const known = group.flatMap((scope) => scope.student ? [scope.student] : []);
    const total = Math.max(group.length, ...known.map((identity) => identity.namesakes + 1));
    const complete = known.every((identity) => identity.namesakesComplete);
    if (total < 2 && complete) continue;
    const count = `${complete ? total : `${total} or more`} records are named ${name}${total > group.length || !complete ? ", not all on this page of matches" : ""}.`;
    const blocked = [...new Set(known.flatMap(indistinguishableRecords))];
    if (blocked.length > 0) {
      notes.push({ name, text: `${count} Some can't be told apart here, even by record reference, so their invitations can't be revoked here. Open each record to check.`, records: blocked });
    } else if (known.length < group.length) {
      notes.push({ name, text: `${count} Some details didn't load here. Check them on the Students page before choosing.`, records: [] });
    } else if (known.some((identity) => identity.lookalikes.length > 0)) {
      notes.push({ name, text: `${count} Some have the same routes, stops and guardians, so only the record reference tells them apart. Check it on the Students page before choosing.`, records: [] });
    } else {
      notes.push({ name, text: `${count} Check their record references, routes, stops and guardians before choosing.`, records: [] });
    }
  }
  return notes;
}
