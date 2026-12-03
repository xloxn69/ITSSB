import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const path = [{ latitude: 34.1, longitude: -83.98 }, { latitude: 34.1005, longitude: -83.98 }];
async function setup() {
  const t = convexTest(schema, modules);
  await t.run(ctx => ctx.db.insert("users", { tokenIdentifier: "test|reviewer", role: "staff", displayName: "Riley Example" }));
  const staff = t.withIdentity({ tokenIdentifier: "test|reviewer" });
  const draftId = await t.mutation(internal.routes.recordDraft, {
    label: "Fictional morning", direction: "to_school", path,
    stops: [{ ...path[1]!, label: "Fictional corner" }],
  });
  return { t, staff, draftId };
}

describe("staff route review geography and reasons", () => {
  it("returns the current immutable geometry for comparison without changing a running trip", async () => {
    const { t, staff, draftId } = await setup();
    const approved = await staff.mutation(api.routes.approveDraft, { draftId });
    if (approved.status !== "approved") throw Error("fixture approval failed");
    const runId = await t.run(async ctx => {
      const deviceId = await ctx.db.insert("devices", { label: "Fictional bus", credentialHash: "fixture", revoked: false });
      return ctx.db.insert("runs", { deviceId, routeVersionId: approved.routeVersionId, state: "active", startRequestId: "fixture-start" });
    });
    const before = await t.run(ctx => ctx.db.get(runId));
    const revision = await t.mutation(internal.routes.recordDraft, {
      routeId: approved.routeId as Id<"routes">, label: "Fictional revision", direction: "to_school",
      path: path.map(p => ({ ...p, longitude: p.longitude + 0.001 })), stops: [{ ...path[1]!, label: "Changed corner" }],
    });
    const detail = await staff.query(api.routes.getDraft, { draftId: revision });
    expect(detail).toMatchObject({ status: "ready", draft: { currentApprovedVersion: {
      routeVersionId: approved.routeVersionId, label: "Fictional morning", versionNumber: 1,
      path, stops: [{ label: "Fictional corner", sequence: 0 }],
    } } });
    expect(await staff.query(api.routes.getDraft, { draftId })).toMatchObject({ draft: { status: "approved", path } });
    expect(await t.run(ctx => ctx.db.get(runId))).toEqual(before);
  });

  it("saves an approval reason once and an idempotent replay cannot overwrite it", async () => {
    const { staff, draftId } = await setup();
    const first = await staff.mutation(api.routes.approveDraft, { draftId, reason: " Checked the fictional road on site. " });
    const replay = await staff.mutation(api.routes.approveDraft, { draftId, reason: "Changed replay must not replace the decision" });
    expect(first).toMatchObject({ status: "approved" });
    expect(replay).toMatchObject({ status: "approved" });
    expect(await staff.query(api.routes.getDraft, { draftId })).toMatchObject({ draft: { decisionReason: "Checked the fictional road on site." } });
  });

  it("does not invent an order for a legacy approved stop", async () => {
    const { t, staff, draftId } = await setup();
    const approved = await staff.mutation(api.routes.approveDraft, { draftId });
    if (approved.status !== "approved") throw Error("fixture approval failed");
    await t.run(async ctx => {
      const stop = await ctx.db.query("stops").first();
      if (!stop) throw Error("fixture stop missing");
      await ctx.db.patch(stop._id, { sequence: undefined });
    });
    const revision = await t.mutation(internal.routes.recordDraft, {
      routeId: approved.routeId as Id<"routes">, label: "Fictional revision", direction: "to_school", path,
      stops: [{ ...path[1]!, label: "New corner" }],
    });
    expect(await staff.query(api.routes.getDraft, { draftId: revision })).toMatchObject({ draft: {
      currentApprovedVersion: { stops: [{ sequence: null, label: "Fictional corner" }] },
    } });
  });

  it("refuses supplied blank or oversized approval notes without publishing", async () => {
    const { staff, draftId } = await setup();
    for (const reason of [" ", "x".repeat(501)]) {
      expect(await staff.mutation(api.routes.approveDraft, { draftId, reason })).toMatchObject({ status: "refused", code: "reason_required" });
    }
    expect(await staff.query(api.routes.getDraft, { draftId })).toMatchObject({ draft: { status: "submitted", currentApprovedVersion: null } });
  });

  it("keeps older clients compatible and denies geometry and decisions before reading an invalid ID", async () => {
    const { t, staff, draftId } = await setup();
    expect(await t.query(api.routes.getDraft, { draftId: "not-a-draft" })).toMatchObject({ status: "access_unavailable" });
    expect(await t.mutation(api.routes.approveDraft, { draftId: "not-a-draft", reason: "review" })).toMatchObject({ status: "access_unavailable" });
    expect(await staff.mutation(api.routes.approveDraft, { draftId })).toMatchObject({ status: "approved" });
  });
});
