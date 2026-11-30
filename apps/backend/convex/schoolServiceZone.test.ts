import { endOfLocalDayMs } from "@itssb/contracts";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const TZ = "America/New_York";
const day = { serviceDate: "2027-03-14", timezone: TZ, status: "no_service" as const, notice: "Teacher workday: no buses." };

async function setup() {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-03-13T12:00:00Z"));
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("users", { tokenIdentifier: "test|staff", role: "staff", displayName: "Riley Staff" });
    const familyId = await ctx.db.insert("users", { tokenIdentifier: "test|family", role: "family", displayName: "Sam Example" });
    const studentId = await ctx.db.insert("students", { userId: familyId, displayName: "Sam Example" });
    const routeVersionId = await ctx.db.insert("routeVersions", { label: "Fictional Route", path: [] });
    const stopId = await ctx.db.insert("stops", { routeVersionId, label: "Example stop", latitude: 0, longitude: 0 });
    const assignmentId = await ctx.db.insert("assignments", { studentId, routeVersionId, stopId, status: "approved" });
    await ctx.db.insert("users", { tokenIdentifier: "test|stranger", role: "family", displayName: "Lee Example" });
    return { staffId, assignmentId };
  });
  return { t, ...ids, staff: t.withIdentity({ tokenIdentifier: "test|staff" }), family: t.withIdentity({ tokenIdentifier: "test|family" }) };
}

afterEach(() => vi.restoreAllMocks());

