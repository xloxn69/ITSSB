import { INVITATION_SCOPE_MATCH_LIMIT, STAFF_INVENTORY_PAGE_SIZE } from "@itssb/contracts";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

/**
 * Paged invitation lists (docs/08 §11): every route, guardian and staff
 * invitation is reachable past the 100-per-kind lists, found by its route,
 * student or person name, and managed by ID. Fictional people and places only.
 */

const modules = import.meta.glob("./**/*.ts");
const STAFF = "test|staff";
const FAMILY = "test|family";
const HOUR = 60 * 60 * 1000;
const pad = (i: number) => String(i).padStart(3, "0");

const makeTest = () => convexTest(schema, modules);
type T = ReturnType<typeof makeTest>;

async function setup(t: T = makeTest()) {
  const staffId = await t.run(async (ctx) => {
    await ctx.db.insert("users", { tokenIdentifier: FAMILY, role: "family", displayName: "Pat Example" });
    return ctx.db.insert("users", { tokenIdentifier: STAFF, role: "staff", displayName: "Riley Staff" });
  });
  return { t, staffId, staff: t.withIdentity({ tokenIdentifier: STAFF }), family: t.withIdentity({ tokenIdentifier: FAMILY }) };
}

const token = (i: number, issuedAtMs: number) => ({
  tokenHash: `fictional-hash-${i}`, issuedAtMs, expiresAtMs: issuedAtMs + 7 * 24 * HOUR, revoked: false,
});

/** Inserts `count` invitations of one kind, oldest first, and returns their IDs oldest first. */
async function insertInvitations(t: T, staffId: Id<"users">, count: number, scope: { routeId: Id<"routes"> } | { studentId: Id<"students"> } | { displayName: (i: number) => string }, offset = 0) {
  return t.run(async (ctx) => {
    const ids: Id<"scopedTokens">[] = [];
    for (let i = 0; i < count; i++) {
      const base = { ...token(offset + i, 1_000_000 + (offset + i) * 1000), issuedByUserId: staffId };
      ids.push(await ctx.db.insert("scopedTokens", "routeId" in scope
        ? { ...base, purpose: "route_enrollment", routeId: scope.routeId, singleUse: false }
        : "studentId" in scope
          ? { ...base, purpose: "guardian_link", studentId: scope.studentId, singleUse: true }
          : { ...base, purpose: "staff_invitation", displayName: scope.displayName(offset + i), singleUse: true }));
    }
    return ids;
  });
}

type Page = { status: string; nextCursor?: string | null; invitations?: { invitationId: string; revoked: boolean; routeLabel?: string | null; studentDisplayName?: string | null; displayName?: string }[] };

/** Follows `nextCursor` to the end and returns each page's invitations. */
async function everyPage(read: (cursor: string | undefined) => Promise<Page>) {
  const pages: NonNullable<Page["invitations"]>[] = [];
  let cursor: string | undefined;
  for (;;) {
    const result = await read(cursor);
    if (result.status !== "ready" || !result.invitations) throw Error(`expected ready, got ${result.status}`);
    expect(result.invitations.length).toBeLessThanOrEqual(STAFF_INVENTORY_PAGE_SIZE);
    pages.push(result.invitations);
    if (!result.nextCursor) return pages;
    cursor = result.nextCursor;
  }
}

