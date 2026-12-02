import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// A mounted trip page with 60 fictional riders; the test pushes live updates. No backend is contacted.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { RunAttendancePage } from '/src/staff/EnrollmentPages.tsx';
import { installStyles } from '/src/styles.ts';
installStyles();
const FIRST = ['Avery','Blake','Cameron','Dakota','Emerson','Finley','Harper','Indigo','Jules','Kendall','Logan','Morgan','Parker','Quinn','Rowan'];
const LAST = ['Example','Fictional','Placeholder','Sample'];
const STOPS = ['Oak & Pine','Maple Court','Cedar Park','Willow Lane'];
const T0 = Date.UTC(2026, 10, 30, 12);
const record = (checkInId, status, source, at) => ({ checkInId, status, source, recordedAtMs: at, receivedAtMs: at });
const names = LAST.flatMap(last => FIRST.map(first => first + ' ' + last)).sort((a, b) => a.localeCompare(b));
const rider = (name, i, stopLabel) => {
  const n = String(i + 1).padStart(2, '0');
  const current = i % 3 === 2 ? record('check-in-' + n, 'boarded', 'student_qr_claim', T0 + i * 1000) : null;
  return { assignmentId: 'assignment-' + n, studentDisplayName: name, stopLabel: stopLabel ?? STOPS[i % 4], seatLabel: null, driverNote: null,
    current, history: current ? [{ ...current, recordedByName: name, reason: null }] : [] };
};
const trip = { schemaVersion: 1, status: 'ready', serverNowMs: T0 + 600000, runId: 'fictional-run', routeLabel: 'Fictional Route 22', runState: 'active',
  startedAtMs: T0 - 600000, expectedRosterAvailable: true, students: names.map((name, i) => rider(name, i)) };