describe("school service zone", () => {
  it("requires explicit school configuration without changing legacy exceptions", async () => {
    const s = await setup();
    expect(await s.staff.mutation(api.calendar.setDay, day)).toMatchObject({ status: "refused", code: "invalid_timezone" });
    expect(await s.staff.query(api.calendar.listDays, {})).toMatchObject({ serviceTimezone: null, days: [] });
    await s.t.run((ctx) => ctx.db.insert("serviceDays", { ...day, timezone: "Pacific/Honolulu", setByUserId: s.staffId, setAtMs: Date.now() }));
    const before = await s.t.run((ctx) => ctx.db.query("serviceDays").collect());
    expect(await s.staff.mutation(api.calendar.setServiceTimezone, { timezone: TZ })).toMatchObject({ status: "ok" });
    expect(await s.t.run((ctx) => ctx.db.query("serviceDays").collect())).toEqual(before);
    vi.mocked(Date.now).mockReturnValue(Date.parse("2027-03-14T05:00:00Z"));
    expect(await s.family.query(api.tracking.myRun, { assignmentId: s.assignmentId })).toMatchObject({ serviceNotice: null });
    vi.mocked(Date.now).mockReturnValue(Date.parse("2027-03-14T10:00:00Z"));
    expect(await s.family.query(api.tracking.myRun, { assignmentId: s.assignmentId })).toMatchObject({
      serviceNotice: { serviceDate: day.serviceDate, timezone: "Pacific/Honolulu", validUntilMs: Date.parse("2027-03-15T10:00:00Z") },
    });
    expect(await s.staff.mutation(api.calendar.setDay, day)).toMatchObject({ status: "refused", code: "invalid_timezone" });
    expect(await s.t.run((ctx) => ctx.db.query("serviceDays").collect())).toEqual(before);
    // Changing the school's setting never migrates an already announced day.
    await s.staff.mutation(api.calendar.setServiceTimezone, { timezone: "Europe/London" });
    expect(await s.t.run((ctx) => ctx.db.query("serviceDays").collect())).toEqual(before);
    expect(await s.staff.mutation(api.calendar.removeDay, { serviceDate: day.serviceDate })).toMatchObject({ status: "ok" });
    expect(await s.staff.mutation(api.calendar.setDay, { ...day, timezone: "Europe/London" })).toMatchObject({ status: "ok" });
    const settingsAudit = await s.t.run((ctx) => ctx.db.query("auditLog").collect());
    expect(settingsAudit.filter((row) => row.action === "calendar.setServiceTimezone").map((row) => row.result)).toEqual(["allowed", "allowed"]);
  });

  it("rejects browser zones, numeric offsets and unauthorized configuration; persists the school setting", async () => {
    const s = await setup();
    for (const caller of [s.t, s.family]) {
      expect(await caller.mutation(api.calendar.setServiceTimezone, { timezone: TZ })).toMatchObject({ status: "access_unavailable" });
      expect(await caller.query(api.calendar.listDays, {})).toMatchObject({ status: "access_unavailable" });
      expect(await caller.mutation(api.calendar.setDay, day)).toMatchObject({ status: "access_unavailable" });
    }
    for (const timezone of ["Mars/Base", "+05:00", ""]) {
      expect(await s.staff.mutation(api.calendar.setServiceTimezone, { timezone })).toMatchObject({ status: "refused", code: "invalid_timezone" });
    }
    await s.staff.mutation(api.calendar.setServiceTimezone, { timezone: TZ });
    expect(await s.staff.query(api.calendar.listDays, {})).toMatchObject({ serviceTimezone: TZ });
    for (const timezone of ["Pacific/Honolulu", "Asia/Tokyo", "Europe/London"]) {
      expect(await s.staff.mutation(api.calendar.setDay, { ...day, timezone })).toMatchObject({ status: "refused", code: "invalid_timezone" });
    }
    expect(await s.staff.mutation(api.calendar.setDay, day)).toMatchObject({ status: "ok" });
    expect(await s.staff.mutation(api.calendar.setDay, { ...day, notice: "Updated notice" })).toMatchObject({ status: "ok" });
    const rows = await s.t.run((ctx) => ctx.db.query("serviceDays").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ timezone: TZ, notice: "Updated notice" });
    expect(await s.t.withIdentity({ tokenIdentifier: "test|stranger" }).query(api.tracking.myRun, { assignmentId: s.assignmentId })).toMatchObject({ status: "access_unavailable" });
  });

  it.each([
    ["America/New_York", "Asia/Tokyo", "2027-03-14", "2027-03-15"],
    ["Asia/Tokyo", "America/New_York", "2027-03-15", "2027-03-14"],
    ["America/New_York", "Asia/Tokyo", "2027-11-07", "2027-11-08"],
    ["-23:00", "Pacific/Kiritimati", "2027-03-14", "2027-03-16"],
  ])("refuses overlapping legacy service intervals from %s to %s", async (oldZone, newZone, oldDate, newDate) => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.insert("serviceDays", { ...day, serviceDate: oldDate, timezone: oldZone, setByUserId: s.staffId, setAtMs: Date.now() }));
    await s.staff.mutation(api.calendar.setServiceTimezone, { timezone: newZone });
    const before = await s.t.run((ctx) => ctx.db.query("serviceDays").collect());
    expect(await s.staff.mutation(api.calendar.setDay, { ...day, serviceDate: newDate, timezone: newZone, status: "late_start", lateStartMinutes: 20 })).toMatchObject({ status: "refused", code: "invalid_timezone" });
    expect(await s.t.run((ctx) => ctx.db.query("serviceDays").collect())).toEqual(before);
    expect(await s.staff.mutation(api.calendar.removeDay, { serviceDate: oldDate })).toMatchObject({ status: "ok" });
    expect(await s.staff.mutation(api.calendar.setDay, { ...day, serviceDate: newDate, timezone: newZone, status: "late_start", lateStartMinutes: 20 })).toMatchObject({ status: "ok" });
  });

  it("allows today's notice once an overlapping legacy day has expired, without deleting its history", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.insert("serviceDays", { ...day, setByUserId: s.staffId, setAtMs: Date.now() }));
    await s.staff.mutation(api.calendar.setServiceTimezone, { timezone: "Asia/Tokyo" });
    vi.mocked(Date.now).mockReturnValue(Date.parse("2027-03-15T04:00:00Z"));
    expect(await s.staff.mutation(api.calendar.removeDay, { serviceDate: day.serviceDate })).toMatchObject({ status: "refused", code: "past_date" });
    expect(await s.staff.mutation(api.calendar.setDay, { ...day, serviceDate: "2027-03-15", timezone: "Asia/Tokyo" })).toMatchObject({ status: "ok" });
    expect(await s.t.run((ctx) => ctx.db.query("serviceDays").collect())).toHaveLength(2);
    expect(await s.family.query(api.tracking.myRun, { assignmentId: s.assignmentId })).toMatchObject({ serviceNotice: { serviceDate: "2027-03-15", timezone: "Asia/Tokyo" } });
  });

  it("allows adjacent school days that only touch at midnight across DST", async () => {
    const s = await setup();
    await s.staff.mutation(api.calendar.setServiceTimezone, { timezone: TZ });
    for (const serviceDate of ["2027-03-13", "2027-03-14", "2027-03-15"]) {
      expect(await s.staff.mutation(api.calendar.setDay, { ...day, serviceDate })).toMatchObject({ status: "ok" });
    }
    expect(await s.t.run((ctx) => ctx.db.query("serviceDays").collect())).toHaveLength(3);
  });

  it.each([
    ["2027-03-14", "2027-03-14T05:00:00Z", "2027-03-15T04:00:00Z"],
    ["2027-11-07", "2027-11-07T04:00:00Z", "2027-11-08T05:00:00Z"],
  ])("uses school midnight and DST for %s family visibility and past-day guards", async (serviceDate, starts, ends) => {
    const s = await setup();
    await s.staff.mutation(api.calendar.setServiceTimezone, { timezone: TZ });
    expect(await s.staff.mutation(api.calendar.setDay, { ...day, serviceDate })).toMatchObject({ status: "ok" });
    for (const [nowMs, visible] of [[Date.parse(starts) - 1, false], [Date.parse(starts), true], [Date.parse(ends) - 1, true], [Date.parse(ends), false]] as const) {
      vi.mocked(Date.now).mockReturnValue(nowMs);
      const result = await s.family.query(api.tracking.myRun, { assignmentId: s.assignmentId });
      expect(result).toMatchObject({ serviceNotice: visible ? { serviceDate, timezone: TZ, validUntilMs: Date.parse(ends) } : null });
    }
    expect(endOfLocalDayMs(serviceDate, TZ)).toBe(Date.parse(ends));
    expect(await s.staff.mutation(api.calendar.setDay, { ...day, serviceDate })).toMatchObject({ status: "refused", code: "past_date" });
    expect(await s.staff.mutation(api.calendar.removeDay, { serviceDate })).toMatchObject({ status: "refused", code: "past_date" });
  });
});
