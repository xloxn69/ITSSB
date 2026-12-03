/**
 * Mounted Home stages (second audit A2-DRV-05), run by the predeparture smoke. At each stage of the
 * driver's day, Home shows the current trip and leads with the next task this bus permits now, never
 * a disabled primary action; while moving, the screen stays read-only and promotes only a failure the
 * driver must act on. Fictional bus, driver, route and responses only.
 */
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright-core";
import { snapshot } from "../src/testing";

const RUN = "fictional_run_home";
const DRIVER = { driverId: "fictional_driver", displayName: "Dana Example" };
const ROUTE = "Example Route 17 Morning";
const STOP = "Example Oak Corner";
const OFFICE = "The office withdrew this shift. Ask the office to end this trip.";
const REJECTED_TRIP = "Example previous trip";

interface State {
  unlocked: boolean; drivers: (typeof DRIVER)[]; run: boolean; moving: boolean;
  afterShift: Record<string, unknown> | null; lastEnded: Record<string, unknown> | null; fault: string | null;
  /** The school server's route progress is 30 s old and marked stale. */
  stale: boolean;
  schoolDetailsUnavailable: boolean;
}

function status(state: State): unknown {
  const now = Date.now();
  return snapshot({
    generatedAtMs: now,
    gps: { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 100, lastValidFixAgeMs: 100, lastValidFixCapturedAtMs: now - 100 },
    network: state.schoolDetailsUnavailable
      ? { status: "unknown", detail: null, lastCheckedAtMs: null, lastOnlineAtMs: null }
      : { status: "online", detail: null, lastCheckedAtMs: now - 1_000, lastOnlineAtMs: now - 1_000 },
    backend: state.schoolDetailsUnavailable
      ? { status: "unknown", detail: null, lastOkAtMs: null }
      : { status: "ok", detail: null, lastOkAtMs: now - 1_000 },
    run: state.run ? { runId: RUN, state: "active" } : null,
    motion: state.moving ? { state: "moving", parked: false } : { state: "stopped", parked: true },
    session: state.unlocked ? { unlocked: true, driverId: DRIVER.driverId, driverName: DRIVER.displayName } : { unlocked: false },
    // As the device reports them (driver_api.py): the screen adds the run, unlock and parked checks.
    capabilities: {
      startRoute: { available: true }, recordRoute: { available: true },
      showQr: state.schoolDetailsUnavailable
        ? { available: false, reason: "QR codes come from the school server, and this device has none set up." } : { available: true },
      showStudents: state.schoolDetailsUnavailable
        ? { available: false, reason: "The roster comes from the school server, and this device has none set up." } : { available: true },
      prepareRoute: { available: !state.run }, manageShift: { available: !state.run && !state.moving },
      ...(state.afterShift ? { endAfterShift: state.afterShift as { available: boolean; runId: string } } : {}),
    },
    lastEndedRun: state.lastEnded as never,
    recorder: { fault: state.fault },
  });
}

function routeMap(state: State): unknown {
  const now = Date.now();
  if (!state.run) return { runId: null, generatedAtMs: now, serverNowMs: null, routeMap: null, stops: [], routeAgeMs: null, routeStale: false, position: null };
  return {
    runId: RUN, generatedAtMs: now, serverNowMs: now, routeAgeMs: 0, routeStale: state.stale,
    routeMap: state.schoolDetailsUnavailable ? null : {
      busLabel: "Example Bus 12", routeLabel: ROUTE, nextStopId: "stop_2", progressCapturedAtMs: state.stale ? now - 30_000 : now,
      path: [{ latitude: 34.1, longitude: -83.98 }, { latitude: 34.105, longitude: -83.975 }],
      eta: { arrivalAtMs: now + 180_000, generatedAtMs: now, validUntilMs: now + 60_000, lowerArrivalAtMs: null, upperArrivalAtMs: null,
        algorithmVersion: "fictional", sourceEventId: "fictional_event" },
    },
    stops: state.schoolDetailsUnavailable ? [] : [
      { stopId: "stop_1", label: "Example Elm Street", sequence: 0, latitude: 34.1, longitude: -83.98 },
      { stopId: "stop_2", label: STOP, sequence: 1, latitude: 34.105, longitude: -83.975 },
    ],
    position: { latitude: 34.102, longitude: -83.978, capturedAtMs: now - 400, ageMs: 400, current: true },
  };
}

