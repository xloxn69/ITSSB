import {
  CALENDAR_REFUSAL_CODES,
  type CalendarRefusalCode,
  type CalendarResult,
  endOfLocalDayMs,
  isValidTimeZone,
  type ListServiceDaysResult,
  localDate,
  MAX_LATE_START_MINUTES,
  MAX_STAFF_REASON_LENGTH,
  SCHEMA_VERSION,
  type ServiceDay,
} from "@itssb/contracts";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { accessUnavailable, audit, denied, staffCaller } from "./lib/staff";
import { boundedText, okResult, refusedResult, staffActionResult } from "./lib/staffResults";

/**
 * Service calendar (docs/12 §3, §7): dates with no service or a late start,
 * each with a family-facing notice. Only today and later can be changed, so
 * the record of what was announced for a past day stays as it was.
 */

const result = staffActionResult(CALENDAR_REFUSAL_CODES);
const ok = okResult<CalendarRefusalCode>;
const refused = refusedResult<CalendarRefusalCode>;

/** A real calendar date in `YYYY-MM-DD` form. */
export function isCalendarDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value;
}

/** Shift a date label in UTC; service-day boundaries are resolved separately in its zone. */
function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 24 * 60 * 60_000).toISOString().slice(0, 10);
}

const nullable = <T extends Parameters<typeof v.union>[0]>(x: T) => v.union(x, v.null());

export const listDays = query({
  args: {},
  returns: v.union(
    v.object({
      schemaVersion: v.literal(SCHEMA_VERSION),
      status: v.literal("ready"),
      serverNowMs: v.number(),
      serviceTimezone: v.optional(nullable(v.string())),
      days: v.array(
        v.object({
          serviceDate: v.string(),
          timezone: v.string(),
          status: v.union(v.literal("no_service"), v.literal("late_start")),
          lateStartMinutes: nullable(v.number()),
          notice: v.string(),
          setByName: nullable(v.string()),
          setAtMs: v.number(),
        }),
      ),
    }),
    accessUnavailable,
  ),
  handler: async (ctx): Promise<ListServiceDaysResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) return denied(caller.reason);
    const nowMs = Date.now();
    const days: ServiceDay[] = [];
    // Upcoming entries first; 30 days of history for context.
    const from = new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    for (const row of await ctx.db
      .query("serviceDays")
      .withIndex("by_date", (q) => q.gte("serviceDate", from))
      .take(366)) {
      days.push({
        serviceDate: row.serviceDate,
        timezone: row.timezone,
        status: row.status,
        lateStartMinutes: row.lateStartMinutes ?? null,
        notice: row.notice,
        setByName: (await ctx.db.get(row.setByUserId))?.displayName ?? null,
        setAtMs: row.setAtMs,
      });
    }
    const settings = await ctx.db.query("schoolServiceSettings").withIndex("by_scope", (q) => q.eq("scope", "school")).unique();
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: nowMs, days, serviceTimezone: settings?.serviceTimezone ?? null };
  },
});

/** Explicit staff configuration for this deployment's single school. Existing days stay unchanged. */
export const setServiceTimezone = mutation({
  args: { timezone: v.string() },
  returns: result,
  handler: async (ctx, { timezone }): Promise<CalendarResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "calendar.setServiceTimezone", "schoolServiceSettings", "school", "denied");
      return denied(caller.reason);
    }
    // Intl also accepts numeric offsets on some runtimes; configuration requires a named IANA zone.
    if (/^[+-]/.test(timezone) || !isValidTimeZone(timezone)) {
      return refused("invalid_timezone", "Choose a named IANA time zone, such as America/New_York.");
    }
    const settings = await ctx.db.query("schoolServiceSettings").withIndex("by_scope", (q) => q.eq("scope", "school")).unique();
    const row = { scope: "school" as const, serviceTimezone: timezone, setByUserId: caller.user._id, setAtMs: Date.now() };
    if (settings) await ctx.db.replace(settings._id, row);
    else await ctx.db.insert("schoolServiceSettings", row);
    await audit(ctx, caller.user, "calendar.setServiceTimezone", "schoolServiceSettings", "school", "allowed");
    return ok();
  },
});

