import { v } from "convex/values";

export const requestPageArgs = {
  cursor: v.optional(v.string()),
  status: v.optional(v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected"))),
  fromDate: v.optional(v.string()), throughDate: v.optional(v.string()),
};

/** Submission dates are inclusive UTC days, independent of the office's clock zone. */
export function requestDateRange(args: { fromDate?: string; throughDate?: string }) {
  const start = (date: string | undefined): number | undefined => {
    if (!date) return undefined;
    const value = Date.parse(`${date}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value) || new Date(value).toISOString().slice(0, 10) !== date) {
      throw new Error("Use a valid UTC submission date.");
    }
    return value;
  };
  const from = start(args.fromDate) ?? 0;
  const through = start(args.throughDate);
  const until = through === undefined ? Number.MAX_SAFE_INTEGER : through + 86_400_000;
  if (from >= until) throw new Error("The end date must be on or after the start date.");
  return { from, until };
}