/** What Home leads with: the first item of its action column, as the driver reads it. */
async function leadNow(page: Page): Promise<string> {
  return page.evaluate(() => {
    const first = document.querySelector<HTMLElement>("[data-screen=D05] .actions > *");
    if (!first) return `no Home actions (screen ${document.querySelector<HTMLElement>("main.page")?.dataset["screen"] ?? "none"})`;
    if (first.classList.contains("home-info")) return `the note "${first.querySelector("h2")?.textContent ?? ""}"`;
    return `${first.getAttribute("aria-label") ?? first.textContent ?? ""}${(first as HTMLButtonElement).disabled ? " (disabled)" : ""}`;
  });
}

/** Home leads with this task, enabled and named exactly. */
async function expectLead(page: Page, name: string, timeout?: number): Promise<void> {
  try {
    await page.waitForFunction((n) => {
      const first = document.querySelector("[data-screen=D05] .actions > *");
      return first instanceof HTMLButtonElement && !first.disabled && first.getAttribute("aria-label") === n;
    }, name, { timeout });
  } catch { throw Error(`Home must lead with ${name}; it leads with ${await leadNow(page)}`); }
  assert.ok(await page.locator("[data-screen=D05] .action-primary").count() <= 1, "at most one lead task");
}

/** No task is permitted now: Home says what is true instead of showing a disabled action. */
async function expectInfo(page: Page, title: string): Promise<void> {
  try {
    await page.waitForFunction((t) => {
      const first = document.querySelector("[data-screen=D05] .actions > *");
      return !!first?.classList.contains("home-info") && first.querySelector("h2")?.textContent === t;
    }, title);
  } catch { throw Error(`Home must say "${title}"; it leads with ${await leadNow(page)}`); }
  assert.equal(await page.locator("[data-screen=D05] .action-primary").count(), 0, "no lead task beside the explanation");
}

/** A smaller action that cannot be used now says this reason. */
async function expectUnavailable(page: Page, name: string, reason: string): Promise<void> {
  try { await page.getByRole("button", { name: `${name}, unavailable: ${reason}`, exact: true }).waitFor(); }
  catch {
    const said = await page.evaluate((n) => [...document.querySelectorAll("main button")].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "")
      .find((label) => label.startsWith(n)) ?? "nothing", name);
    throw Error(`${name} must say "${reason}"; it says "${said}"`);
  }
}

/** Fits 1280x720, no disabled primary anywhere, and the trip card exactly when a trip is active. */
async function common(page: Page, step: string, trip: boolean): Promise<void> {
  const problems = await page.evaluate((withTrip) => {
    const found: string[] = [];
    const main = document.querySelector<HTMLElement>("main.page");
    if (!main) return ["no screen"];
    if (main.scrollHeight > main.clientHeight + 1) found.push(`page ${main.scrollHeight}px in ${main.clientHeight}px`);
    if (document.documentElement.scrollWidth > innerWidth + 1) found.push("screen wider than the kiosk");
    const clock = document.querySelector(".bar .clock")?.getBoundingClientRect();
    if (!clock || clock.right > innerWidth) found.push("clock clipped");
    for (const el of document.querySelectorAll<HTMLElement>("button")) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const name = el.getAttribute("aria-label") ?? el.textContent;
      if (r.bottom > innerHeight + 1 || r.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) found.push(`clipped: ${name}`);
      if (main.contains(el) && r.height < 79) found.push(`below the driver touch size: ${name}`);
    }
    const lead = document.querySelector("[data-screen=D05] .actions > *");
    if (document.querySelector(".action-primary:disabled") || (lead instanceof HTMLButtonElement && lead.disabled)) found.push("a disabled lead action");
    if (withTrip !== (document.querySelector(".trip-context") !== null)) found.push(withTrip ? "the current trip is not shown" : "a trip card with no trip");
    return found;
  }, trip);
  assert.deepEqual(problems, [], `${step}: ${problems.join("; ")}`);
}

