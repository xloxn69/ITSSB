import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  const { staff, ids } = await t.run(async ctx => {
    const staff = await ctx.db.insert("users", { tokenIdentifier: "test|directory-office", role: "staff", displayName: "Riley Office" });
    const ids = [];
    for (let i = 0; i < 501; i++) ids.push(await ctx.db.insert("students", { displayName: i === 500 ? "Needlechild Example" : `Directory Example ${i}` }));
    return { staff, ids };
  });
  return { t, staff, ids, office: t.withIdentity({ tokenIdentifier: "test|directory-office" }) };
}

describe("staff student directory beyond the legacy cap", () => {
  it("traverses all 501 children without duplicates using at most 25 summaries per page", async () => {
    const { office, ids } = await setup();
    const legacy = await office.query(api.students.list, {});
    expect(legacy.status).toBe("ready");
    if (legacy.status !== "ready") throw Error("Expected staff access");
    expect(legacy.students).toHaveLength(500);
    expect(legacy.students.some(s => s.studentId === ids[500])).toBe(false);
    const found = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const result = await office.query(api.students.page, cursor ? { cursor } : {});
      if (result.status !== "ready") throw Error("Expected staff access on every page");
      expect(result.students.length).toBeLessThanOrEqual(25);
      for (const child of result.students) { expect(found.has(child.studentId)).toBe(false); found.add(child.studentId); }
      cursor = result.nextCursor ?? undefined;
      pages++;
      expect(pages).toBeLessThanOrEqual(21);
    } while (cursor);
    expect(found).toEqual(new Set(ids));
    expect(pages).toBe(21);
  });
  it("searches the index beyond the old list cap", async () => {
    const { office, ids } = await setup();
    const result = await office.query(api.students.page, { text: "Needlechild" });
    expect(result).toMatchObject({ status: "ready", students: [{ studentId: ids[500], displayName: "Needlechild Example" }], nextCursor: null });
  });
  it("checks active staff on first pages, search and cursor continuations", async () => {
    const { t, office, staff } = await setup();
    const page = await office.query(api.students.page, {});
    if (page.status !== "ready" || !page.nextCursor) throw Error("Expected another page");
    await t.run(ctx => ctx.db.patch(staff, { staffAccessActive: false }));
    for (const client of [t, office, t.withIdentity({ tokenIdentifier: "test|unapproved-family" })]) {
      for (const args of [{}, { text: "Needlechild" }, { cursor: page.nextCursor }]) {
        expect(await client.query(api.students.page, args)).toMatchObject({ status: "access_unavailable" });
      }
    }
  });
});
