import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { staffFixtureSource } from "../dev/staffFixtures";
import { ServiceNoticeContent } from "../family/ServiceNoticeContent";
import { runSnapshot } from "../tracking/mapping";
import { noTripCopy } from "../tracking/presentation";
import { CalendarContent, CalendarPage } from "./CalendarPage";
import { resolveZone, schoolClock } from "./schoolTime";

const notice = { serviceDate: "2027-03-14", timezone: "America/New_York", status: "no_service" as const, lateStartMinutes: null, notice: "Teacher workday: no buses.", validUntilMs: 1805083200000 };

const day = (serviceDate: string, text: string) => ({ serviceDate, timezone: "America/Los_Angeles", status: "no_service" as const,
  lateStartMinutes: null, notice: text, setAtMs: 0, setByName: "Example Staff" });

describe("service exception presentation", () => {
  it("keeps exception and settings forms hidden until an authorized settings response arrives", () => {
    const html = renderToStaticMarkup(<CalendarPage source={staffFixtureSource("staff-loading")} />);
    expect(html).toContain("Loading");
    expect(html).not.toContain("<input");
  });
  it("shows the affected service date and recorded zone on the actual family status path", () => {
    expect(noTripCopy({ endedRun: null, serviceNotice: notice }).age).toBe("2027-03-14 (America/New_York)");
  });

  it.each([notice, { ...notice, status: "late_start" as const, lateStartMinutes: 20, notice: "Fog: buses start 20 minutes late." }])("matches the shared staff preview with family status wording: $status", (n) => {
    const family = noTripCopy({ endedRun: null, serviceNotice: n });
    const preview = renderToStaticMarkup(<ServiceNoticeContent notice={n} />);
    expect(preview).toContain(`<h2>${family.title}</h2>`);
    expect(preview).toContain(`<p>${family.detail}</p>`);
    expect(preview).toContain(family.age!);
  });

  it("shows a disconnected notice as historical while keeping its recorded date and zone", () => {
    const html = renderToStaticMarkup(<ServiceNoticeContent notice={notice} historical />);
    expect(html).toContain("Notice for 2027-03-14");
    expect(html).toContain("2027-03-14 (America/New_York)");
    expect(html).not.toContain("No bus service today");
  });

  it("keeps older responses without the optional zone readable, without guessing a browser zone", () => {
    const { timezone: _zone, ...old } = notice;
    const snapshot = runSnapshot({ schemaVersion: 1, status: "no_active_run", serverNowMs: 1805000000000, assignmentId: "a", routeVersionId: "r", run: null, serviceNotice: old });
    expect(snapshot.kind).toBe("no_active_run");
    if (snapshot.kind !== "no_active_run") throw new Error("Expected an older no-trip response");
    expect(noTripCopy(snapshot.notices).age).toBe("2027-03-14 (service time zone unavailable)");
  });

  it("shows a moment on the school's clock in the school's zone, whatever zone this computer is in", () => {
    // 06:30 UTC on Dec 1 is still the evening of Nov 30 at a Los Angeles school, whatever this machine's zone.
    const at = schoolClock("America/Los_Angeles", Date.UTC(2026, 11, 1, 6, 30));
    expect(at).toMatch(/Nov 30, 2026/);
    expect(at).toMatch(/10:30/);
    expect(schoolClock("Not/AZone", 0)).toBeNull();
  });

  it("resolves a typed city or zone to a named zone and refuses abbreviations and offsets", () => {
    const zones = ["America/New_York", "America/Chicago", "America/Indiana/Indianapolis"];
    expect(resolveZone("New York", zones)).toBe("America/New_York");
    expect(resolveZone("  new york ", zones)).toBe("America/New_York");
    expect(resolveZone("america/chicago", zones)).toBe("America/Chicago");
    expect(resolveZone("Indianapolis", zones)).toBe("America/Indiana/Indianapolis");
    expect(resolveZone("Los Angeles")).toBe("America/Los_Angeles");
    // A valid named zone the list spells differently is kept as typed.
    expect(resolveZone("US/Eastern", zones)).toBe("US/Eastern");
    for (const refused of ["EST", "UTC", "GMT", "Etc/GMT+5", "+05:00", "-0500", "Atlantis", "", "York"]) {
      expect(resolveZone(refused, zones)).toBeNull();
    }
  });

  it("waits for the server clock before showing the school's time, and offers the zone list by city", () => {
    const html = renderToStaticMarkup(<CalendarContent data={{ schemaVersion: 1, status: "ready", serverNowMs: Date.UTC(2026, 11, 1, 6, 30),
      days: [], serviceTimezone: "America/Los_Angeles" }} source={staffFixtureSource("staff-empty")} />);
    // A query's own time may be cached: it is never shown as the school's current time.
    expect(html).toContain("Checking the current time in America/Los_Angeles with the server");
    expect(html).not.toContain("it is now");
    expect(html).toContain('<datalist id="school-time-zones">');
    expect(html).toContain('<option value="America/New_York">New York</option>');
    expect(html).not.toContain("IANA");
    // Until then, the earliest date offered follows the (lagging) query time in the school's zone.
    expect(html).toContain('min="2026-11-30"');
  });

  it("offers no edit or removal for a day that has passed at the school, only for today and later", () => {
    const html = renderToStaticMarkup(<CalendarContent data={{ schemaVersion: 1, status: "ready", serverNowMs: Date.UTC(2026, 11, 1, 6, 30),
      days: [day("2026-11-29", "Past closure"), day("2026-11-30", "Today at the school"), day("2026-12-04", "Future closure")],
      serviceTimezone: "America/Los_Angeles" }} source={staffFixtureSource("staff-empty")} />);
    expect(html.match(/Edit exception/g)).toHaveLength(2);
    expect(html.match(/Past day: kept as announced/g)).toHaveLength(1);
    const past = html.slice(html.indexOf("Past closure"), html.indexOf("Today at the school"));
    expect(past).toContain("Past day: kept as announced");
    expect(past).not.toContain("Remove");
  });

  it("disables exception entry for unconfigured and older settings responses", () => {
    for (const settings of [{}, { serviceTimezone: null }]) {
      const html = renderToStaticMarkup(<CalendarContent data={{ schemaVersion: 1, status: "ready", serverNowMs: 0, days: [], ...settings }} source={staffFixtureSource("staff-empty")} />);
      expect(html).toContain('<fieldset disabled=""');
      expect(html).toContain("Not configured");
      expect(html).not.toContain("Family preview on the affected service day");
    }
  });
});