export async function checkHomeStages(browser: Browser, url: string, out?: string): Promise<string[]> {
  const captures: string[] = [];
  const failures: string[] = [];
  let checks = 0;
  for (const theme of ["light", "dark"] as const) for (const wide of [false, true]) {
    const step = `${theme}-${wide ? "wide" : "normal"}`;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: theme });
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const state: State = { unlocked: false, drivers: [], run: false, moving: false, afterShift: null, lastEnded: null, fault: null, stale: false, schoolDetailsUnavailable: false };
    await page.route("https://tile.openstreetmap.org/**", (route) => route.abort());
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {};
      if (path === "/api/session") body = { csrfToken: "fictional", driver: state.unlocked ? DRIVER : null, drivers: state.drivers,
        routes: [{ routeVersionId: "route_morning", label: ROUTE }], lockoutRemainingS: 0 };
      if (path === "/api/status") body = status(state);
      if (path === "/api/map") body = routeMap(state);
      if (path === "/api/stop") {
        const now = Date.now();
        body = { runId: RUN, routeVersionId: "route_morning", students: [], actions: [],
          stops: [{ stopId: "stop_2", label: STOP, sequence: 1 }], position: "unknown", nearStop: null,
          nearestStop: null, nearRadiusM: 75, serverNowMs: now, fetchedAtMs: now, ageMs: 0, stale: false };
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    // Each stage is its own finding, so one regression does not hide the others.
    async function stage(name: string, trip: boolean, check: () => Promise<void>): Promise<void> {
      try {
        await check();
        await common(page, `${step} ${name}`, trip);
        if (out) { const file = `home-${name}-${step}.png`; await page.screenshot({ path: `${out}/${file}` }); captures.push(file); }
        checks++;
      } catch (error) { failures.push(`${step} ${name}: ${(error as Error).message.split("\n")[0]}`); }
    }
    try {
      await page.goto(url);
      if (wide) await page.addStyleTag({ content: ':root { --font-family: "DejaVu Sans", Verdana, sans-serif; }' });
      await stage("no-shift", false, async () => {
        await expectLead(page, "Set up shift");
        assert.equal(await page.getByRole("button", { name: "Unlock driver", exact: true }).count(), 0, "no unlock without a driver shift");
      });
      await stage("locked", false, async () => {
        // A shift installed in the background: Home reads the session again and offers the unlock.
        state.drivers = [DRIVER];
        await expectLead(page, "Unlock driver", 10_000);
        await expectUnavailable(page, "Start Route", "Unlock with your driver PIN first.");
      });
      await stage("ready", false, async () => {
        state.unlocked = true;
        await expectLead(page, "Start Route");
        assert.equal(await page.getByRole("button", { name: /^Start Route/ }).count(), 1, "Start Route appears once");
      });
      await stage("last-trip-pending", false, async () => {
        // The school has not answered the last trip's end yet: nothing to resolve. The driver reads
        // that summary (as after ending a trip), and only then does the school refuse the end.
        state.lastEnded = { runId: "fictional_run_before", endedBy: "driver", endedAtMs: Date.now() - 20 * 60_000, endSync: "pending", endError: null,
          endAttempts: 1, positionsRecorded: 410, positionsWaiting: 0, positionsAccepted: 410, positionsRejected: 0 };
        await expectLead(page, "Start Route");
        await page.getByRole("button", { name: "Last trip", exact: true }).click();
        await page.locator("[data-screen=D24]").waitFor();
        await page.locator("main button.back").click();
        await expectLead(page, "Start Route");
      });
      await stage("last-trip-issue", false, async () => {
        // Refused after the pending summary was read: the refusal still leads.
        state.lastEnded = { runId: "fictional_run_before", endedBy: "driver", endedAtMs: Date.now() - 20 * 60_000, endSync: "rejected", endError: "RUN_NOT_AUTHORIZED",
          endAttempts: 2, positionsRecorded: 410, positionsWaiting: 0, positionsAccepted: 410, positionsRejected: 0,
          tripIdentity: { routeVersionId: "example_previous", routeLabel: REJECTED_TRIP,
            direction: "from_school", busLabel: "Example Bus 7", serviceDate: "2026-11-25",
            serviceTimezone: "America/New_York", startedAtMs: 1795629600000 } };
        await expectLead(page, "Resolve last-trip issue");
        await page.getByRole("button", { name: "Start Route", exact: true }).waitFor();
      });
      await stage("last-trip-summary", false, async () => {
        await page.getByRole("button", { name: "Resolve last-trip issue", exact: true }).click();
        await page.locator("[data-screen=D24]").waitFor();
        const summary = page.locator("[data-screen=D24]");
        await summary.getByRole("heading", { name: /^Example previous trip · From school · Example Bus 7/ }).waitFor();
        await summary.getByText(/Rejected by the school server \(RUN_NOT_AUTHORIZED\)/).waitFor();
      });
      await stage("last-trip-reviewed", false, async () => {
        // Read once, the refused trip stays one tap away in the heading; the next trip leads again.
        if (await page.locator("[data-screen=D24]").count()) await page.locator("main button.back").click();
        await expectLead(page, "Start Route");
        await page.getByRole("button", { name: "Last trip", exact: true }).waitFor();
      });
      await stage("parked-trip", true, async () => {
        state.lastEnded = null; state.run = true;
        if (await page.locator("[data-screen=D24]").count()) await page.locator("main button.back").click();
        await expectLead(page, "At this stop");
        const card = page.locator("[data-screen=D05] .trip-context");
        await card.getByText(`Next stop: ${STOP}`, { exact: true }).waitFor();
        assert.equal(await card.locator(".eyebrow").innerText(), ROUTE);
        assert.match(await card.locator(".muted").innerText(), /^Progress just now · ~3 min/);
        const tops = await page.evaluate(() => [".action-primary", ".trip-context", ".secondary"]
          .map((c) => document.querySelector(`[data-screen=D05] ${c}`)?.getBoundingClientRect().top ?? Number.NaN));
        assert.ok(tops[0]! < tops[1]! && tops[1]! < tops[2]!, `lead, then the trip, then the smaller actions: ${tops.join(", ")}`);
        for (const name of ["Show QR Code", "Show Students", "End run"]) assert.ok(await page.getByRole("button", { name, exact: true }).isEnabled(), `${name} is offered`);
        assert.equal(await page.getByRole("button", { name: /^Start Route/ }).count(), 0, "no Start Route during a trip");
      });
      await stage("parked-trip-school-details-unavailable", true, async () => {
        state.schoolDetailsUnavailable = true;
        const card = page.locator("[data-screen=D05] .trip-context");
        await card.getByText("Approved route unavailable", { exact: true }).waitFor();
        assert.ok(await page.getByRole("button", { name: /^Show QR Code, unavailable:/ }).isDisabled());
        assert.ok(await page.getByRole("button", { name: /^Show Students, unavailable:/ }).isDisabled());
        assert.ok(await page.getByRole("button", { name: "End run", exact: true }).isEnabled());
        const lead = await page.getByRole("button", { name: "At this stop", exact: true }).boundingBox();
        assert.ok(lead && lead.height >= 128, "the lead action keeps its driver touch size");
      });
      await stage("parked-trip-stale", true, async () => {
        state.schoolDetailsUnavailable = false;
        // Old route progress keeps its age and never reads as the current next stop.
        state.stale = true;
        const card = page.locator("[data-screen=D05] .trip-context");
        await card.getByText(`Last known next stop: ${STOP}`, { exact: true }).waitFor();
        assert.match(await card.locator(".muted").innerText(), /^Last updated \d+ s ago · ETA unavailable$/);
      });
      await stage("parked-stop-unknown", false, async () => {
        const action = page.getByRole("button", { name: "At this stop", exact: true });
        assert.match(await action.innerText(), /Check for a nearby stop/,
          "Parking permits a stop check without establishing that the bus is at one");
        await action.click();
        const stop = page.locator("[data-screen=D14]");
        await stop.getByRole("heading", { name: "Parked · position unknown" }).waitFor();
        assert.equal(await stop.getByRole("heading", { name: /^Expected at |^Stopped near / }).count(), 0);
      });
      const stopBack = page.locator("[data-screen=D14]").getByRole("button", { name: "Dashboard", exact: true });
      if (await stopBack.count()) await stopBack.click();
      await stage("moving-trip", true, async () => {
        state.stale = false; state.moving = true;
        await page.locator("[data-screen=D13]").waitFor();
        await page.waitForFunction(() => document.querySelector("[data-screen=D13] .tile .v, [data-screen=D13] .trip-context") !== null);
        const shown = await page.evaluate(() => {
          const main = document.querySelector("[data-screen=D13]")!;
          return { buttons: [...main.querySelectorAll("button")].map((b) => b.textContent), tiles: [...main.querySelectorAll(".tile .v")].map((t) => t.textContent) };
        });
        assert.deepEqual(shown, { buttons: [], tiles: [] }, "read-only, with normal health only in the status bar");
        await page.locator("[data-screen=D13] .trip-context").getByText(`Next stop: ${STOP}`, { exact: true }).waitFor();
        for (const value of ["Fix", "Online", "Connected"]) await page.locator(".bar").getByText(value, { exact: true }).first().waitFor();
      });
      await stage("moving-stale", true, async () => {
        state.stale = true;
        const card = page.locator("[data-screen=D13] .trip-context");
        await card.getByText(`Last known next stop: ${STOP}`, { exact: true }).waitFor();
        assert.match(await card.locator(".muted").innerText(), /^Last updated \d+ s ago · ETA unavailable$/);
      });
      await stage("moving-failure", true, async () => {
        state.stale = false; state.fault = "disk full";
        await page.locator("[data-screen=D13] .glance.promoted .tile").getByText("Not saving", { exact: true }).waitFor();
        assert.equal(await page.locator("[data-screen=D13] button").count(), 0, "still read-only");
      });
      await stage("shift-ended", true, async () => {
        state.fault = null; state.moving = false; state.unlocked = false;
        state.afterShift = { available: true, runId: RUN, driverName: DRIVER.displayName, shiftEndedAtMs: Date.now() - 12 * 60_000 };
        // No unlock can help this trip: its student actions say the office must act.
        for (const name of ["Show QR Code", "Show Students"]) await expectUnavailable(page, name, "Shift ended. Ask the office.");
        await expectLead(page, "Shift ended · End trip");
        await page.locator("nav").getByText("Shift ended: ask the office", { exact: true }).waitFor();
        await page.locator("[data-screen=D05] .trip-context").getByText(/^The shift for Dana Example ended at /).waitFor();
        assert.doesNotMatch(await page.locator("body").innerText(), /\bunlock/i, "no unlock can help a trip whose shift ended");
      });
      await stage("shift-withdrawn", true, async () => {
        state.afterShift = { available: false, runId: RUN, driverName: DRIVER.displayName, shiftEndedAtMs: null, reason: OFFICE };
        await expectInfo(page, "The office must end this trip");
        await page.locator("[data-screen=D05] .home-info").getByText(OFFICE, { exact: true }).waitFor();
        assert.doesNotMatch(await page.locator("body").innerText(), /\bunlock/i, "the office must act; no unlock can help");
      });
      assert.deepEqual(errors, [], `${step}: page errors`);
    } catch (error) { failures.push(`${step}: ${(error as Error).message.split("\n")[0]}`); }
    finally { await page.close(); }
  }
  if (failures.length) throw Error(`Home stage checks failed:\n${failures.join("\n")}`);
  console.log(`${checks} mounted Home stages passed`);
  return captures;
}
