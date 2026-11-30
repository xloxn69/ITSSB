import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
const modules = import.meta.glob("./**/*.ts");
const DAY = 86_400_000, DATE = Date.UTC(2026, 10, 30);
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const staff = await ctx.db.insert("users", { tokenIdentifier: "test|request-office", role: "staff", displayName: "Riley Office" });
    const route = await ctx.db.insert("routes", { label: "Morning Example", direction: "to_school", createdAtMs: DATE });
    const otherRoute = await ctx.db.insert("routes", { label: "Afternoon Example", direction: "from_school", createdAtMs: DATE });
    const version = await ctx.db.insert("routeVersions", { routeId: route, label: "Morning Example", path: [] });
    await ctx.db.patch(route, { currentVersionId: version });
    const student = await ctx.db.insert("students", { displayName: "Child Example" });
    const invitation = await ctx.db.insert("scopedTokens", { tokenHash: "fictional", purpose: "route_enrollment", routeId: route, issuedAtMs: DATE, expiresAtMs: DATE + DAY, revoked: false, singleUse: false });
    const enrollments = [], links = [];
    for (const status of ["pending", "approved", "rejected"] as const) {
      for (let i = 0; i < (status === "pending" ? 216 : 57); i++) {
        const submittedAtMs = DATE - i * DAY;
        enrollments.push(await ctx.db.insert("enrollmentRequests", { applicantTokenIdentifier: "test|applicant", requestId: `${status}-${i}`, invitationId: invitation, routeId: i % 2 ? otherRoute : route, routeVersionId: version, studentName: "Child Example " + i, address: "Fictional school address", status, submittedAtMs, ...(status !== "pending" ? { reviewedAtMs: DATE, reviewedByUserId: staff } : {}) }));
        links.push(await ctx.db.insert("guardianLinkRequests", { guardianTokenIdentifier: "test|guardian", requestId: `${status}-${i}`, invitationId: invitation, studentId: student, guardianName: "Guardian Example " + i, status, submittedAtMs }));
      }
    }
    return { staff, route, otherRoute, enrollments, links };
  });
  return { t, ...ids, office: t.withIdentity({ tokenIdentifier: "test|request-office" }) };
}
describe("bounded private request history", () => {
  for (const kind of ["enrollment", "guardian"] as const) {
    it(kind + " reaches every status beyond the old limits in bounded submission order", async () => {
      const { office } = await setup();
      const query = kind === "enrollment" ? api.enrollment.pageRequests : api.guardianLinks.pageRequests;
      for (const status of ["pending", "approved", "rejected"] as const) {
        let cursor: string | undefined; const seen = new Set<string>(); let last = Infinity;
        do {
          const result = await office.query(query, { status, ...(cursor ? { cursor } : {}) });
          if (result.status !== "ready") throw Error("Fixture denied");
          expect(result.requests.length).toBeLessThanOrEqual(10);
          for (const request of result.requests) {
            const id = "enrollmentRequestId" in request ? request.enrollmentRequestId : request.linkRequestId;
            expect(seen.has(id)).toBe(false); seen.add(id); expect(request.status).toBe(status);
            expect(request.submittedAtMs).toBeLessThanOrEqual(last); last = request.submittedAtMs;
          }
          cursor = result.nextCursor ?? undefined;
          expect(seen.size).toBeLessThanOrEqual(216);
        } while (cursor);
        expect(seen.size).toBe(status === "pending" ? 216 : 57);
      }
    });
    it(kind + " filters inclusive UTC submission days and rejects invalid dates", async () => {
      const { office } = await setup(); const query = kind === "enrollment" ? api.enrollment.pageRequests : api.guardianLinks.pageRequests;
      const result = await office.query(query, { fromDate: "2026-11-29", throughDate: "2026-11-30" });
      if (result.status !== "ready") throw Error("Fixture denied");
      expect(result.requests.map(r => r.submittedAtMs)).toEqual([DATE, DATE - DAY]); expect(result.nextCursor).toBeNull();
      await expect(office.query(query, { fromDate: "2026-02-30" })).rejects.toThrow("Use a valid UTC submission date.");
      await expect(office.query(query, { fromDate: "2026-11-30", throughDate: "2026-11-29" })).rejects.toThrow("The end date must be on or after the start date.");
    });
    it(kind + " reauthorizes every page before private rows, dates or cursor processing", async () => {
      const { t, office, staff } = await setup(); const query = kind === "enrollment" ? api.enrollment.pageRequests : api.guardianLinks.pageRequests;
      const result = await office.query(query, {});
      if (result.status !== "ready" || !result.nextCursor) throw Error("No continuation");
      for (const role of ["family", "driver"] as const) {
        await t.run(ctx => ctx.db.insert("users", { tokenIdentifier: `test|${role}`, displayName: "Fictional Person", role }));
        const denied = await t.withIdentity({ tokenIdentifier: `test|${role}` }).query(query, { cursor: "malformed", fromDate: "invalid" });
        expect(denied.status).toBe("access_unavailable"); expect(denied).not.toHaveProperty("requests");
      }
      expect((await t.query(query, { cursor: "malformed" })).status).toBe("access_unavailable");
      await t.run(ctx => ctx.db.patch(staff, { staffAccessActive: false }));
      expect((await office.query(query, { cursor: result.nextCursor })).status).toBe("access_unavailable");
    });
  }
  it("pages an exact route independently and retains private review context", async () => {
    const { office, route, otherRoute } = await setup();
    let cursor: string | undefined; let count = 0;
    do {
      const result = await office.query(api.enrollment.pageRequests, { routeId: route, ...(cursor ? { cursor } : {}) });
      if (result.status !== "ready") throw Error("Fixture denied");
      for (const request of result.requests) { expect(request.routeId).toBe(route); expect(request.address).toBe("Fictional school address"); count++; }
      cursor = result.nextCursor ?? undefined;
    } while (cursor);
    expect(count).toBe(108);
    const other = await office.query(api.enrollment.pageRequests, { routeId: otherRoute, fromDate: "2026-11-30" });
    expect(other).toMatchObject({ status: "ready", requests: [], nextCursor: null });
    await expect(office.query(api.enrollment.pageRequests, { routeId: "malformed" })).rejects.toThrow("Choose a valid route");
  });
});
