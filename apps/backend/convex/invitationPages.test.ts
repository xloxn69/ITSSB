import { INVITATION_SCOPE_PAGE_SIZE, NAMESAKE_LIMIT, STAFF_INVENTORY_PAGE_SIZE, studentRecordReference } from "@itssb/contracts";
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
      status: "ready", nextCursor: null, scopes: [{ scopeId: ids.harbor, label: "Harbor Loop", direction: "from_school" }],
    });
    const pages = await everyPage((cursor) => staff.query(api.enrollment.pageInvitations, { purpose: "route_enrollment", scopeId: ids.harbor, cursor }));
    expect(pages.map((p) => p.length)).toEqual([25, 5]);
    expect(pages.flat().map((i) => i.invitationId)).toEqual(harbor.toReversed());
    expect(pages.flat().every((i) => i.routeLabel === "Harbor Loop")).toBe(true);

    expect(await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "zuri" })).toMatchObject({
      status: "ready", nextCursor: null, scopes: [{ scopeId: ids.zuri, label: "Zuri Example", direction: null }],
    });
    expect(await staff.query(api.enrollment.pageInvitations, { purpose: "guardian_link", scopeId: ids.zuri })).toMatchObject({
      status: "ready", nextCursor: null, invitations: zuri.toReversed().map((invitationId) => ({ invitationId, studentDisplayName: "Zuri Example" })),
    });
    // A route is not a student: the kind and the scope must agree.
    expect(await staff.query(api.enrollment.pageInvitations, { purpose: "guardian_link", scopeId: ids.harbor })).toMatchObject({ status: "not_found" });
    expect(await staff.query(api.enrollment.pageInvitations, { purpose: "route_enrollment", scopeId: "not-an-id" })).toMatchObject({ status: "not_found" });
  });

  it("pages the matching routes so every one can be reached", async () => {
    const { t, staff } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i <= INVITATION_SCOPE_PAGE_SIZE; i++) await ctx.db.insert("routes", { label: `Example loop ${pad(i)}`, direction: "to_school", createdAtMs: i });
    });
    const first = await staff.query(api.enrollment.invitationScopes, { purpose: "route_enrollment", text: "loop" });
    if (first.status !== "ready" || !first.nextCursor) throw Error("expected a first page with more");
    expect(first.scopes).toHaveLength(INVITATION_SCOPE_PAGE_SIZE);
    const second = await staff.query(api.enrollment.invitationScopes, { purpose: "route_enrollment", text: "loop", cursor: first.nextCursor });
    if (second.status !== "ready") throw Error("second page failed");
    expect(second.nextCursor).toBeNull();
    const labels = [...first.scopes, ...second.scopes].map((x) => x.label).toSorted();
    expect(labels).toEqual(Array.from({ length: INVITATION_SCOPE_PAGE_SIZE + 1 }, (_, i) => `Example loop ${pad(i)}`));
  });

  it("tells students with the same name apart by what the Students page shows, in matches and in invitation rows", async () => {
    const { t, staffId, staff } = await setup();
    const ids = await t.run(async (ctx) => {
      const route = async (label: string, direction: "to_school" | "from_school", stop: string) => {
        const routeId = await ctx.db.insert("routes", { label, direction, createdAtMs: 1 });
        const versionId = await ctx.db.insert("routeVersions", { label, path: [], routeId, versionNumber: 1 });
        await ctx.db.patch(routeId, { currentVersionId: versionId });
        const stopId = await ctx.db.insert("stops", { routeVersionId: versionId, label: stop, latitude: 0, longitude: 0, sequence: 0 });
        return { routeId, versionId, stopId };
      };
      const morning = await route("Route 17 Morning", "to_school", "Oak & Pine");
      const afternoon = await route("Route 4 Afternoon", "from_school", "Maple Court");
      const a = await ctx.db.insert("students", { displayName: "Sam Example" });
      const b = await ctx.db.insert("students", { displayName: "Sam Example" });
      await ctx.db.insert("assignments", { studentId: a, routeVersionId: morning.versionId, stopId: morning.stopId, status: "approved" });
      await ctx.db.insert("assignments", { studentId: b, routeVersionId: afternoon.versionId, stopId: afternoon.stopId, status: "approved" });
      // An ended assignment is not a current route.
      await ctx.db.insert("assignments", { studentId: b, routeVersionId: morning.versionId, stopId: morning.stopId, status: "revoked" });
      const pat = await ctx.db.insert("users", { tokenIdentifier: "test|pat", role: "family", displayName: "Pat Example" });
      await ctx.db.insert("guardianLinks", { guardianUserId: pat, studentId: a, status: "approved" });
      return { a, b, morning };
    });
    // Each names the other as a namesake, but neither looks the same; the reference is the Students page's.
    const forA = {
      studentId: ids.a, reference: studentRecordReference(ids.a), routes: [{ routeLabel: "Route 17 Morning", stopLabel: "Oak & Pine" }],
      guardians: ["Pat Example"], hasOwnAccount: false, more: false, namesakes: 1, namesakesComplete: true, lookalikes: 0,
    };
    const forB = {
      studentId: ids.b, reference: studentRecordReference(ids.b), routes: [{ routeLabel: "Route 4 Afternoon", stopLabel: "Maple Court" }],
      guardians: [], hasOwnAccount: false, more: false, namesakes: 1, namesakesComplete: true, lookalikes: 0,
    };
    const found = await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "sam" });
    if (found.status !== "ready") throw Error("search failed");
    expect(found.scopes.map((x) => [x.scopeId, x.label, x.student]).toSorted()).toEqual([[ids.a, "Sam Example", forA], [ids.b, "Sam Example", forB]].toSorted());

    const [invA] = await insertInvitations(t, staffId, 1, { studentId: ids.a });
    const [invB] = await insertInvitations(t, staffId, 1, { studentId: ids.b }, 10);
    const [invRoute] = await insertInvitations(t, staffId, 1, { routeId: ids.morning.routeId }, 20);
    const guardians = await staff.query(api.enrollment.pageInvitations, { purpose: "guardian_link" });
    if (guardians.status !== "ready") throw Error("page failed");
    expect(guardians.invitations.map((i) => [i.invitationId, i.student]).toSorted()).toEqual([[invA, forA], [invB, forB]].toSorted());
    expect(await staff.query(api.enrollment.pageInvitations, { purpose: "route_enrollment" })).toMatchObject({
      status: "ready", invitations: [{ invitationId: invRoute, routeLabel: "Route 17 Morning", routeDirection: "to_school" }],
    });
  });

  it("counts look-alike records wherever they fall in the matches, and says when the count is only a lower bound", async () => {
    const { t, staff } = await setup();
    const ids = await t.run(async (ctx) => {
      const routeId = await ctx.db.insert("routes", { label: "Route 9 Morning", direction: "to_school", createdAtMs: 1 });
      const versionId = await ctx.db.insert("routeVersions", { label: "Route 9 Morning", path: [], routeId, versionNumber: 1 });
      await ctx.db.patch(routeId, { currentVersionId: versionId });
      const shared = await ctx.db.insert("stops", { routeVersionId: versionId, label: "Birch Lane", latitude: 0, longitude: 0, sequence: 0 });
      // 12 records named Sam Example, each at its own stop, except the 1st, 11th and 12th, which share one stop and look alike.
      const made: Id<"students">[] = [];
      for (let i = 0; i <= NAMESAKE_LIMIT + 1; i++) {
        const stopId = i === 0 || i >= NAMESAKE_LIMIT
          ? shared
          : await ctx.db.insert("stops", { routeVersionId: versionId, label: `Stop ${pad(i)}`, latitude: 0, longitude: 0, sequence: i });
        const studentId = await ctx.db.insert("students", { displayName: "Sam Example" });
        await ctx.db.insert("assignments", { studentId, routeVersionId: versionId, stopId, status: "approved" });
        made.push(studentId);
      }
      return made;
    });
    const first = await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "sam" });
    if (first.status !== "ready" || !first.nextCursor) throw Error("expected a second page of matches");
    const second = await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "sam", cursor: first.nextCursor });
    if (second.status !== "ready") throw Error("second page failed");
    const pages = [first.scopes, second.scopes];
    const pageOf = (id: Id<"students">) => pages.findIndex((page) => page.some((x) => x.scopeId === id));
    const identity = (id: Id<"students">) => pages.flat().find((x) => x.scopeId === id)?.student;
    const [one, six, eleven, twelve] = [ids[0]!, ids[5]!, ids[NAMESAKE_LIMIT]!, ids[NAMESAKE_LIMIT + 1]!];
    // The 1st and 11th are on different pages of matches, and each still counts the other.
    expect(pageOf(one)).not.toBe(pageOf(eleven));
    expect(identity(one)).toMatchObject({ studentId: one, reference: studentRecordReference(one), namesakes: NAMESAKE_LIMIT, namesakesComplete: false, lookalikes: 1 });
    expect(identity(eleven)).toMatchObject({ lookalikes: 1, namesakesComplete: false });
    expect(identity(six)?.lookalikes).toBe(0);
    // The 12th falls past the 1st's window: the 1st's count is a lower bound, so the screen says "at least".
    expect(identity(twelve)).toMatchObject({ lookalikes: 2, namesakesComplete: false });
  });

  it("reads stop labels within a byte budget, however long the stops' instructions, and says which it didn't read", async () => {
    // Every stop here outweighs the stop-label budget; reading each one's whole document would exceed this limit.
    const { t, staffId, staff } = await setup(convexTest({ schema, modules, transactionLimits: { bytesRead: 256 * 1024 } }));
    const students = await t.run(async (ctx) => {
      const routeId = await ctx.db.insert("routes", { label: "Route 9 Morning", direction: "to_school", createdAtMs: 1 });
      const versionId = await ctx.db.insert("routeVersions", { label: "Route 9 Morning", path: [], routeId, versionNumber: 1 });
      await ctx.db.patch(routeId, { currentVersionId: versionId });
      const instructions = "Fictional directions to the stop. ".repeat(1500);
      const onLongStop = async (displayName: string, i: number) => {
        const stopId = await ctx.db.insert("stops", { routeVersionId: versionId, label: `Stop ${pad(i)}`, latitude: 0, longitude: 0, sequence: i, instructions });
        const studentId = await ctx.db.insert("students", { displayName });
        await ctx.db.insert("assignments", { studentId, routeVersionId: versionId, stopId, status: "approved" });
        return studentId;
      };
      const ana: Id<"students">[] = [];
      for (let i = 0; i < INVITATION_SCOPE_PAGE_SIZE; i++) ana.push(await onLongStop(`Ana Example ${pad(i)}`, i));
      // Records sharing one name: comparing them reads none of their stops.
      for (let i = 0; i <= NAMESAKE_LIMIT; i++) await onLongStop("Lee Example", 100 + i);
      return ana;
    });
    for (const [i, studentId] of students.entries()) await insertInvitations(t, staffId, 1, { studentId }, i);
    const ana = await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "ana" });
    if (ana.status !== "ready") throw Error("search failed");
    const stops = ana.scopes.map((x) => x.student?.routes[0]);
    expect(stops.every((stop) => stop?.routeLabel === "Route 9 Morning")).toBe(true);
    expect(stops.filter((stop) => stop?.stopLabel !== null).length).toBeGreaterThanOrEqual(1);
    expect(stops.filter((stop) => stop?.stopLabel === null).length).toBeGreaterThanOrEqual(1);
    const lee = await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "lee" });
    expect(lee).toMatchObject({ status: "ready" });
    expect(lee.status === "ready" && lee.scopes.every((x) => x.student?.namesakes === NAMESAKE_LIMIT && x.student.lookalikes === 0)).toBe(true);
    const rows = await staff.query(api.enrollment.pageInvitations, { purpose: "guardian_link" });
    expect(rows).toMatchObject({ status: "ready", nextCursor: null });
    expect(rows.status === "ready" && rows.invitations.some((i) => i.student?.routes[0]?.stopLabel === null)).toBe(true);
  });

  it("names a student's current route and guardian however many ended before them, and says when there are more", async () => {
    const { t, staff } = await setup();
    await t.run(async (ctx) => {
      const routeId = await ctx.db.insert("routes", { label: "Route 9 Morning", direction: "to_school", createdAtMs: 1 });
      const versionId = await ctx.db.insert("routeVersions", { label: "Route 9 Morning", path: [], routeId, versionNumber: 1 });
      await ctx.db.patch(routeId, { currentVersionId: versionId });
      const stopId = await ctx.db.insert("stops", { routeVersionId: versionId, label: "Birch Lane", latitude: 0, longitude: 0, sequence: 0 });
      const guardian = (name: string) => ctx.db.insert("users", { tokenIdentifier: `test|${name}`, role: "family", displayName: name });
      const rio = await ctx.db.insert("students", { displayName: "Rio Example" });
      const ended = await guardian("Ended Guardian");
      for (let i = 0; i < 12; i++) {
        await ctx.db.insert("assignments", { studentId: rio, routeVersionId: versionId, stopId, status: "revoked" });
        await ctx.db.insert("guardianLinks", { guardianUserId: ended, studentId: rio, status: "revoked" });
      }
      await ctx.db.insert("assignments", { studentId: rio, routeVersionId: versionId, stopId, status: "approved" });
      await ctx.db.insert("guardianLinks", { guardianUserId: await guardian("Lee Example"), studentId: rio, status: "approved" });
      const ray = await ctx.db.insert("students", { displayName: "Ray Example", userId: await guardian("Ray Example") });
      for (let i = 0; i < 4; i++) await ctx.db.insert("assignments", { studentId: ray, routeVersionId: versionId, stopId, status: "approved" });
    });
    const rio = await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "rio" });
    expect(rio).toMatchObject({ status: "ready", scopes: [{ label: "Rio Example", student: {
      routes: [{ routeLabel: "Route 9 Morning", stopLabel: "Birch Lane" }], guardians: ["Lee Example"], hasOwnAccount: false, more: false,
    } }] });
    const ray = await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "ray" });
    if (ray.status !== "ready") throw Error("search failed");
    expect(ray.scopes[0]?.student).toMatchObject({ guardians: [], hasOwnAccount: true, more: true });
    expect(ray.scopes[0]?.student?.routes).toHaveLength(3);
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
    // Students on those long routes: their details name the route from the light route document too.
    const studentIds = await t.run(async (ctx) => {
      const ids: Id<"students">[] = [];
      for (const [i, routeId] of routeIds.entries()) {
        const route = await ctx.db.get(routeId);
        const stopId = await ctx.db.insert("stops", { routeVersionId: route!.currentVersionId!, label: `Example stop ${pad(i)}`, latitude: 0, longitude: 0, sequence: 0 });
        const studentId = await ctx.db.insert("students", { displayName: `Kai Example ${pad(i)}` });
        await ctx.db.insert("assignments", { studentId, routeVersionId: route!.currentVersionId!, stopId, status: "approved" });
        ids.push(studentId);
      }
      return ids;
    });
    for (const [i, studentId] of studentIds.entries()) await insertInvitations(t, staffId, 5, { studentId }, 100 + i * 10);
    const kai = await staff.query(api.enrollment.invitationScopes, { purpose: "guardian_link", text: "kai" });
    if (kai.status !== "ready") throw Error("search failed");
    expect(kai.scopes.map((x) => x.student?.routes[0]?.routeLabel).toSorted()).toEqual(routeIds.map((_, i) => `Example route ${pad(i)}`));
    const guardianPage = await staff.query(api.enrollment.pageInvitations, { purpose: "guardian_link" });
    expect(guardianPage.status === "ready" && guardianPage.invitations.every((i) => i.student?.routes.length === 1)).toBe(true);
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
