import { type InvitationScope, type StudentIdentity, studentRecordReference } from "@itssb/contracts";
import { describe, expect, it } from "vitest";
import { indistinguishableRecords, lookAlikeNotes, studentDetail, studentRecordLabel } from "./invitationIdentity";

const identity = (over: Partial<StudentIdentity> = {}): StudentIdentity => ({
  studentId: "fictional-student-a", reference: "A5C-K1W", routes: [{ routeLabel: "Example route", stopLabel: "Oak & Pine" }], guardians: ["Pat Example"],
  hasOwnAccount: false, more: false, namesakes: 0, namesakesComplete: true, lookalikes: [], ...over,
});
const student = (scopeId: string, label: string, details: StudentIdentity): InvitationScope => ({ scopeId, label, direction: null, student: details });
const route = (scopeId: string, direction: "to_school" | "from_school"): InvitationScope => ({ scopeId, label: "Route 17", direction });

describe("student details", () => {
  it("lead with the record reference the Students page shows, then routes, stops, guardians and own account", () => {
    expect(studentRecordLabel("fictional-student-sam")).toBe(`Record ${studentRecordReference("fictional-student-sam")}`);
    expect(studentDetail(identity())).toBe("Record A5C-K1W · Example route, Oak & Pine · guardians: Pat Example");
    expect(studentDetail(identity({
      routes: [{ routeLabel: null, stopLabel: "Maple Court" }, { routeLabel: "Harbor Loop", stopLabel: "Cedar Park" }],
      guardians: [], hasOwnAccount: true, more: true,
    }))).toBe("Record A5C-K1W · Route name not loaded, Maple Court; Harbor Loop, Cedar Park · no linked guardians · has own account · more on the Students page");
    expect(studentDetail(identity({ routes: [], guardians: [] }))).toBe("Record A5C-K1W · Not on a route · no linked guardians");
  });

  it("block revoking only when another record looks the same even by reference", () => {
    expect(indistinguishableRecords(identity({ lookalikes: [{ studentId: "fictional-student-b", reference: "MCH-Q7G" }] }))).toEqual([]);
    expect(indistinguishableRecords(identity({ lookalikes: [{ studentId: "fictional-student-b", reference: "A5C-K1W" }] })))
      .toEqual(["fictional-student-a", "fictional-student-b"]);
  });
});

describe("look-alike matches", () => {
  it("counts same-name records from the server, including ones on other pages of matches", () => {
    const scopes = [
      student("a", "Sam Example", identity({ studentId: "a", namesakes: 2 })),
      student("b", "Sam Example", identity({ studentId: "b", reference: "MCH-Q7G", guardians: [], namesakes: 2 })),
      student("c", "Zuri Example", identity({ studentId: "c", reference: "Z00-000" })),
    ];
    expect(lookAlikeNotes(scopes, "guardian_link", true)).toEqual([{
      name: "Sam Example",
      text: "3 records are named Sam Example, not all on this page of matches. Check their record references, routes, stops and guardians before choosing.",
      records: [],
    }]);
    // One record alone on this page still warns when the server knows of another.
    expect(lookAlikeNotes([student("a", "Sam Example", identity({ namesakes: 1 }))], "guardian_link", true)[0]?.text)
      .toBe("2 records are named Sam Example, not all on this page of matches. Check their record references, routes, stops and guardians before choosing.");
    expect(lookAlikeNotes([student("a", "Sam Example", identity({ namesakes: 11, namesakesComplete: false }))], "guardian_link", true)[0]?.text)
      .toMatch(/^12 or more records are named Sam Example, not all on this page of matches\./);
    expect(lookAlikeNotes([scopes[2]!], "guardian_link", false)).toEqual([]);
  });

  it("says when same-name records differ only by reference, and blocks those that don't even differ by that", () => {
    const twin = { studentId: "b", reference: "MCH-Q7G" };
    expect(lookAlikeNotes([student("a", "Sam Example", identity({ studentId: "a", namesakes: 1, lookalikes: [twin] }))], "guardian_link", true)[0]?.text)
      .toBe("2 records are named Sam Example, not all on this page of matches. Some have the same routes, stops and guardians, so only the record reference tells them apart. Check it on the Students page before choosing.");
    const same = { studentId: "b", reference: "A5C-K1W" };
    expect(lookAlikeNotes([
      student("a", "Kai Example", identity({ studentId: "a", namesakes: 1, lookalikes: [same] })),
      student("b", "Kai Example", identity({ studentId: "b", namesakes: 1, lookalikes: [{ studentId: "a", reference: "A5C-K1W" }] })),
    ], "guardian_link", false)).toEqual([{
      name: "Kai Example",
      text: "2 records are named Kai Example. Some can't be told apart here, even by record reference, so their invitations can't be revoked here. Open each record to check.",
      records: ["a", "b"],
    }]);
    const bare: InvitationScope[] = [{ scopeId: "a", label: "Sam Example", direction: null }, { scopeId: "b", label: "Sam Example", direction: null }];
    expect(lookAlikeNotes(bare, "guardian_link", false)[0]?.text).toBe("2 records are named Sam Example. Some details didn't load here. Check them on the Students page before choosing.");
  });

  it("tells same-name routes apart by direction, and says when even that matches", () => {
    expect(lookAlikeNotes([route("a", "to_school"), route("b", "from_school")], "route_enrollment", false)).toEqual([
      { name: "Route 17", text: "2 matches are named Route 17. Check their directions before choosing.", records: [] },
    ]);
    expect(lookAlikeNotes([route("a", "to_school"), route("b", "to_school")], "route_enrollment", true)).toEqual([
      { name: "Route 17", text: "2 matches on this page are named Route 17, and some look the same here. Compare them on the Routes page before choosing.", records: [] },
    ]);
    expect(lookAlikeNotes([route("a", "to_school")], "route_enrollment", false)).toEqual([]);
  });
});
