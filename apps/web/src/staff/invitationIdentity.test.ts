import { type InvitationScope, type StudentIdentity, studentRecordReference } from "@itssb/contracts";
import { describe, expect, it } from "vitest";
import { lookAlikeAdvice, lookAlikeNotes, studentDetail, studentRecordLabel } from "./invitationIdentity";

const identity = (over: Partial<StudentIdentity> = {}): StudentIdentity => ({
  studentId: "fictional-student-a", reference: "A5C-K1W", routes: [{ routeLabel: "Example route", stopLabel: "Oak & Pine" }], guardians: ["Pat Example"],
  hasOwnAccount: false, more: false, namesakes: 0, namesakesComplete: true, lookalikes: 0, ...over,
});
const student = (scopeId: string, label: string, details: StudentIdentity): InvitationScope => ({ scopeId, label, direction: null, student: details });
const route = (scopeId: string, direction: "to_school" | "from_school"): InvitationScope => ({ scopeId, label: "Route 17", direction });

describe("student details", () => {
  it("lead with the record reference, and with the full record ID where staff confirm a choice", () => {
    expect(studentRecordLabel("fictional-student-sam")).toBe(`Record ${studentRecordReference("fictional-student-sam")} (full ID fictional-student-sam)`);
    expect(studentDetail(identity())).toBe("Record A5C-K1W · Example route, Oak & Pine · guardians: Pat Example");
    // The server's reference is `studentRecordReference(studentId)`, so this reads exactly as the Students page does.
    const sam = identity({ studentId: "fictional-student-sam", reference: studentRecordReference("fictional-student-sam") });
    expect(studentDetail(sam, true)).toBe(`${studentRecordLabel("fictional-student-sam")} · Example route, Oak & Pine · guardians: Pat Example`);
    expect(studentDetail(identity(), true)).toBe("Record A5C-K1W (full ID fictional-student-a) · Example route, Oak & Pine · guardians: Pat Example");
    expect(studentDetail(identity({
      routes: [{ routeLabel: null, stopLabel: "Maple Court" }, { routeLabel: "Harbor Loop", stopLabel: null }],
      guardians: [], hasOwnAccount: true, more: true,
    }))).toBe("Record A5C-K1W · Route name not loaded, Maple Court; Harbor Loop, stop not loaded · no linked guardians · has own account · more on the Students page");
    expect(studentDetail(identity({ routes: [], guardians: [] }))).toBe("Record A5C-K1W · Not on a route · no linked guardians");
  });

  it("advise of look-alike records, as a lower bound when not every namesake was read, and never otherwise", () => {
    expect(lookAlikeAdvice(identity())).toBeNull();
    expect(lookAlikeAdvice(identity({ namesakes: 1, lookalikes: 1 }))).toBe("1 other record looks alike: same routes, stops and guardians.");
    expect(lookAlikeAdvice(identity({ namesakes: 11, namesakesComplete: false, lookalikes: 2 }))).toBe("At least 2 other records look alike: same routes, stops and guardians.");
  });
});

describe("same-name matches", () => {
  it("counts same-name records from the server, including ones on other pages of matches", () => {
    const scopes = [
      student("a", "Sam Example", identity({ studentId: "a", namesakes: 2 })),
      student("b", "Sam Example", identity({ studentId: "b", reference: "MCH-Q7G", guardians: [], namesakes: 2, lookalikes: 1 })),
      student("c", "Zuri Example", identity({ studentId: "c", reference: "Z00-000" })),
    ];
    expect(lookAlikeNotes(scopes, "guardian_link", true)).toEqual([{
      name: "Sam Example",
      text: "3 records are named Sam Example, not all on this page of matches. Check the record reference before choosing; the full record ID shows once you choose.",
    }]);
    // One record alone on this page still gets a note when the server knows of another.
    expect(lookAlikeNotes([student("a", "Sam Example", identity({ namesakes: 1 }))], "guardian_link", true)[0]?.text)
      .toBe("2 records are named Sam Example, not all on this page of matches. Check the record reference before choosing; the full record ID shows once you choose.");
    expect(lookAlikeNotes([student("a", "Sam Example", identity({ namesakes: 11, namesakesComplete: false }))], "guardian_link", true)[0]?.text)
      .toMatch(/^At least 12 records are named Sam Example, not all on this page of matches\./);
    expect(lookAlikeNotes([scopes[2]!], "guardian_link", false)).toEqual([]);
    const bare: InvitationScope[] = [{ scopeId: "a", label: "Sam Example", direction: null }, { scopeId: "b", label: "Sam Example", direction: null }];
    expect(lookAlikeNotes(bare, "guardian_link", false)[0]?.text).toBe("2 records are named Sam Example. Some details didn't load here. Check them on the Students page before choosing.");
  });

  it("tells same-name routes apart by direction, and says when even that matches", () => {
    expect(lookAlikeNotes([route("a", "to_school"), route("b", "from_school")], "route_enrollment", false)).toEqual([
      { name: "Route 17", text: "2 matches are named Route 17. Check their directions before choosing." },
    ]);
    expect(lookAlikeNotes([route("a", "to_school"), route("b", "to_school")], "route_enrollment", true)).toEqual([
      { name: "Route 17", text: "2 matches on this page are named Route 17, and some look the same here. Compare them on the Routes page before choosing." },
    ]);
    expect(lookAlikeNotes([route("a", "to_school")], "route_enrollment", false)).toEqual([]);
  });
});
