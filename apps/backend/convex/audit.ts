import { type AuditEntry, type ListAuditResult, type AuditPageResult, SCHEMA_VERSION } from "@itssb/contracts";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { type QueryCtx, query } from "./_generated/server";
import { denied, staffCaller } from "./lib/staff";

/**
 * Staff audit view (docs/09 §10, docs/11 §7): who did what, to which
 * record, when, from where, and with what result. Rows never hold tokens
 * or addresses, so nothing private is shown here.
 */
export const list = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }): Promise<ListAuditResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const n = Math.min(Math.max(Math.floor(limit ?? 100), 1), 200);
    const rows = await ctx.db.query("auditLog").withIndex("by_at").order("desc").take(n);
    const entries: AuditEntry[] = [];
    for (const row of rows) {
      entries.push(await summarize(ctx, row));
    }
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), entries };
  },
});

async function actorName(ctx: QueryCtx, actor: Doc<"auditLog">["actor"]): Promise<string> {
  switch (actor.kind) {
    case "user":
      return (await ctx.db.get(actor.userId))?.displayName ?? "Unknown person";
    case "device":
      return `device:${(await ctx.db.get(actor.deviceId))?.label ?? "unknown"}`;
    case "identity":
      return "Applicant (not yet approved)";
    default:
      return "system";
  }
}

/** Cursor history is independent of the legacy latest-N endpoint. Dates filter server receipt in UTC. */
export const page = query({
  args: { cursor: v.optional(v.string()), resourceType: v.optional(v.string()), resourceId: v.optional(v.string()), fromDate: v.optional(v.string()), throughDate: v.optional(v.string()) },
  handler: async (ctx, args): Promise<AuditPageResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const resourceType = args.resourceType?.trim();
    const resourceId = args.resourceId?.trim();
    if ((resourceId && !resourceType) || (resourceType?.length ?? 0) > 100 || (resourceId?.length ?? 0) > 200) {
      throw new Error("Choose a record type and a valid record ID.");
    }
    const from = dateStart(args.fromDate) ?? 0;
    const through = dateStart(args.throughDate);
    const until = through === undefined ? Number.MAX_SAFE_INTEGER : through + 86_400_000;
    if (from >= until) throw new Error("The end date must be on or after the start date.");
    const query = resourceType && resourceId
      ? ctx.db.query("auditLog").withIndex("by_resource_at", q => q.eq("resourceType", resourceType).eq("resourceId", resourceId).gte("atMs", from).lt("atMs", until))
      : resourceType
        ? ctx.db.query("auditLog").withIndex("by_type_at", q => q.eq("resourceType", resourceType).gte("atMs", from).lt("atMs", until))
        : ctx.db.query("auditLog").withIndex("by_at", q => q.gte("atMs", from).lt("atMs", until));
    const result = await query.order("desc").paginate({ cursor: args.cursor ?? null, numItems: 25 });
    const entries = await Promise.all(result.page.map(row => summarize(ctx, row)));
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), entries,
      nextCursor: result.isDone ? null : result.continueCursor };
  },
});

function dateStart(date: string | undefined): number | undefined {
  if (!date) return undefined;
  const ms = Date.parse(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new Error("Use a valid UTC date.");
  }
  return ms;
}

async function summarize(ctx: QueryCtx, row: Doc<"auditLog">): Promise<AuditEntry> {
  return { auditId: row._id, atMs: row.atMs, actorName: await actorName(ctx, row.actor), action: row.action,
    resourceType: row.resourceType, resourceId: row.resourceId ?? null, result: row.result,
    reason: row.reason ?? null, source: row.source ?? null, capturedAtMs: row.capturedAtMs ?? null };
}