const listeners = new Set();
const failers = new Set();
const receivers = new Set();
// A trip without a captured roster: it lists only students with records.
const legacy = [];
const calls = [];
let stamp = T0 + 600000;
// While writes are held, a command stays unanswered until released, so its buttons stay busy.
let heldWrites = null;
async function update(change) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(async () => { change(); for (const emit of listeners) emit(); }); }
  finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
}
const find = (name) => trip.students.find(s => s.studentDisplayName === name);
function recordFor(s, status, source, byName, reason = null) {
  const row = record('live-' + (stamp++), status, source, stamp);
  s.current = row;
  s.history.push({ ...row, recordedByName: byName, reason });
  return row;
}
const source = {
  watch(name, args, onValue, onError) {
    // Another trip is a different run with other riders, so its rows are other controls.
    const emit = () => onValue(structuredClone(args.runId === trip.runId ? trip
      : args.runId === 'legacy-run' ? { ...trip, runId: 'legacy-run', routeLabel: 'Fictional Route 4', expectedRosterAvailable: false, students: legacy }
      : { ...trip, runId: args.runId, routeLabel: 'Fictional Route 9', students: trip.students.slice(30) }));
    listeners.add(emit); failers.add(onError); receivers.add(onValue); emit();
    return () => { listeners.delete(emit); failers.delete(onError); receivers.delete(onValue); };
  },
  async mutate(name, args) {
    calls.push({ name, args });
    if (heldWrites) await heldWrites.promise;
    const s = trip.students.find(x => x.assignmentId === args.assignmentId);
    // As on the server: the live update lands before the command's answer.
    let row = null;
    await update(() => { row = name === 'checkIns:staffCorrect'
      ? recordFor(s, args.status, 'staff_correction', 'Riley Staff', args.reason)
      : recordFor(s, args.status, 'staff_recorded', 'Riley Staff'); });
    return name === 'checkIns:staffCorrect'
      ? { schemaVersion: 1, status: 'accepted', serverNowMs: stamp, requestId: args.requestId, checkIn: row }
      : { schemaVersion: 1, status: 'accepted', serverNowMs: stamp, checkIn: row };
  },
  act: async () => { throw Error('Unexpected action'); },
};
window.rosterTest = {
  calls,
  /** The driver records a rider on the bus. */
  driverRecords(name, status) { return update(() => { recordFor(find(name), status, 'staff_recorded', 'Dana Driver'); }); },
  /** A rider recorded after the trip started joins the loaded roster in name order. */
  insert(name) { return update(() => { trip.students.push(rider(name, 99, 'Oak & Pine')); trip.students.sort((a, b) => a.studentDisplayName.localeCompare(b.studentDisplayName)); }); },
  note(name, text) { return update(() => { find(name).driverNote = text; }); },
  /** The driver records a rider, delivered the way a live update arrives: rendered later, outside any test step. */
  driverRecordsLater(name, status) { recordFor(find(name), status, 'staff_recorded', 'Dana Driver'); for (const emit of listeners) emit(); },
  /** Moves the whole page down without a data change, as a late layout shift would. */
  shiftLayout(px) { const spacer = document.createElement('div'); spacer.style.height = px + 'px'; document.getElementById('root').before(spacer); },
  /** The live read fails, as when the connection drops. */
  async fail() {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    try { await act(async () => { for (const onError of failers) onError(Error('Fictional outage')); }); }
    finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
  },
  /** Staff access ends, as when an administrator deactivates this account. */
  async deny() {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    try { await act(async () => { for (const onValue of receivers) onValue({ schemaVersion: 1, status: 'access_unavailable', reason: 'not_permitted' }); }); }
    finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
  },
  /** The read recovers with a record the driver made meanwhile. */
  recoverWith(name, status) { return update(() => { recordFor(find(name), status, 'staff_recorded', 'Dana Driver'); }); },
  holdWrites() { let release; heldWrites = { promise: new Promise(resolve => { release = resolve; }), release: () => release() }; },
  /** The first record on the trip without a captured roster. */
  legacyFirstRecord() { return update(() => { const s = { ...rider('Robin Latecomer', 98, 'Oak & Pine'), current: null, history: [] }; recordFor(s, 'boarded', 'staff_recorded', 'Dana Driver'); legacy.push(s); }); },
  /** Opens another trip's page, as following a link does. A control outside the page sits below it. */
  show(runId) { return update(() => root.render(<main className="shell"><RunAttendancePage source={source} runId={runId} /><button type="button" className="btn">Fictional other control</button></main>)); },
};
const root = createRoot(document.getElementById('root'));
await window.rosterTest.show('fictional-run');
`;

declare global {
  interface Window {
    rosterTest: {
      calls: { name: string; args: Record<string, unknown> }[];
      driverRecords(name: string, status: "boarded" | "not_boarded"): Promise<void>;
      insert(name: string): Promise<void>;
      note(name: string, text: string): Promise<void>;
      driverRecordsLater(name: string, status: "boarded" | "not_boarded"): void;
      shiftLayout(px: number): void;
      fail(): Promise<void>;
      deny(): Promise<void>;
      recoverWith(name: string, status: "boarded" | "not_boarded"): Promise<void>;
      show(runId: string): Promise<void>;
      legacyFirstRecord(): Promise<void>;
      holdWrites(): void;
    };
  }
}

const rows = (page: Page) => page.locator("article");
const row = (page: Page, name: string) => rows(page).filter({ has: page.getByRole("heading", { name, exact: true }) });
const visibleRows = (page: Page) => rows(page).evaluateAll(all => all.filter(el => el.getClientRects().length > 0).length);

async function tabTo(page: Page, control: ReturnType<Page["locator"]>) {
  await control.waitFor();
  for (let presses = 0; presses < 12; presses++) {
    if (await control.evaluate(el => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("The control was not reached with Tab.");
}

async function capture(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.STAFF_ROSTER_CAPTURES) {
    mkdirSync(process.env.STAFF_ROSTER_CAPTURES, { recursive: true });
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: join(process.env.STAFF_ROSTER_CAPTURES, `staff-roster-${name}.png`), fullPage: true });
  }
}
// After a full-page capture, Chromium can scroll on the next focus by pointer, so tests continue by keyboard.

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("busy trip roster", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-attendance-roster", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "attendance-roster-test", resolveId: id => id === "/roster-test.tsx" ? id : undefined,
        load: id => id === "/roster-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (req.url !== "/roster-test") return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/roster-test.tsx"></script>'));
        }); } }],
    });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function withPage(viewport: { width: number; height: number }, test: (page: Page) => Promise<void>, options: { clock?: boolean } = {}) {
    const page = await browser.newPage({ viewport, hasTouch: true });
    page.setDefaultTimeout(4000);
    try {
      if (options.clock) await page.clock.install();
      // The first load compiles the page; the shorter limit is for interactions.
      await page.goto(`${url}roster-test`, { timeout: 15_000 });
      await page.getByRole("heading", { name: "Fictional Route 22", exact: true }).waitFor({ timeout: 15_000 });
      await test(page);
    } finally { await page.close(); }
  }

  for (const input of ["keyboard", "touch"] as const) {
    it(`finds and corrects one of 60 riders by ${input} without scrolling the whole manifest`, () => withPage({ width: 390, height: 844 }, async (page) => {
      expect(await visibleRows(page)).toBe(60);
      expect(await page.evaluate(() => document.documentElement.scrollHeight > 10 * innerHeight)).toBe(true);
      const search = page.getByLabel("Find a rider by name", { exact: true });
      if (input === "keyboard") await search.focus(); else await search.tap();
      await page.keyboard.type("quinn fic");
      await row(page, "Quinn Fictional").waitFor();
      expect(await visibleRows(page)).toBe(1);
      expect(await page.getByText("Showing 1 of 60 riders.", { exact: true }).count()).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollHeight < 1.5 * innerHeight)).toBe(true);
      const target = row(page, "Quinn Fictional");
      if (input === "keyboard") {
        // Tab from the search field to the rider's correction and complete it with the keyboard alone.
        await tabTo(page, target.getByRole("button", { name: "Correct attendance", exact: true }));
        await page.keyboard.press("Enter");
        await tabTo(page, target.getByLabel("Reason for correction"));
        await page.keyboard.type("Stayed home today.");
        await tabTo(page, target.getByRole("button", { name: "Preview correction", exact: true }));
        await page.keyboard.press("Enter");
        await tabTo(page, target.getByRole("button", { name: "Confirm correction", exact: true }));
        await page.keyboard.press("Enter");
      } else {
        await target.getByRole("button", { name: "Correct attendance", exact: true }).tap();
        await target.getByLabel("Reason for correction").tap();
        await page.keyboard.type("Stayed home today.");
        await target.getByRole("button", { name: "Preview correction", exact: true }).tap();
        await target.getByRole("button", { name: "Confirm correction", exact: true }).tap();
      }
      await target.getByText("Correction recorded. The original remains in history.", { exact: true }).waitFor();
      expect(await page.evaluate(() => window.rosterTest.calls)).toEqual([{ name: "checkIns:staffCorrect", args: expect.objectContaining({
        runId: "fictional-run", assignmentId: "assignment-54", correctsCheckInId: "check-in-54", status: "not_boarded", reason: "Stayed home today.",
      }) }]);
      await capture(page, `find-correct-${input}`);
    }), 20_000);
  }

  it("keeps an open correction and its draft through live updates and filter changes", () => withPage({ width: 1280, height: 900 }, async (page) => {
    const avery = row(page, "Avery Placeholder");
    await avery.getByRole("button", { name: "Correct attendance", exact: true }).click();
    await avery.getByLabel("Reason for correction").fill("Wrong student scanned.");
    await page.evaluate(() => window.rosterTest.note("Avery Placeholder", "Sits behind the driver."));
    await page.evaluate(() => window.rosterTest.driverRecords("Avery Example", "boarded"));
    await avery.getByText("Driver note: Sits behind the driver.", { exact: true }).waitFor();
    expect(await avery.getByLabel("Reason for correction").inputValue()).toBe("Wrong student scanned.");
    // Filters that exclude the rider keep the open correction in view and say why.
    await page.getByLabel("Find a rider by name", { exact: true }).fill("Quinn");
    await page.getByLabel("Attendance record", { exact: true }).selectOption("none");
    expect(await avery.isVisible()).toBe(true);
    await avery.getByText("Kept in view for its correction; it does not match the filters.", { exact: true }).waitFor();
    expect(await avery.getByLabel("Reason for correction").inputValue()).toBe("Wrong student scanned.");
    expect(await visibleRows(page)).toBe(4);
    await capture(page, "kept-correction");
    await avery.getByRole("button", { name: "Preview correction", exact: true }).press("Enter");
    await avery.getByRole("button", { name: "Confirm correction", exact: true }).press("Enter");
    await avery.getByText("Correction recorded. The original remains in history.", { exact: true }).waitFor();
    expect(await page.evaluate(() => window.rosterTest.calls.map(c => c.args.assignmentId))).toEqual(["assignment-03"]);
    // The accepted correction and its receipt stay in place until the filters change.
    expect(await avery.isVisible()).toBe(true);
    await page.getByRole("button", { name: "Clear filters", exact: true }).press("Enter");
    await page.getByLabel("Attendance record", { exact: true }).selectOption("none");
    expect(await avery.isVisible()).toBe(false);
  }), 20_000);

  it("filters by stop and record, counting the loaded roster, and keeps rows in place as records change", () => withPage({ width: 1280, height: 900 }, async (page) => {
    await page.getByText("Loaded roster: 60 riders · 20 recorded boarded · 0 recorded not boarded · 40 nothing recorded. Records are reports, not a headcount.", { exact: true }).waitFor();
    await page.getByLabel("Assigned stop", { exact: true }).selectOption("Maple Court");
    await page.getByLabel("Attendance record", { exact: true }).selectOption("none");
    expect(await visibleRows(page)).toBe(10);
    expect(await page.getByText("Showing 10 of 60 riders.", { exact: true }).count()).toBe(1);
    // Recording a rider, by staff or the driver, changes the row in place and never removes it under the pointer.
    const cameron = row(page, "Cameron Fictional");
    await cameron.getByRole("button", { name: "Record boarded", exact: true }).click();
    await cameron.getByText(/^Boarding recorded · Staff recorded/).first().waitFor();
    await page.evaluate(() => window.rosterTest.driverRecords("Dakota Fictional", "not_boarded"));
    await row(page, "Dakota Fictional").getByText(/^Recorded as not boarded · Staff recorded/).first().waitFor();
    expect(await visibleRows(page)).toBe(10);
    // The counts follow the loaded roster, not the filtered view.
    await page.getByText("Loaded roster: 60 riders · 21 recorded boarded · 1 recorded not boarded · 38 nothing recorded. Records are reports, not a headcount.", { exact: true }).waitFor();
    await page.getByText("Records changed since: 2 shown riders no longer match.", { exact: true }).waitFor();
    await page.getByText("Showing 10 of 60 riders when this list was shown.", { exact: true }).waitFor();
    await capture(page, "changed-after-filter");
    await page.getByRole("button", { name: "Show current matches", exact: true }).press("Enter");
    expect(await visibleRows(page)).toBe(8);
    // The used button is gone; keyboard focus lands on the result instead of the page.
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Showing 8 of 60 riders.");
    expect(await cameron.isVisible()).toBe(false);
    await page.getByLabel("Find a rider by name", { exact: true }).fill("Nobody Example");
    await page.getByText("No riders match these filters. Clear filters to see the whole roster.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Clear filters", exact: true }).press("Enter");
    expect(await visibleRows(page)).toBe(60);
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Showing all 60 riders.");
    expect(await page.evaluate(() => window.rosterTest.calls.map(c => [c.name, c.args.assignmentId]))).toEqual([["checkIns:staffRecord", "assignment-10"]]);
  }), 20_000);

  for (const input of ["mouse", "touch"] as const) for (const change of ["insert-before", "record-before"] as const) {
    it(`keeps the pressed control still through a live update (${input}, ${change})`, () => withPage({ width: 1280, height: 900 }, async (page) => {
      const target = row(page, "Avery Fictional").getByRole("button", { name: "Record boarded", exact: true });
      const before = await target.boundingBox();
      expect(before).not.toBeNull();
      // The changed row sits above the target, inside the viewport, at the top of the page.
      expect(await page.evaluate(() => scrollY)).toBe(0);
      expect(before!.y + before!.height).toBeLessThan(900);
      const x = before!.x + before!.width / 2, y = before!.y + before!.height / 2;
      const touch = await page.context().newCDPSession(page);
      if (input === "touch") await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      else { await page.mouse.move(x, y); await page.mouse.down(); }
      if (change === "insert-before") await page.evaluate(() => window.rosterTest.insert("Aaron Example"));
      else await page.evaluate(() => window.rosterTest.driverRecords("Avery Example", "boarded"));
      expect(await target.boundingBox()).toEqual(before);
      if (input === "touch") await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      else await page.mouse.up();
      await touch.detach();
      await page.waitForFunction(() => window.rosterTest.calls.length === 1);
      expect(await page.evaluate(() => window.rosterTest.calls)).toEqual([{ name: "checkIns:staffRecord", args: { runId: "fictional-run", assignmentId: "assignment-02", status: "boarded" } }]);
      // The held update shows once the press ends.
      if (change === "insert-before") await row(page, "Aaron Example").waitFor();
      else await row(page, "Avery Example").getByText(/^Boarding recorded · Staff recorded/).first().waitFor();
      await row(page, "Avery Fictional").getByText(/^Boarding recorded · Staff recorded/).first().waitFor();
    }), 20_000);
  }
  it("describes a filtered view as matched when shown, never claiming absence for newer records", () => withPage({ width: 1280, height: 900 }, async (page) => {
    await page.getByLabel("Attendance record", { exact: true }).selectOption("not_boarded");
    await page.getByText("No riders match these filters. Clear filters to see the whole roster.", { exact: true }).waitFor();
    await page.evaluate(() => window.rosterTest.driverRecords("Blake Example", "not_boarded"));
    await page.getByText("No riders matched when this list was shown. Clear filters to see the whole roster.", { exact: true }).waitFor();
    expect(await page.getByText("No riders match these filters.", { exact: false }).count()).toBe(0);
    await page.getByText("Records changed since: 1 more rider matches now.", { exact: true }).waitFor();
    await capture(page, "matched-when-shown");
    await page.getByRole("button", { name: "Show current matches", exact: true }).press("Enter");
    await row(page, "Blake Example").waitFor();
    expect(await visibleRows(page)).toBe(1);
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Showing 1 of 60 riders.");
  }), 20_000);

  it("holds the answer on screen, even one shown just before the press", () => withPage({ width: 1280, height: 900 }, async (page) => {
    const whilePressed = await page.evaluate(() => new Promise<string>(resolve => {
      const articles = document.getElementsByTagName("article");
      const statusOf = (name: string) => [...articles].find(a => a.querySelector("h2")?.textContent === name)!;
      const observer = new MutationObserver(() => {
        if (!statusOf("Avery Example").querySelector(".status")!.textContent!.startsWith("Boarding recorded")) return;
        observer.disconnect();
        // The new record is on screen and its effects have not run: a press now must hold this answer, not the one before.
        statusOf("Avery Fictional").querySelector("button")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, isPrimary: true, button: 0, pointerType: "mouse" }));
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(statusOf("Avery Example").querySelector(".status")!.textContent!)));
      });
      observer.observe(document.getElementById("root")!, { subtree: true, childList: true, characterData: true });
      window.rosterTest.driverRecordsLater("Avery Example", "boarded");
    }));
    await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true })));
    expect(whilePressed).toMatch(/^Boarding recorded · Staff recorded/);
  }), 20_000);

  for (const interruption of ["failure", "trip change"] as const) {
    it(`never brings back a snapshot from before a ${interruption} during a press`, () => withPage({ width: 1280, height: 900 }, async (page) => {
      const box = (await row(page, "Avery Fictional").getByRole("button", { name: "Record boarded", exact: true }).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      if (interruption === "failure") {
        await page.evaluate(() => window.rosterTest.fail());
        await page.getByRole("heading", { name: "Something went wrong", exact: true }).waitFor();
        await page.evaluate(() => window.rosterTest.recoverWith("Avery Example", "boarded"));
      } else {
        await page.evaluate(() => window.rosterTest.show("another-fictional-run"));
        await page.evaluate(() => window.rosterTest.recoverWith("Avery Example", "boarded"));
        await page.evaluate(() => window.rosterTest.show("fictional-run"));
      }
      // Still pressed: the newer answer shows, never the one held from before.
      expect(await row(page, "Avery Example").locator(".status").innerText()).toMatch(/^Boarding recorded · Staff recorded/);
      await page.mouse.up();
      expect(await row(page, "Avery Example").locator(".status").innerText()).toMatch(/^Boarding recorded · Staff recorded/);
      expect(await page.evaluate(() => window.rosterTest.calls)).toEqual([]);
    }), 20_000);
  }

  it("applies Show current matches to the latest roster when another rider matches during the press", () => withPage({ width: 1280, height: 900 }, async (page) => {
    await page.getByLabel("Attendance record", { exact: true }).selectOption("not_boarded");
    await page.evaluate(() => window.rosterTest.driverRecords("Blake Example", "not_boarded"));
    const box = (await page.getByRole("button", { name: "Show current matches", exact: true }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate(() => window.rosterTest.driverRecords("Cameron Example", "not_boarded"));
    await page.mouse.up();
    // One press shows every rider matching when it was released.
    await row(page, "Cameron Example").waitFor();
    expect(await visibleRows(page)).toBe(2);
    await page.getByText("Showing 2 of 60 riders.", { exact: true }).waitFor();
    expect(await page.getByText(/^Records changed since/).count()).toBe(0);
  }), 20_000);

  // Every way a press can outlive its hold or the control it started on. Each ends with a notice and no write.
  const DROPPED = "That tap did nothing because the screen changed under it. Check your choice and tap again.";
  for (const path of ["read failure", "lost access", "trip change", "hold time limit", "keyboard action", "layout shift", "pointer cancel"] as const) {
    it(`says so and writes nothing when ${path} interrupts a press`, () => withPage({ width: 1280, height: 1400 }, async (page) => {
      const box = (await row(page, "Avery Sample").getByRole("button", { name: "Record boarded", exact: true }).boundingBox())!;
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const touch = await page.context().newCDPSession(page);
      if (path === "pointer cancel") await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      else { await page.mouse.move(x, y); await page.mouse.down(); }
      if (path === "read failure" || path === "pointer cancel") {
        await page.evaluate(() => window.rosterTest.fail());
        await page.evaluate(() => window.rosterTest.recoverWith("Avery Example", "boarded"));
      } else if (path === "lost access") await page.evaluate(() => window.rosterTest.deny());
      else if (path === "trip change") await page.evaluate(() => window.rosterTest.show("another-fictional-run"));
      else if (path === "hold time limit") {
        await page.clock.runFor(6_000);
        await page.evaluate(() => window.rosterTest.insert("Aaron Example"));
      } else if (path === "keyboard action") {
        // A keyboard action opens a correction above the pressed row while the pointer is still down.
        await row(page, "Avery Placeholder").getByRole("button", { name: "Correct attendance", exact: true }).focus();
        await page.keyboard.press("Enter");
      } else await page.evaluate(() => window.rosterTest.shiftLayout(200));
      if (path === "pointer cancel") await touch.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      else await page.mouse.up();
      await touch.detach();
      await page.getByRole("alert").filter({ hasText: DROPPED }).first().waitFor();
      expect(await page.evaluate(() => window.rosterTest.calls)).toEqual([]);
      await capture(page, `tap-dropped-${path.replaceAll(" ", "-")}`);
    }, { clock: path === "hold time limit" }), 20_000);
  }

  it("describes a held filtered view as shown, with the waiting matches, while Clear filters is pressed", () => withPage({ width: 1280, height: 900 }, async (page) => {
    await page.getByLabel("Attendance record", { exact: true }).selectOption("not_boarded");
    await page.getByText("No riders match these filters. Clear filters to see the whole roster.", { exact: true }).waitFor();
    const box = (await page.getByRole("button", { name: "Clear filters", exact: true }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate(() => window.rosterTest.driverRecords("Blake Example", "not_boarded"));
    // Still pressed: the held view never claims absence, and says what is waiting.
    expect(await page.getByText(/^No riders match these filters/).count()).toBe(0);
    await page.getByText("No riders matched when this list was shown. 1 more rider matches now. Clear filters to see the whole roster.", { exact: true }).waitFor();
    await page.getByText("Showing 0 of 60 riders when this list was shown; 1 more rider matches now.", { exact: true }).waitFor();
    await page.mouse.up();
    await row(page, "Blake Example").waitFor();
    expect(await visibleRows(page)).toBe(60);
  }), 20_000);

  it("labels held counts as shown, with the waiting changes, during a row press, without moving the press", () => withPage({ width: 1280, height: 900 }, async (page) => {
    const target = row(page, "Avery Fictional").getByRole("button", { name: "Record boarded", exact: true });
    const before = (await target.boundingBox())!;
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.evaluate(() => window.rosterTest.driverRecords("Avery Example", "boarded"));
    await page.getByText("When shown: 60 riders · 20 recorded boarded · 0 recorded not boarded · 40 nothing recorded. Records are reports, not a headcount.", { exact: true }).waitFor();
    await page.getByText("Showing all 60 riders when this list was shown; 1 shown rider has a newer record.", { exact: true }).waitFor();
    expect(await target.boundingBox()).toEqual(before);
    await page.mouse.up();
    await page.waitForFunction(() => window.rosterTest.calls.length === 1);
    await page.getByText("Loaded roster: 60 riders · 22 recorded boarded · 0 recorded not boarded · 38 nothing recorded. Records are reports, not a headcount.", { exact: true }).waitFor();
  }), 20_000);

  it("describes an empty held trip as shown, and says its first record is waiting", () => withPage({ width: 1280, height: 900 }, async (page) => {
    await page.evaluate(() => window.rosterTest.show("legacy-run"));
    await page.getByText("No attendance records for this trip.", { exact: true }).waitFor();
    const box = (await page.getByRole("button", { name: "Fictional other control", exact: true }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate(() => window.rosterTest.legacyFirstRecord());
    // Still pressed: the held page never claims there are no records.
    expect(await page.getByText("No attendance records for this trip.", { exact: true }).count()).toBe(0);
    await page.getByText("No attendance records when this list was shown. 1 record is waiting.", { exact: true }).waitFor();
    await page.mouse.up();
    await row(page, "Robin Latecomer").waitFor();
  }), 20_000);

  it("words a held row's empty record and history count as shown when a newer record waits", () => withPage({ width: 1280, height: 900 }, async (page) => {
    const target = row(page, "Avery Fictional").getByRole("button", { name: "Record boarded", exact: true });
    const before = (await target.boundingBox())!;
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.evaluate(() => window.rosterTest.driverRecords("Avery Example", "boarded"));
    await page.evaluate(() => window.rosterTest.driverRecords("Avery Placeholder", "not_boarded"));
    expect(await row(page, "Avery Example").locator(".status").innerText()).toBe("Nothing recorded, when this list was shown; a newer record is waiting");
    expect(await row(page, "Avery Placeholder").locator(".status").innerText()).toMatch(/^Checked in · Student QR claim · .+, when this list was shown; a newer record is waiting$/);
    expect(await row(page, "Avery Placeholder").locator("summary").innerText()).toBe("History (1) when this list was shown");
    expect(await target.boundingBox()).toEqual(before);
    await page.mouse.up();
    await page.waitForFunction(() => window.rosterTest.calls.length === 1);
    await row(page, "Avery Placeholder").getByText("History (2)", { exact: true }).waitFor();
  }), 20_000);

  it("says so and writes nothing when the pressed control is disabled before release", () => withPage({ width: 1280, height: 900 }, async (page) => {
    await page.evaluate(() => window.rosterTest.holdWrites());
    const avery = row(page, "Avery Fictional");
    const box = (await avery.getByRole("button", { name: "Record boarded", exact: true }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    // A keyboard action on the same rider starts a write, which disables both of the rider's buttons.
    await avery.getByRole("button", { name: "Record not boarded", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.rosterTest.calls.length === 1);
    expect(await avery.getByRole("button", { name: "Record boarded", exact: true }).isDisabled()).toBe(true);
    await page.mouse.up();
    await avery.getByRole("alert").filter({ hasText: DROPPED }).waitFor();
    expect(await page.evaluate(() => window.rosterTest.calls.map(c => c.args.status))).toEqual(["not_boarded"]);
  }), 20_000);

  it("lets a click arrive without a pointer press, as assistive technology may send it", () => withPage({ width: 1280, height: 900 }, async (page) => {
    // A finished press elsewhere must not make a later press-less click look retargeted.
    await page.getByLabel("Find a rider by name", { exact: true }).click();
    await row(page, "Avery Fictional").getByRole("button", { name: "Record boarded", exact: true })
      .evaluate(button => button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })));
    await page.waitForFunction(() => window.rosterTest.calls.length > 0);
    expect(await page.evaluate(() => window.rosterTest.calls)).toEqual([{ name: "checkIns:staffRecord", args: { runId: "fictional-run", assignmentId: "assignment-02", status: "boarded" } }]);
  }), 20_000);

  it("drops a touch that lands on a different control than the one pressed", () => withPage({ width: 1280, height: 900 }, async (page) => {
    const above = row(page, "Avery Example").getByRole("button", { name: "Record boarded", exact: true });
    const target = row(page, "Avery Fictional").getByRole("button", { name: "Record boarded", exact: true });
    const [from, box] = [await above.boundingBox(), await target.boundingBox()];
    const x = box!.x + box!.width / 2, y = box!.y + box!.height / 2;
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    // A shift the hold cannot prevent puts another child's button under the finger.
    await page.evaluate(px => window.rosterTest.shiftLayout(px), box!.y - from!.y);
    expect(await above.boundingBox()).toEqual(box);
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touch.detach();
    // Never silent: the row under the finger says the tap did nothing.
    await row(page, "Avery Example").getByRole("alert").filter({ hasText: "That tap did nothing because the screen changed under it. Check your choice and tap again." }).waitFor();
    expect(await page.evaluate(() => window.rosterTest.calls)).toEqual([]);
    // A fresh, deliberate tap still records the intended child.
    await target.tap();
    await page.waitForFunction(() => window.rosterTest.calls.length > 0);
    expect(await page.evaluate(() => window.rosterTest.calls)).toEqual([{ name: "checkIns:staffRecord", args: { runId: "fictional-run", assignmentId: "assignment-02", status: "boarded" } }]);
  }), 20_000);
});