describe("family invitation pages", () => {
  it("reaches the 101st route and guardian invitation, which the 100-per-kind list leaves out, and revokes them", async () => {
    const { t, staffId, staff } = await setup();
    const { routeId, studentId } = await t.run(async (ctx) => ({
      routeId: await ctx.db.insert("routes", { label: "Example route", direction: "to_school", createdAtMs: 1 }),
      studentId: await ctx.db.insert("students", { displayName: "Sam Example" }),
    }));
    const routeInvites = await insertInvitations(t, staffId, 130, { routeId });
    const guardianInvites = await insertInvitations(t, staffId, 120, { studentId }, 1000);
    // Newest first, the 101st is index 100.
    const route101 = routeInvites[130 - 1 - 100]!;
    const guardian101 = guardianInvites[120 - 1 - 100]!;
    const legacy = await staff.query(api.enrollment.listInvitations, {});
    if (legacy.status !== "ready") throw Error("list failed");
    expect(legacy.invitations.filter((i) => i.purpose === "route_enrollment")).toHaveLength(100);
    expect(legacy.invitations.some((i) => i.invitationId === route101 || i.invitationId === guardian101)).toBe(false);

    for (const [purpose, target, total] of [["route_enrollment", route101, 130], ["guardian_link", guardian101, 120]] as const) {
      const pages = await everyPage((cursor) => staff.query(api.enrollment.pageInvitations, { purpose, cursor }));
      expect(pages.flat()).toHaveLength(total);
      expect(pages[4]!.map((i) => i.invitationId)).toContain(target);
      expect(await staff.mutation(api.enrollment.revokeInvitation, { invitationId: target })).toMatchObject({ status: "revoked" });
    }
    const after = await everyPage((cursor) => staff.query(api.enrollment.pageInvitations, { purpose: "route_enrollment", cursor }));
    expect(after.flat().find((i) => i.invitationId === route101)).toMatchObject({ revoked: true, routeLabel: "Example route" });
  });

  it("finds one route's or student's invitations by name beyond the first page, and pages them to the exact end", async () => {
    const { t, staffId, staff } = await setup();
    const ids = await t.run(async (ctx) => ({
      harbor: await ctx.db.insert("routes", { label: "Harbor Loop", direction: "from_school", createdAtMs: 1 }),
      busy: await ctx.db.insert("routes", { label: "Example route", direction: "to_school", createdAtMs: 2 }),
      zuri: await ctx.db.insert("students", { displayName: "Zuri Example" }),
    }));
    // Harbor Loop's 30 invitations are the oldest, far from the first page of all route invitations.
    const harbor = await insertInvitations(t, staffId, 30, { routeId: ids.harbor });
    await insertInvitations(t, staffId, 100, { routeId: ids.busy }, 100);
    const zuri = await insertInvitations(t, staffId, 3, { studentId: ids.zuri }, 500);
    const first = await staff.query(api.enrollment.pageInvitations, { purpose: "route_enrollment" });
    expect(first.status === "ready" && first.invitations.some((i) => harbor.includes(i.invitationId as Id<"scopedTokens">))).toBe(false);

    expect(await staff.query(api.enrollment.invitationScopes, { purpose: "route_enrollment", text: " harbor " })).toMatchObject({
      status: "ready", complete: true, scopes: [{ scopeId: ids.harbor, label: "Harbor Loop", direction: "from_school" }],
    });
    const pages = await everyPage((cursor) => staff.query(api.enrollment.pageInvitations, { purpose: "route_enrollment", scopeId: ids.harbor, cursor }));
    expect(pages.map((p) => p.length)).toEqual([25, 5]);
    expect(pages.flat().map((i) => i.invitationId)).toEqual(harbor.toReversed());
    expect(pages.flat().every((i) => i.routeLabel === "Harbor Loop")).toBe(true);

    expect(await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "zuri" })).toMatchObject({
      status: "ready", complete: true, scopes: [{ scopeId: ids.zuri, label: "Zuri Example", direction: null }],
    });
    expect(await staff.query(api.enrollment.pageInvitations, { purpose: "guardian_link", scopeId: ids.zuri })).toMatchObject({
      status: "ready", nextCursor: null, invitations: zuri.toReversed().map((invitationId) => ({ invitationId, studentDisplayName: "Zuri Example" })),
    });
    // A route is not a student: the kind and the scope must agree.
    expect(await staff.query(api.enrollment.pageInvitations, { purpose: "guardian_link", scopeId: ids.harbor })).toMatchObject({ status: "not_found" });
    expect(await staff.query(api.enrollment.pageInvitations, { purpose: "route_enrollment", scopeId: "not-an-id" })).toMatchObject({ status: "not_found" });
  });

  it("says when more routes match than one answer lists", async () => {
    const { t, staff } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i <= INVITATION_SCOPE_MATCH_LIMIT; i++) await ctx.db.insert("routes", { label: `Example loop ${pad(i)}`, direction: "to_school", createdAtMs: i });
    });
    const found = await staff.query(api.enrollment.invitationScopes, { purpose: "route_enrollment", text: "loop" });
    if (found.status !== "ready") throw Error("search failed");
    expect(found.scopes).toHaveLength(INVITATION_SCOPE_MATCH_LIMIT);
    expect(found.complete).toBe(false);
  });

  it("labels a page from small documents only, however long the routes' recorded paths", async () => {
    // A tight byte budget: reading one route version with its path would exceed it.
    const { t, staffId, staff } = await setup(convexTest({ schema, modules, transactionLimits: { bytesRead: 64 * 1024 } }));
    const routeIds = await t.run(async (ctx) => {
      const path = Array.from({ length: 1000 }, (_, i) => ({ latitude: 34 + i / 10_000, longitude: -84 + i / 10_000 }));
      const ids: Id<"routes">[] = [];
      for (let i = 0; i < 5; i++) {
        const routeId = await ctx.db.insert("routes", { label: `Example route ${pad(i)}`, direction: "to_school", createdAtMs: i });
        const versionId = await ctx.db.insert("routeVersions", { label: `Example route ${pad(i)}`, path, routeId, versionNumber: 1 });
        await ctx.db.patch(routeId, { currentVersionId: versionId });
        ids.push(routeId);
      }
      return ids;
    });
    for (const [i, routeId] of routeIds.entries()) await insertInvitations(t, staffId, 5, { routeId }, i * 10);
    const page = await staff.query(api.enrollment.pageInvitations, { purpose: "route_enrollment" });
    expect(page).toMatchObject({ status: "ready", nextCursor: null });
    expect(page.status === "ready" && page.invitations).toHaveLength(25);
  });
});

