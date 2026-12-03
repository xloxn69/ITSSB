import type { RouteInventoryPageResult, DraftInventoryPageResult } from "@itssb/contracts";
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const exactLabel = "A B C D E F G H I J K L M N O P Q";
const modules = import.meta.glob("./**/*.ts");

it("reaches every route and submitted draft beyond the former staff inventory limits", async () => {
  const t = convexTest(schema, modules);
  const fixtures = await t.run(async (ctx) => {
    await ctx.db.insert("users", { tokenIdentifier: "test|route-auditor", role: "staff", displayName: "Riley Example" });
    let lastRouteId = "";
    let oldestDraftId = "";
    for (let index = 0; index < 501; index++) {
      lastRouteId = await ctx.db.insert("routes", {
        label: index === 0 ? exactLabel : `Fictional Route ${String(index + 1).padStart(3, "0")}`,
        direction: "to_school",
        createdAtMs: index + 1,
      });
    }
    for (let index = 0; index < 101; index++) {
      const id = await ctx.db.insert("routeDrafts", {
        label: `Fictional Draft ${String(index + 1).padStart(3, "0")}`,
        direction: "to_school",
        path: [],
        stops: [],
        status: "submitted",
        submittedAtMs: index + 1,
      });
      if (index === 0) oldestDraftId = id;
    }
    return { lastRouteId, oldestDraftId };
  });
  const staff = t.withIdentity({ tokenIdentifier: "test|route-auditor" });
  const routeIds = new Set<string>();
  const draftIds = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 501; page++) {
    const result: RouteInventoryPageResult = await staff.query(api.routes.page, cursor ? { cursor } : {});
    if (result.status !== "ready") throw Error("Route page did not load");
    for (const row of result.routes) {
      expect(routeIds.has(row.routeId)).toBe(false);
      routeIds.add(row.routeId);
    }
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  expect(routeIds.size).toBe(501);
  expect(routeIds.has(fixtures.lastRouteId)).toBe(true);
  expect(cursor).toBeNull();
  expect(await staff.query(api.routes.page, { text: "501" })).toMatchObject({
    status: "ready", routes: [{ routeId: fixtures.lastRouteId }], nextCursor: null,
  });

  for (let page = 0; page < 101; page++) {
    const result: DraftInventoryPageResult = await staff.query(api.routes.pageDrafts, { status: "submitted", ...(cursor ? { cursor } : {}) });
    if (result.status !== "ready") throw Error("Submitted draft page did not load");
    for (const row of result.drafts) {
      expect(draftIds.has(row.draftId)).toBe(false);
      draftIds.add(row.draftId);
    }
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  expect(draftIds.size).toBe(101);
  expect(draftIds.has(fixtures.oldestDraftId)).toBe(true);
  expect(cursor).toBeNull();
  expect(await staff.query(api.routes.pageDrafts, { status: "approved" }))
    .toMatchObject({ status: "ready", drafts: [], nextCursor: null });

  expect(await staff.query(api.routes.page, { text: exactLabel })).toMatchObject({
    status: "ready", routes: [{ label: exactLabel }], nextCursor: null,
  });
  expect(await staff.query(api.routes.page, { text: "a".repeat(81) })).toMatchObject({ status: "refused" });
  expect(await t.query(api.routes.page, { text: "???" })).toMatchObject({ status: "access_unavailable" });
  expect(await t.query(api.routes.pageDrafts, { status: "submitted" })).toMatchObject({ status: "access_unavailable" });
});
