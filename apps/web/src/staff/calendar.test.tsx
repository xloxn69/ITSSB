import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { staffFixtureSource } from "../dev/staffFixtures";
import { ServiceNoticeContent } from "../family/ServiceNoticeContent";
import { runSnapshot } from "../tracking/mapping";
import { noTripCopy } from "../tracking/presentation";
import { CalendarContent, CalendarPage } from "./CalendarPage";

const notice = { serviceDate: "2027-03-14", timezone: "America/New_York", status: "no_service" as const, lateStartMinutes: null, notice: "Teacher workday: no buses.", validUntilMs: 1805083200000 };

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

  it("disables exception entry for unconfigured and older settings responses", () => {
    for (const settings of [{}, { serviceTimezone: null }]) {
      const html = renderToStaticMarkup(<CalendarContent data={{ schemaVersion: 1, status: "ready", serverNowMs: 0, days: [], ...settings }} source={staffFixtureSource("staff-empty")} />);
      expect(html).toContain('<fieldset disabled=""');
      expect(html).toContain("Not configured");
      expect(html).not.toContain("Family preview on the affected service day");
    }
  });
});