describe("staff invitation pages", () => {
  it("reaches the 101st staff invitation, finds one by name beyond the first page, and revokes it", async () => {
    const { t, staffId, staff } = await setup();
    const ids = await insertInvitations(t, staffId, 120, { displayName: (i) => (i === 0 ? "Quinn Harbor" : `Staff Example ${pad(i)}`) });
    const target = ids[120 - 1 - 100]!;
    const legacy = await staff.query(api.staffInvitations.list, {});
    if (legacy.status !== "ready") throw Error("list failed");
    expect(legacy.invitations).toHaveLength(100);
    expect(legacy.invitations.some((i) => i.invitationId === target || i.invitationId === ids[0])).toBe(false);

    const pages = await everyPage((cursor) => staff.query(api.staffInvitations.page, { cursor }));
    expect(pages.flat()).toHaveLength(120);
    expect(pages[4]!.map((i) => i.invitationId)).toContain(target);

    expect(await staff.query(api.staffInvitations.page, { text: "quinn" })).toMatchObject({
      status: "ready", nextCursor: null, invitations: [{ invitationId: ids[0], displayName: "Quinn Harbor" }],
    });
    expect(await staff.mutation(api.staffInvitations.revoke, { invitationId: ids[0]! })).toMatchObject({ status: "ok" });
    expect(await staff.query(api.staffInvitations.page, { text: "Quinn" })).toMatchObject({ invitations: [{ revoked: true }] });
    // A name search pages through every match, staff invitations only.
    const searched = (await everyPage((cursor) => staff.query(api.staffInvitations.page, { text: "Example", cursor }))).flat();
    expect(searched).toHaveLength(119);
  });
});

describe("invitation page access and search limits", () => {
  it("denies a non-staff caller first, then refuses a search the server cannot run instead of failing", async () => {
    const { t, staff, family } = await setup();
    const wordy = Array.from({ length: 17 }, (_, i) => `w${i}`).join(" ");
    for (const text of [wordy, "x".repeat(81), "?!", ""]) {
      expect(await family.query(api.enrollment.invitationScopes, { purpose: "route_enrollment", text })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
      expect(await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text })).toMatchObject({ status: "refused", code: "invalid_search" });
    }
    for (const text of [wordy, "x".repeat(81), "?!"]) {
      expect(await family.query(api.staffInvitations.page, { text })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
      expect(await staff.query(api.staffInvitations.page, { text })).toMatchObject({ status: "refused", code: "invalid_search" });
    }
    expect(await t.query(api.enrollment.pageInvitations, { purpose: "route_enrollment" })).toMatchObject({ status: "access_unavailable", reason: "unauthenticated" });
    expect(await family.query(api.enrollment.pageInvitations, { purpose: "guardian_link", scopeId: "not-an-id" })).toMatchObject({ status: "access_unavailable", reason: "not_permitted" });
  });
});