/** Adds or replaces the entry for one date. */
export const setDay = mutation({
  args: {
    serviceDate: v.string(),
    timezone: v.string(),
    status: v.union(v.literal("no_service"), v.literal("late_start")),
    lateStartMinutes: v.optional(v.number()),
    notice: v.string(),
  },
  returns: result,
  handler: async (ctx, args): Promise<CalendarResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "calendar.setDay", "serviceDays", args.serviceDate, "denied");
      return denied(caller.reason);
    }
    if (!isCalendarDate(args.serviceDate)) return refused("invalid_date", "Use a real date (YYYY-MM-DD).");
    if (!isValidTimeZone(args.timezone)) return refused("invalid_timezone", "Use a time zone like America/New_York.");
    const existing = await ctx.db
      .query("serviceDays")
      .withIndex("by_date", (q) => q.eq("serviceDate", args.serviceDate))
      .unique();
    // Past in the requested zone, or in the zone the entry was announced in:
    // naming another zone must not reopen a day that already happened.
    const nowMs = Date.now();
    if (
      args.serviceDate < localDate(nowMs, args.timezone) ||
      (existing && existing.serviceDate < localDate(nowMs, existing.timezone))
    ) {
      return refused("past_date", "Past days can't be changed; they record what was announced.");
    }
    const settings = await ctx.db.query("schoolServiceSettings").withIndex("by_scope", (q) => q.eq("scope", "school")).unique();
    if (!settings) return refused("invalid_timezone", "Configure the school's service time zone before saving an exception.");
    if (args.timezone !== settings.serviceTimezone) {
      return refused("invalid_timezone", "The time zone must match the school's configured service time zone. Reload the calendar.");
    }
    if (existing && existing.timezone !== settings.serviceTimezone) {
      return refused("invalid_timezone", "This exception keeps its originally announced time zone. Remove it explicitly before creating a replacement in the school zone.");
    }
    // Different date labels can overlap after a school-zone change. Every
    // supported offset is less than 24 hours, so only two neighboring dates
    // on either side can intersect this interval, including legacy offsets.
    const startsAtMs = endOfLocalDayMs(shiftDate(args.serviceDate, -1), settings.serviceTimezone);
    const endsAtMs = endOfLocalDayMs(args.serviceDate, settings.serviceTimezone);
    const neighbors = await ctx.db.query("serviceDays").withIndex("by_date", (q) =>
      q.gte("serviceDate", shiftDate(args.serviceDate, -2)).lte("serviceDate", shiftDate(args.serviceDate, 2)),
    ).collect();
    for (const neighbor of neighbors) {
      if (neighbor.serviceDate === args.serviceDate || !isValidTimeZone(neighbor.timezone)) continue;
      const neighborStart = endOfLocalDayMs(shiftDate(neighbor.serviceDate, -1), neighbor.timezone);
      const neighborEnd = endOfLocalDayMs(neighbor.serviceDate, neighbor.timezone);
      if (neighborEnd > nowMs && startsAtMs < neighborEnd && neighborStart < endsAtMs) {
        return refused("invalid_timezone", `This day overlaps the exception for ${neighbor.serviceDate} (${neighbor.timezone}). Resolve that exception explicitly before saving this day.`);
      }
    }
    const notice = boundedText(args.notice, MAX_STAFF_REASON_LENGTH);
    if (!notice) return refused("notice_required", `Write the notice families see, 1 to ${MAX_STAFF_REASON_LENGTH} characters.`);
    const minutes = args.lateStartMinutes;
    const lateStart =
      args.status === "late_start" && minutes !== undefined && Number.isInteger(minutes) && minutes >= 1 && minutes <= MAX_LATE_START_MINUTES
        ? minutes
        : null;
    if (args.status === "late_start" && lateStart === null) {
      return refused("invalid_delay", `A late start is 1 to ${MAX_LATE_START_MINUTES} whole minutes.`);
    }
    const row = {
      serviceDate: args.serviceDate,
      timezone: settings.serviceTimezone,
      status: args.status,
      notice,
      setByUserId: caller.user._id,
      setAtMs: Date.now(),
      ...(lateStart !== null ? { lateStartMinutes: lateStart } : {}),
    };
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert("serviceDays", row);
    await audit(ctx, caller.user, "calendar.setDay", "serviceDays", args.serviceDate, "allowed");
    return ok();
  },
});

/** Returns a future date to a normal operating day. */
export const removeDay = mutation({
  args: { serviceDate: v.string() },
  returns: result,
  handler: async (ctx, { serviceDate }): Promise<CalendarResult> => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "calendar.removeDay", "serviceDays", serviceDate, "denied");
      return denied(caller.reason);
    }
    const existing = isCalendarDate(serviceDate)
      ? await ctx.db
          .query("serviceDays")
          .withIndex("by_date", (q) => q.eq("serviceDate", serviceDate))
          .unique()
      : null;
    if (!existing) return refused("not_found", "There is no entry for that date.");
    if (serviceDate < localDate(Date.now(), existing.timezone)) {
      return refused("past_date", "Past days can't be changed; they record what was announced.");
    }
    await ctx.db.delete(existing._id);
    await audit(ctx, caller.user, "calendar.removeDay", "serviceDays", serviceDate, "allowed");
    return ok();
  },
});
