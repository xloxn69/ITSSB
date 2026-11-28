import { type LinkedRun, MAX_FUTURE_SKEW_MS, MAX_QUEUED_ACTION_AGE_MS, type RunHistoryEvent } from "@itssb/contracts";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/**
 * A run's history for staff (docs/08 §11, docs/13 D14), oldest first: who
 * started it on which bus, who cancelled it and why, the run it replaced or
 * that replaced it, how it ended, and the students removed from its route
 * while it was going. Staff-only: the caller must already be checked.
 */
export async function runHistory(
  ctx: QueryCtx,
  run: Doc<"runs">,
): Promise<{ history: RunHistoryEvent[]; historyTruncated: boolean }> {
  const names = new Map<Id<"users">, string | null>();
  const nameOf = async (id: Id<"users"> | undefined) => {
    if (!id) return null;
    if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.displayName ?? null);
    return names.get(id) ?? null;
  };
  const busOf = async (id: Id<"devices"> | undefined) => (id ? ((await ctx.db.get(id))?.busLabel ?? null) : null);
  const linked = async (id: Id<"runs">): Promise<{ run: LinkedRun; startedAtMs: number | null } | null> => {
    const other = await ctx.db.get(id);
    if (!other) return null;
    return { run: { runId: other._id, busLabel: await busOf(other.deviceId), state: other.state }, startedAtMs: startOf(other) };
  };

  const events: RunHistoryEvent[] = [];
  const bus = await busOf(run.deviceId);
  const startedAtMs = startOf(run);
  if (startedAtMs !== null) {
    events.push({ kind: "started", atMs: startedAtMs, driverName: await nameOf(run.driverUserId), busLabel: bus });
  }
  if (run.replacesRunId) {
    const prior = await linked(run.replacesRunId);
    if (prior) events.push({ kind: "replaces", atMs: startedAtMs ?? run._creationTime, run: prior.run });
  }
  if (run.state === "cancelled" && run.cancelledAtMs !== undefined) {
    events.push({
      kind: "cancelled",
      atMs: run.cancelledAtMs,
      byName: await nameOf(run.cancelledByUserId),
      reason: run.cancelReason ?? null,
      replacementBusLabel: await busOf(run.replacementDeviceId),
    });
  }
  if (run.replacedByRunId) {
    const next = await linked(run.replacedByRunId);
    if (next) events.push({ kind: "replaced_by", atMs: next.startedAtMs ?? run.cancelledAtMs ?? run._creationTime, run: next.run });
  }
  if (run.state === "completed" && run.endedAtMs !== undefined) {
    events.push({ kind: "ended", atMs: run.endCapturedAtMs ?? run.endedAtMs, driverName: await nameOf(run.endedByDriverUserId), busLabel: bus });
  }
  const removals = await removalsDuring(ctx, run, nameOf);
  events.push(...removals.events);
  // Stable: same-millisecond events keep the order above (a start before what follows it).
  return { history: events.toSorted((a, b) => a.atMs - b.atMs), historyTruncated: removals.truncated };
}

/** When the run started on the bus, else when the server received the start. */
function startOf(run: Doc<"runs">): number | null {
  return run.startCapturedAtMs ?? run.startedAtMs ?? null;
}

/** Most roster removals one run's history lists; more set `historyTruncated`. */
export const MAX_HISTORY_REMOVALS = 50;

/**
 * When the run was going, by the bus's clock where it was recorded (a run
 * ended offline ends when the driver ended it, not when that reached the
 * server), else the server's. A cancelled run ends when staff cancelled it.
 */
function runWindow(run: Doc<"runs">): { from: number; until: number } {
  const from = startOf(run) ?? run._creationTime;
  if (run.state === "cancelled") return { from, until: run.cancelledAtMs ?? run.endedAtMs ?? Number.POSITIVE_INFINITY };
  if (run.state === "completed") return { from, until: run.endCapturedAtMs ?? run.endedAtMs ?? Number.POSITIVE_INFINITY };
  return { from, until: Number.POSITIVE_INFINITY };
}

/**
 * Removals from this run's route version made while the run was going,
 * from the audit log. A driver's removal queued offline counts by when it
 * was made on the bus, not when it reached the server. Only allowed
 * removals received in the window (widened by the queued-action limits)
 * are read, through an index, and at most `MAX_HISTORY_REMOVALS` of them.
 */
async function removalsDuring(
  ctx: QueryCtx,
  run: Doc<"runs">,
  nameOf: (id: Id<"users"> | undefined) => Promise<string | null>,
): Promise<{ events: RunHistoryEvent[]; truncated: boolean }> {
  const versionId = ctx.db.normalizeId("routeVersions", run.routeVersionId);
  if (!versionId) return { events: [], truncated: false };
  const { from, until } = runWindow(run);
  // A removal arrives no earlier than its capture (less clock skew) and no later than the queued-action limit.
  const receivedFrom = from - MAX_FUTURE_SKEW_MS;
  const receivedUntil = until + MAX_QUEUED_ACTION_AGE_MS;
  const assignments = await ctx.db
    .query("assignments")
    .withIndex("by_route_version", (q) => q.eq("routeVersionId", versionId))
    .collect();
  const out: RunHistoryEvent[] = [];
  for (const a of assignments) {
    const limit = MAX_HISTORY_REMOVALS + 1 - out.length;
    const rows = await ctx.db
      .query("auditLog")
      .withIndex("by_resource_action", (q) => {
        const range = q
          .eq("resourceType", "assignments")
          .eq("resourceId", a._id)
          .eq("action", "assignment.remove")
          .eq("result", "allowed")
          .gte("atMs", receivedFrom);
        return Number.isFinite(receivedUntil) ? range.lte("atMs", receivedUntil) : range;
      })
      .take(limit);
    for (const row of rows) {
      const madeAtMs = row.capturedAtMs ?? row.atMs;
      if (madeAtMs < from || madeAtMs > until) continue;
      if (out.length === MAX_HISTORY_REMOVALS) return { events: out, truncated: true };
      const student = await ctx.db.get(a.studentId);
      out.push({
        kind: "assignment_removed",
        atMs: madeAtMs,
        receivedAtMs: row.atMs,
        studentDisplayName: student?.displayName ?? "Student",
        byName: row.actor.kind === "user" ? await nameOf(row.actor.userId) : null,
        reason: row.reason ?? null,
        source: row.source === "staff_web" || row.source === "driver_device" ? row.source : null,
      });
    }
    // The read stopped at its limit: there may be more than were looked at.
    if (rows.length === limit) return { events: out, truncated: true };
  }
  return { events: out, truncated: false };
}
