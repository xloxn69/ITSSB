import { describe, expect, it } from "vitest";
import { StudentRecordCommand } from "./studentRecordCommand";
import type { StaffArgs, StaffSource } from "./source";

const draft = { name: "students:createAndAssign" as const, args: { displayName: "Alex Example", routeId: "fictional-route", routeVersionId: "fictional-version", stopId: "fictional-stop" }, summary: "Alex Example · Morning · Maple Court" };

describe("student record command ownership", () => {
  it("keeps an immutable command after a lost answer and only resets after a known outcome", async () => {
    const calls: StaffArgs[] = [];
    const source = { mutate: async (_name, args) => {
      calls.push(args);
      if (calls.length === 1) throw Error("answer lost");
      return { schemaVersion: 1, status: "accepted", studentId: "fictional-child", assignmentId: "fictional-assignment" };
    } } as StaffSource;
    const command = new StudentRecordCommand();
    await command.send(source, draft);
    expect(command.reset()).toBe(false);
    await command.send(source, { ...draft, args: { ...draft.args, displayName: "Different" } });
    expect(calls[1]).toEqual(calls[0]);
    expect(command.reset()).toBe(true);
    await command.send(source, draft);
    expect(calls[2]?.requestId).not.toEqual(calls[0]?.requestId);
  });
  it.each(["students:createAndAssign", "students:assign"] as const)("retains %s through a lost answer and access denial", async name => {
    const calls: StaffArgs[] = [];
    const receipt = { schemaVersion: 1, status: "accepted", studentId: "fictional-child", assignmentId: "fictional-assignment" };
    const source = { mutate: async (_name, args) => {
      calls.push(args);
      if (calls.length === 1) throw Error("committed, answer lost");
      return calls.length === 2 ? { schemaVersion: 1, status: "access_unavailable", reason: "not_permitted" } : receipt;
    } } as StaffSource;
    const command = new StudentRecordCommand();
    await command.send(source, { ...draft, name });
    await command.send(source, { ...draft, name });
    expect(command.getSnapshot().resolved).toBe(false);
    expect(command.reset()).toBe(false);
    await command.send(source, { ...draft, name, args: { ...draft.args, displayName: "Changed draft" } });
    expect(calls).toHaveLength(3);
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[2]).toEqual(calls[0]);
    expect(command.getSnapshot()).toMatchObject({ resolved: true, answer: receipt });
    expect(command.reset()).toBe(true);
  });
  it("does not discard an unreadable accepted response or allow two simultaneous sends", async () => {
    let finish!: (raw: unknown) => void;
    const calls: StaffArgs[] = [];
    const source = { mutate: (_name, args) => { calls.push(args); return new Promise(resolve => { finish = resolve; }); } } as StaffSource;
    const command = new StudentRecordCommand();
    const first = command.send(source, draft);
    await command.send(source, draft);
    expect(calls).toHaveLength(1);
    expect(command.reset()).toBe(false);
    finish({ schemaVersion: 1, status: "accepted" });
    await first;
    expect(command.getSnapshot().resolved).toBe(false);
    expect(command.reset()).toBe(false);
  });
});
