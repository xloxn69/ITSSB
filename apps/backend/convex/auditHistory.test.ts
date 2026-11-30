import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
const modules = import.meta.glob("./**/*.ts");
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const staff = await ctx.db.insert("users", {
      tokenIdentifier: "test|office",
      role: "staff",
      displayName: "Example Staff",
    });
    await ctx.db.insert("users", {
      tokenIdentifier: "test|family",
      role: "family",
      displayName: "Example Guardian",
    });
    const rows: string[] = [];
    for (let i = 0; i < 251; i++)
      rows.push(
        await ctx.db.insert("auditLog", {
          actor: { kind: "user", userId: staff },
          action: `example.${i}`,
          resourceType: i % 2 ? "assignments" : "students",
          resourceId: i % 2 ? "example-assignment" : "example-student",
          result: "allowed",
          atMs: Date.UTC(2026, 10, 30) - Math.floor(i / 2) * 86_400_000,
          capturedAtMs: Date.UTC(2026, 10, 29) - i * 86_400_000,
          source: "staff_web",
        }),
      );
    return { staff, rows };
  });
  return {
    t,
    office: t.withIdentity({ tokenIdentifier: "test|office" }),
    ...ids,
  };
}

describe("bounded staff audit history", () => {
  it("reaches every older row across the legacy cap with tied timestamps, without duplicates", async () => {
    const s = await setup();
    const seen: string[] = [];
    let cursor: string | undefined;
    expect(await s.office.query(api.audit.list, {})).toMatchObject({
      entries: Array(100).fill(expect.anything()),
    });
    const legacy = await s.office.query(api.audit.list, { limit: 1000 });
    if (legacy.status !== "ready") throw Error("Missing legacy history");
    expect(legacy.entries).toHaveLength(200);
    do {
      const page = await s.office.query(
        api.audit.page,
        cursor ? { cursor } : {},
      );
      if (page.status !== "ready") throw Error("Missing page");
      expect(page.entries.length).toBeLessThanOrEqual(25);
      seen.push(...page.entries.map((e) => e.auditId));
      cursor = page.nextCursor ?? undefined;
      if (seen.length > 251) throw Error("Nonadvancing cursor");
    } while (cursor);
    expect(new Set(seen).size).toBe(251);
    expect(new Set(seen)).toEqual(new Set(s.rows));
  });

  it("keeps indexed type/record and inclusive UTC receipt-day filters through every page", async () => {
    const s = await setup();
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await s.office.query(api.audit.page, {
        resourceType: "students",
        resourceId: "example-student",
        ...(cursor ? { cursor } : {}),
      });
      if (page.status !== "ready") throw Error("Missing page");
      expect(
        page.entries.every(
          (e) =>
            e.resourceType === "students" && e.resourceId === "example-student",
        ),
      ).toBe(true);
      seen.push(...page.entries.map((e) => e.auditId));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(new Set(seen).size).toBe(126);
    const lastMillisecond = await s.t.run(async (ctx) => {
      const base = {
        actor: { kind: "system" as const },
        action: "date.boundary",
        resourceType: "students",
        result: "allowed" as const,
      };
      await ctx.db.insert("auditLog", {
        ...base,
        atMs: Date.UTC(2026, 10, 30) - 1,
      });
      await ctx.db.insert("auditLog", { ...base, atMs: Date.UTC(2026, 11, 1) });
      return await ctx.db.insert("auditLog", {
        ...base,
        atMs: Date.UTC(2026, 11, 1) - 1,
      });
    });
    const day = await s.office.query(api.audit.page, {
      fromDate: "2026-11-30",
      throughDate: "2026-11-30",
    });
    if (day.status !== "ready") throw Error("Missing day");
    expect(day.entries).toHaveLength(3);
    expect(day.nextCursor).toBeNull();
    expect(day.entries.map((e) => e.auditId)).toContain(lastMillisecond);
    expect(
      day.entries.every(
        (e) =>
          e.atMs >= Date.UTC(2026, 10, 30) && e.atMs < Date.UTC(2026, 11, 1),
      ),
    ).toBe(true);
    expect(
      day.entries.some(
        (e) => e.capturedAtMs !== null && e.capturedAtMs < e.atMs,
      ),
    ).toBe(true);
    const type = await s.office.query(api.audit.page, {
      resourceType: "assignments",
      fromDate: "2026-11-30",
    });
    expect(type).toMatchObject({
      entries: [{ resourceType: "assignments", actorName: "Example Staff" }],
      nextCursor: null,
    });
  });

  it("checks active staff before dates, record filters and cursor processing, including continuations", async () => {
    const s = await setup();
    const first = await s.office.query(api.audit.page, {});
    if (first.status !== "ready" || !first.nextCursor)
      throw Error("Missing continuation");
    const invalid = {
      cursor: "malformed-cursor",
      fromDate: "invalid-date",
      resourceId: "unscoped-id",
    };
    for (const who of [
      s.t,
      s.t.withIdentity({ tokenIdentifier: "test|family" }),
      s.t.withIdentity({ tokenIdentifier: "test|unknown" }),
    ]) {
      expect(await who.query(api.audit.page, invalid)).toMatchObject({
        status: "access_unavailable",
      });
      expect(
        await who.query(api.audit.page, { cursor: first.nextCursor }),
      ).toMatchObject({ status: "access_unavailable" });
    }
    await s.t.run((ctx) => ctx.db.patch(s.staff, { staffAccessActive: false }));
    expect(await s.office.query(api.audit.page, invalid)).toMatchObject({
      status: "access_unavailable",
      reason: "not_permitted",
    });
    expect(
      await s.office.query(api.audit.page, { cursor: first.nextCursor }),
    ).toMatchObject({ status: "access_unavailable" });
  });

  it("refuses invalid ranges and unscoped record IDs instead of silently widening the query", async () => {
    const s = await setup();
    for (const args of [
      { fromDate: "2026-02-30" },
      { fromDate: "2026-11-30", throughDate: "2026-11-29" },
      { resourceId: "example-student" },
    ]) {
      await expect(s.office.query(api.audit.page, args)).rejects.toThrow(
        /valid UTC date|end date|record type/,
      );
    }
  });
});
