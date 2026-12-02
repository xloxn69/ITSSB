import {
  MAX_TRANSPORT_EMAIL_LENGTH,
  MAX_TRANSPORT_HOURS_LENGTH,
  MAX_TRANSPORT_OFFICE_NAME_LENGTH,
  MAX_TRANSPORT_PHONE_LENGTH,
  SCHEMA_VERSION,
  SCHOOL_CONTACT_REFUSAL_CODES,
  type SchoolTransportContactResult,
} from "@itssb/contracts";
import { v } from "convex/values";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { callerIdentity } from "./lib/family";
import { accessUnavailable, audit, denied, staffCaller } from "./lib/staff";
import { okResult, refusedResult, staffActionResult } from "./lib/staffResults";

const nullableString = v.union(v.string(), v.null());
const contactFields = {
  officeName: v.string(),
  phone: nullableString,
  email: nullableString,
  hours: nullableString,
};
const settings = (ctx: Pick<QueryCtx, "db">) => ctx.db.query("schoolTransportContact")
  .withIndex("by_scope", q => q.eq("scope", "school")).unique();

export const get = query({
  args: { readKey: v.optional(v.string()) },
  returns: v.union(accessUnavailable, v.object({
    schemaVersion: v.literal(SCHEMA_VERSION),
    status: v.literal("ready"),
    serverNowMs: v.number(),
    contact: v.union(v.null(), v.object(contactFields)),
  })),
  handler: async (ctx): Promise<SchoolTransportContactResult> => {
    // Pending applicants may not have an approved user row. This is only the
    // school's published office information, with no student or account data.
    if (!await callerIdentity(ctx)) return denied("unauthenticated");
    const row = await settings(ctx);
    const contact = row && { officeName: row.officeName, phone: row.phone, email: row.email, hours: row.hours };
    return { schemaVersion: SCHEMA_VERSION, status: "ready", serverNowMs: Date.now(), contact };
  },
});

type Refusal = (typeof SCHOOL_CONTACT_REFUSAL_CODES)[number];
const result = staffActionResult(SCHOOL_CONTACT_REFUSAL_CODES);

export const save = mutation({
  args: { officeName: v.string(), phone: v.string(), email: v.string(), hours: v.string() },
  returns: result,
  handler: async (ctx, input) => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "schoolContact.save", "schoolTransportContact", "school", "denied");
      return denied(caller.reason);
    }
    const officeName = input.officeName.trim();
    const phone = input.phone?.trim() || null;
    const email = input.email?.trim() || null;
    const hours = input.hours?.trim() || null;
    if (!officeName || officeName.length > MAX_TRANSPORT_OFFICE_NAME_LENGTH ||
        (hours && hours.length > MAX_TRANSPORT_HOURS_LENGTH) ||
        [officeName, hours].some(value => value && /[\r\n\t]/.test(value))) {
      return refusedResult<Refusal>("invalid_contact", "Enter an office name and short office hours.");
    }
    if (phone && (phone.length > MAX_TRANSPORT_PHONE_LENGTH || !/^\+?[0-9 ().-]+$/.test(phone) ||
        !/^\d{7,15}$/.test(phone.replace(/\D/g, "")))) {
      return refusedResult<Refusal>("invalid_contact", "Enter an office phone number with 7 to 15 digits.");
    }
    const emailPattern = /^[A-Za-z0-9!_+-]+(?:\.[A-Za-z0-9!_+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
    if (email && (email.length > MAX_TRANSPORT_EMAIL_LENGTH ||
        email.indexOf("@") > 64 || !emailPattern.test(email))) {
      return refusedResult<Refusal>("invalid_contact", "Enter an office email address.");
    }
    if (!phone && !email) return refusedResult<Refusal>("missing_channel", "Enter an office phone number or email address.");
    const prior = await settings(ctx);
    const contact = { scope: "school" as const, officeName, phone, email, hours };
    if (prior) await ctx.db.patch(prior._id, contact);
    else await ctx.db.insert("schoolTransportContact", contact);
    await audit(ctx, caller.user, "schoolContact.save", "schoolTransportContact", "school", "allowed");
    return okResult<Refusal>();
  },
});

export const clear = mutation({
  args: {},
  returns: result,
  handler: async ctx => {
    const caller = await staffCaller(ctx);
    if (!caller.ok) {
      await audit(ctx, caller.user, "schoolContact.clear", "schoolTransportContact", "school", "denied");
      return denied(caller.reason);
    }
    const prior = await settings(ctx);
    if (prior) await ctx.db.delete(prior._id);
    await audit(ctx, caller.user, "schoolContact.clear", "schoolTransportContact", "school", "allowed");
    return okResult<Refusal>();
  },
});
