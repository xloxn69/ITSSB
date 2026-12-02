import type { InvitationScope, StudentIdentity } from "@itssb/contracts";
import { describe, expect, it } from "vitest";
import { lookAlikeNotes, studentDetail } from "./invitationIdentity";

const identity = (over: Partial<StudentIdentity> = {}): StudentIdentity => ({
  routes: [{ routeLabel: "Example route", stopLabel: "Oak & Pine" }], guardians: ["Pat Example"], hasOwnAccount: false, more: false, ...over,
});
const student = (scopeId: string, label: string, details: StudentIdentity): InvitationScope => ({ scopeId, label, direction: null, student: details });
const route = (scopeId: string, direction: "to_school" | "from_school"): InvitationScope => ({ scopeId, label: "Route 17", direction });

describe("student details", () => {
  it("names routes, stops, guardians and an own account, and never leaves a route unnamed", () => {
    expect(studentDetail(identity())).toBe("Example route, Oak & Pine · guardians: Pat Example");
    expect(studentDetail(identity({
      routes: [{ routeLabel: null, stopLabel: "Maple Court" }, { routeLabel: "Harbor Loop", stopLabel: "Cedar Park" }],
      guardians: [], hasOwnAccount: true, more: true,
    }))).toBe("Route name not loaded, Maple Court; Harbor Loop, Cedar Park · no linked guardians · has own account · more on the Students page");
    expect(studentDetail(identity({ routes: [], guardians: [] }))).toBe("Not on a route · no linked guardians");
  });
});

describe("look-alike matches", () => {
  it("says when same-name students differ only by their details", () => {
    const scopes = [student("a", "Sam Example", identity()), student("b", "sam example ", identity({ guardians: [] })), student("c", "Zuri Example", identity())];
    expect(lookAlikeNotes(scopes, "guardian_link", false)).toEqual([
      "2 matches are named Sam Example. Check their routes, stops and guardians before choosing.",
    ]);
  });

  it("says plainly when same-name students look the same here, or have no details to compare", () => {
    expect(lookAlikeNotes([student("a", "Sam Example", identity()), student("b", "Sam Example", identity())], "guardian_link", true)).toEqual([
      "2 matches on this page are named Sam Example, and some look the same here. Compare them on the Students page before choosing.",
    ]);
    const bare: InvitationScope[] = [{ scopeId: "a", label: "Sam Example", direction: null }, { scopeId: "b", label: "Sam Example", direction: null }];
    expect(lookAlikeNotes(bare, "guardian_link", false)[0]).toContain("look the same here");
  });

  it("tells same-name routes apart by direction, and says when even that matches", () => {
    expect(lookAlikeNotes([route("a", "to_school"), route("b", "from_school")], "route_enrollment", false)).toEqual([
      "2 matches are named Route 17. Check their directions before choosing.",
    ]);
    expect(lookAlikeNotes([route("a", "to_school"), route("b", "to_school")], "route_enrollment", false)).toEqual([
      "2 matches are named Route 17, and some look the same here. Compare them on the Routes page before choosing.",
    ]);
    expect(lookAlikeNotes([route("a", "to_school")], "route_enrollment", false)).toEqual([]);
  });
});
