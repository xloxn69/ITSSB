import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import type { StaffSource, StaffArgs } from "./source";
import { StaffAccessCommand } from "./staffAccessCommand";
import { StaffAccessCard } from "./StaffAccessDirectory";

const draft = { userId: "fictional_casey", access: "inactive" as const, reason: "Assignment ended", confirmationName: "Casey Staff" };

describe("staff access commands", () => {
  it("retries the original details after a lost answer, even if draft values changed", async () => {
    const sent: StaffArgs[] = [];
    const source = { mutate: async (_name, args) => {
      sent.push({ ...args });
      if (sent.length === 1) throw Error("answer lost");
      return { schemaVersion: 1, status: "ok", serverNowMs: 1 };
    } } as StaffSource;
    const command = new StaffAccessCommand();
    await expect(command.send(source, draft)).rejects.toThrow("answer lost");
    expect(command.pending).toMatchObject(draft);
    await command.send(source, { ...draft, access: "active", reason: "edited" });
    expect(sent[1]).toEqual(sent[0]);
    expect(command.pending).toBeNull();
    await command.send(source, { ...draft, access: "active" });
    expect(sent[2]?.requestId).not.toBe(sent[0]?.requestId);
  });

  it("keeps an unreadable answer unresolved and suppresses simultaneous submissions", async () => {
    let finish!: (raw: unknown) => void;
    let calls = 0;
    const source = { mutate: () => { calls++; return new Promise((resolve) => { finish = resolve; }); } } as unknown as StaffSource;
    const command = new StaffAccessCommand();
    const first = command.send(source, draft);
    expect(await command.send(source, { ...draft, reason: "changed" })).toBeNull();
    expect(calls).toBe(1);
    finish({ status: "ok" });
    await first;
    expect(command.pending).toMatchObject(draft);
  });

  it("shows current inactive access separately from dated source-labelled history", () => {
    const html = renderToStaticMarkup(createElement(StaffAccessCard, { source: {} as StaffSource, member: {
      userId: draft.userId, displayName: draft.confirmationName, access: "inactive", capability: "all_staff_operations", isCurrentUser: false,
      lastChange: { access: "inactive", actorName: "Riley Staff", atMs: 1795609085000, reason: draft.reason, source: "staff_web" },
    } }));
    expect(html).toContain("No staff privileges");
    expect(html).toContain("Reactivate access");
    expect(html).toContain("Riley Staff");
    expect(html).toContain("Staff website");
    expect(html).toContain("Assignment ended");
  });
});
