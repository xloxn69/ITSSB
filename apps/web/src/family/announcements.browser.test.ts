import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// The production tracking entry point with fictional subscriptions and a controlled browser clock.
const harness = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { myAssignmentsReady, myRouteReady, myRunReady } from '@itssb/contracts/fixtures';
import { TrackPage } from '/src/family/TrackPage.tsx';
import { TrackStore } from '/src/tracking/store.ts';
import { fixtureSource } from '/src/dev/fixtureSource.ts';
import { installStyles } from '/src/styles.ts';
installStyles();
const anchor = Date.now();
const assignmentId = myAssignmentsReady.assignments[0].assignmentId;
const original = myRunReady.run;
let emitRun;
const connectionListeners = new Set();
const current = () => ({...myRunReady, serverNowMs:Date.now(), assignmentId,
  run:{...original, lastDeviceContactAtMs:anchor,
    lastPosition:{...original.lastPosition, capturedAtMs:anchor-6000, receivedAtMs:anchor-5000},
    assignedStop:{...original.assignedStop, status:'upcoming'}, eta:null}});
let raw = current();
if (new URLSearchParams(location.search).has('eta')) {
  raw.run.eta = {...original.eta, sourceEventId:raw.run.lastPosition.eventId,
    generatedAtMs:anchor-5000, arrivalAtMs:anchor+360000, validUntilMs:anchor+60000};
  raw.run.reportedDelay = {category:'traffic', minutes:10, source:'driver',
    reportedAtMs:anchor-5000, validUntilMs:anchor+600000};
}
const source = {...fixtureSource('live'),
  assignments(emit) {emit({...myAssignmentsReady,serverNowMs:anchor});return ()=>{};},
  route(id,emit) {emit({...myRouteReady,assignmentId:id,serverNowMs:anchor});return ()=>{};},
  run(id,emit) {emitRun=emit;emit(raw);return ()=>{};},
  connection(emit) {connectionListeners.add(emit);emit(true);return ()=>connectionListeners.delete(emit);},
};
window.announcementTest = {
  changes:[],
  reset() {
    this.changes=[];
    this.exposed=[...document.querySelectorAll('[aria-live]')].filter(el=>{
      for(let current=el;current;current=current.parentElement) {
        const style=getComputedStyle(current);
        if(current.hidden || current.getAttribute('aria-hidden')==='true' || style.display==='none' || style.visibility==='hidden')return false;
      }
      return true;
    });
  },
  wasExposed(text) {return this.exposed.some(el=>el.isConnected && el.textContent.includes(text));},
  stop(status) {raw={...raw,run:{...raw.run,assignedStop:{...raw.run.assignedStop,status}}};emitRun(raw);},
  report() {raw={...raw,run:{...raw.run,reportedDelay:{category:'traffic',minutes:10,source:'driver',
    reportedAtMs:Date.now(),validUntilMs:Date.now()+600000}}};emitRun(raw);},
  schoolNotice(minutes) {raw={...raw,serviceNotice:{serviceDate:'2027-01-15',timezone:'America/New_York',
    status:'late_start',lateStartMinutes:minutes,notice:'Fictional school instructions: wait at your usual stop.',
    validUntilMs:Date.now()+3600000}};emitRun(raw);},
  estimate() {raw={...raw,run:{...raw.run,eta:{...original.eta,sourceEventId:raw.run.lastPosition.eventId,
    generatedAtMs:Date.now(),arrivalAtMs:Date.now()+360000,validUntilMs:Date.now()+60000},
    assignedStop:{...raw.run.assignedStop,status:'upcoming'}}};emitRun(raw);},
  disconnect() {for(const emit of connectionListeners)emit(false);},
  cancel() {raw={schemaVersion:1,status:'no_active_run',serverNowMs:Date.now(),assignmentId,
    routeVersionId:myRunReady.routeVersionId,run:null,serviceNotice:null,
    endedRun:{runId:original.runId,state:'cancelled',serviceDate:'2027-01-15',
      endedAtMs:Date.now(),validUntilMs:Date.now()+86400000,replacement:null}};emitRun(raw);},
};
let previous='';
new MutationObserver(()=>{
  const current=[...document.querySelectorAll('[aria-live]:not([aria-live="off"]),[role="status"],[role="alert"]')]
    .map(el=>el.textContent).join('|');
  if(current!==previous)window.announcementTest.changes.push(current);
  previous=current;
}).observe(document.getElementById('root'),{subtree:true,childList:true,characterData:true});
createRoot(document.getElementById('root')).render(<TrackPage store={new TrackStore(source)} onSignIn={()=>{}}/>);
`;

declare global {
  interface Window {
    announcementTest: {
      changes: string[];
      reset(): void;
      wasExposed(text: string): boolean;
      stop(status: "at_stop" | "passed"): void;
      report(): void;
      schoolNotice(minutes: number): void;
      estimate(): void;
      disconnect(): void;
      cancel(): void;
    };
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("tracking announcements", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "tracking-announcement-test",
        resolveId: id => id === "/announcement-test.tsx" ? id : undefined,
        load: id => id === "/announcement-test.tsx" ? harness : undefined,
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/announcement-test?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/announcement-test.tsx"></script>'));
          });
        },
      }],
    });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function open(eta = false): Promise<Page> {
    const page = await browser.newPage();
    // Settle the street layer before measuring trip announcements. Tile failures
    // and their separate status announcements are exercised by the map suite.
    await page.route("https://tile.openstreetmap.org/**", route => route.fulfill({
      contentType: "image/png",
      body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=", "base64"),
    }));
    page.setDefaultTimeout(5_000);
    await page.clock.install({ time: new Date("2027-01-15T12:00:00Z") });
    await page.clock.pauseAt(new Date("2027-01-15T12:00:01Z"));
    await page.goto(`${url}announcement-test?${eta ? "eta=1" : "live=1"}`);
    await page.getByRole("heading", { name: "Bus 12 is reporting its location", exact: true }).waitFor();
    await page.getByText("Updated 6s ago", { exact: true }).waitFor();
    await page.locator(".street-figure").first().waitFor();
    await page.locator('.street-figure:not([data-streets="ready"])').first().waitFor({ state: "detached" });
    await page.evaluate(() => window.announcementTest.reset());
    return page;
  }

  it("keeps readable ages advancing for a minute but announces only the freshness transition", async () => {
    const page = await open();
    try {
      for (let second = 1; second <= 60; second++) {
        await page.clock.runFor(1_000);
        const age = 6 + second;
        await page.getByText(age < 60 ? `Updated ${age}s ago` : "Updated 1 min ago", { exact: true }).waitFor();
      }
      const changes = await page.evaluate(() => window.announcementTest.changes);
      expect(changes).toHaveLength(1);
      expect(changes[0]).toContain("Waiting for an update");
      expect(changes[0]).not.toMatch(/Updated \d/);
      await page.clock.runFor(60_000);
      await page.getByRole("heading", { name: "Last known location", exact: true }).waitFor();
      expect((await page.evaluate(() => window.announcementTest.changes)).at(-1)).toContain("Last known location");
    } finally { await page.close(); }
  }, 20_000);

  it("keeps estimate and driver report ages out of announcements", async () => {
    const page = await open(true);
    try {
      await page.getByText("Estimate made 5s ago. Estimates can change.", { exact: true }).waitFor();
      await page.clock.runFor(5_000);
      await page.getByText("Estimate made 10s ago. Estimates can change.", { exact: true }).waitFor();
      await page.getByText("Driver reported a delay (traffic), about 10 min — reported 10s ago", { exact: true }).waitFor();
      expect(await page.evaluate(() => window.announcementTest.changes)).toEqual([]);
    } finally { await page.close(); }
  });

  it("still announces arrival progress, disconnection and school cancellation", async () => {
    const page = await open();
    try {
      await page.evaluate(() => window.announcementTest.stop("at_stop"));
      await page.getByText("Bus reported near your stop.", { exact: true }).waitFor();
      expect((await page.evaluate(() => window.announcementTest.changes)).at(-1)).toContain("Bus reported near your stop.");
      await page.evaluate(() => window.announcementTest.stop("passed"));
      await page.getByText("The bus has passed your stop.", { exact: true }).waitFor();
      expect((await page.evaluate(() => window.announcementTest.changes)).at(-1)).toContain("The bus has passed your stop.");
      await page.evaluate(() => window.announcementTest.cancel());
      await page.getByRole("heading", { name: "Trip cancelled", exact: true }).waitFor();
      expect((await page.evaluate(() => window.announcementTest.changes)).at(-1)).toContain("Trip cancelled");
      await page.evaluate(() => window.announcementTest.disconnect());
      await page.getByText("The school cancelled this trip. Current trip updates can't be confirmed. Reconnecting…", { exact: true }).waitFor();
      expect((await page.evaluate(() => window.announcementTest.changes)).at(-1)).toContain("Reconnecting…");
    } finally { await page.close(); }
  });

  it("announces new and changed school instructions during an active trip through a stable live region", async () => {
    const page = await open();
    try {
      for (const minutes of [20, 30]) {
        await page.evaluate(minutes => window.announcementTest.schoolNotice(minutes), minutes);
        const title = `Starts ${minutes} minutes late today`;
        await page.getByRole("heading", { name: title, exact: true }).waitFor();
        expect(await page.evaluate(text => window.announcementTest.wasExposed(text), title)).toBe(true);
        expect((await page.evaluate(() => window.announcementTest.changes)).at(-1)).toContain(title);
        if (process.env.TRACK_PRIORITY_SCREENSHOTS) await page.screenshot({
          path: `${process.env.TRACK_PRIORITY_SCREENSHOTS}/school-notice-${minutes}.png`, fullPage: true,
        });
        await page.evaluate(() => window.announcementTest.reset());
      }
    } finally { await page.close(); }
  });

  it.each([
    ["stop", "Bus reported near your stop."],
    ["report", "Driver reported a delay"],
    ["estimate", "Estimated arrival at your stop"],
  ] as const)("inserts the first %s message into an already exposed live container", async (action, text) => {
    const page = await open();
    try {
      await page.evaluate(action => {
        if (action === "stop") window.announcementTest.stop("at_stop");
        else window.announcementTest[action]();
      }, action);
      await page.getByText(text, { exact: false }).first().waitFor();
      expect(await page.evaluate(text => window.announcementTest.wasExposed(text), text)).toBe(true);
    } finally { await page.close(); }
  });
});
