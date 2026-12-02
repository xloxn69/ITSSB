import { mkdirSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

const harness = `
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {StaffApp} from '/src/staff/StaffApp.tsx';
import {installStyles} from '/src/styles.ts';
import {withPagedInventory} from '/src/dev/pagedInventoryFixtures.ts';
installStyles();
const driver={userId:'fictional_driver',displayName:'Dana Example'};
const devices=[{deviceId:'fictional_bus',label:'Fictional bus 12',busLabel:'Morning bus',revoked:false}];
const routeVersions=[{routeVersionId:'fictional_route',label:'Fictional morning route',versionNumber:2}];
const calls=[],listeners=[],allListeners=[];
let lose=new URLSearchParams(location.search).has('lost');
let reply=null;
const source={serverTime:async()=>Date.now(),
 watch(name,args,onValue,onError){if(name!=='driverSessions:forStaff'){onValue({schemaVersion:1,status:'ready',serverNowMs:Date.now(),...(name==='fleet:listDrivers'?{drivers:[driver]}:name==='driverGrants:listForStaff'?{grants:[],routeVersions}:name==='fleet:listDevices'?{devices}:{} )});return()=>{};}const listener={onValue,onError,args};listeners.push(listener);allListeners.push(listener);if(reply)onValue(reply);return()=>listeners.splice(listeners.indexOf(listener),1);},
 async mutate(name,args){calls.push({name,args});if(!reply)reply={schemaVersion:1,requestId:'fictional_saved_request',serverNowMs:Date.now(),status:'approved',grant:{grantId:'fictional_grant',driverUserId:driver.userId,driverName:driver.displayName,deviceId:devices[0].deviceId,issuedAtMs:Date.now(),expiresAtMs:Date.now()+28800000,routeVersions},downloadedAtMs:null,installedAtMs:null,lastCheckedAtMs:null};if(lose){lose=false;throw Error('Lost answer');}return reply;},
 async act(){throw Error('Unexpected technical provisioning');}
};
const root=createRoot(document.getElementById('root'));
location.hash='#/staff/drivers';root.render(<main className="shell"><StaffApp source={withPagedInventory(source)}/></main>);
window.shiftTest={calls, async emit(status){globalThis.IS_REACT_ACT_ENVIRONMENT=true;try{await act(async()=>{if(status==='error'){listeners.forEach(listener=>listener.onError(Error('offline')));return;}const now=Date.now();reply={...reply,status,serverNowMs:now,...(status==='downloaded'?{downloadedAtMs:now,lastCheckedAtMs:now}:{}),...(status==='installed'?{downloadedAtMs:reply.downloadedAtMs??now,installedAtMs:now,lastCheckedAtMs:now}:{}),...(status==='refused'?{message:'The bus started a trip. Finish it first.',code:'trip_in_progress'}:{})};if(['expired','revoked','superseded','refused'].includes(status))delete reply.grant;listeners.forEach(listener=>listener.onValue(reply));});}finally{globalThis.IS_REACT_ACT_ENVIRONMENT=false;}},
 async late(){globalThis.IS_REACT_ACT_ENVIRONMENT=true;try{await act(async()=>allListeners.forEach(listener=>listener.onValue({...reply,status:'installed',downloadedAtMs:Date.now(),installedAtMs:Date.now()})));}finally{globalThis.IS_REACT_ACT_ENVIRONMENT=false;}},
 async malformed(){globalThis.IS_REACT_ACT_ENVIRONMENT=true;try{await act(async()=>listeners.forEach(listener=>listener.onValue({schemaVersion:1,requestId:'fictional_saved_request',serverNowMs:Date.now(),status:'installed'})));}finally{globalThis.IS_REACT_ACT_ENVIRONMENT=false;}}
};
`;
declare global { interface Window { shiftTest: { calls: { name: string; args: Record<string, unknown> }[]; emit(status: string): Promise<void>; late(): Promise<void>; malformed(): Promise<void> } } }

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("mounted staff shift approval", () => {
  let server: ViteDevServer, browser: Browser, url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-shift-test", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "shift-test", resolveId: id => id === "/shift-test.tsx" ? id : undefined,
        load: id => id === "/shift-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/shift-test?")) return next();
          res.setHeader("Content-Type", "text/html"); res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/shift-test.tsx"></script>'));
        }); } }] });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });
  async function open(lost = false, clock = false): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(4000);
    if (clock) await page.clock.install({ time: Date.UTC(2026, 11, 1, 15) });
    await page.goto(`${url}shift-test?${lost ? "lost" : "ordinary"}`);
    await page.locator(".shift-approval summary").click();
    await page.locator(".shift-approval").getByLabel("Bus device", { exact: true }).selectOption("fictional_bus");
    await page.locator(".shift-approval").getByLabel("Pairing code", { exact: true }).fill("abcd2-34567");
    await page.locator(".shift-approval").getByLabel("Fictional morning route", { exact: true }).check();
    return page;
  }
  async function capture(page: Page, state: string): Promise<void> {
    const out = process.env.SHIFT_STAFF_CAPTURES;
    for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 844 }); await page.emulateMedia({ colorScheme });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (out) { mkdirSync(out, { recursive: true }); await page.screenshot({ path: `${out}/${state}-${width}-${colorScheme}.png`, fullPage: true }); }
    }
  }
  it.each(["approval-form", "approved", "downloaded", "installed"])(
    "binds expected bus, named driver, normalized pairing, routes and duration without technical secrets (%s)", async state => {
    const page = await open();
    try {
      if (state === "approval-form") await capture(page, "approval-form");
      await page.getByRole("button", { name: "Approve shift", exact: true }).click();
      await page.getByRole("heading", { name: "Approved; waiting for the bus" }).waitFor();
      expect(await page.evaluate(() => window.shiftTest.calls)).toEqual([{ name: "driverSessions:approve", args: { deviceId: "fictional_bus", driverUserId: "fictional_driver", pairingCode: "ABCD234567", routeVersionIds: ["fictional_route"], ttlMs: 28800_000 } }]);
      expect(await page.locator("textarea.secret").count()).toBe(0);
      if (state === "approved") await capture(page, "approved");
      await page.evaluate(() => window.shiftTest.emit("downloaded"));
      await page.getByRole("heading", { name: "Downloaded; not installed", exact: true }).waitFor();
      if (state === "downloaded") await capture(page, "downloaded");
      await page.evaluate(() => window.shiftTest.emit("installed"));
      await page.getByRole("heading", { name: "Installation acknowledged", exact: true }).waitFor();
      if (state === "installed") await capture(page, "installed");
    } finally { await page.close(); }
  });
  it("retries the exact approval after a lost response and does not extend its expiry", async () => {
    const page = await open(true);
    try {
      await page.getByRole("button", { name: "Approve shift", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "No answer" }).waitFor();
      expect(await page.locator(".shift-approval").getByLabel("Bus device", { exact: true }).isDisabled()).toBe(true);
      expect(await page.locator(".shift-approval").getByLabel("Pairing code", { exact: true }).isDisabled()).toBe(true);
      await capture(page, "lost-answer");
      await page.getByRole("button", { name: "Retry saved approval", exact: true }).click();
      await page.getByRole("heading", { name: "Approved; waiting for the bus" }).waitFor();
      const calls = await page.evaluate(() => window.shiftTest.calls);
      expect(calls).toHaveLength(2); expect(calls[1]).toEqual(calls[0]);
    } finally { await page.close(); }
  });
  it("rejects delayed receipts after an explicit new approval", async () => {
    const page = await open();
    try {
      await page.getByRole("button", { name: "Approve shift", exact: true }).click();
      await page.getByRole("heading", { name: "Approved; waiting for the bus" }).waitFor();
      await page.getByRole("button", { name: "New approval", exact: true }).click();
      await page.evaluate(() => window.shiftTest.late());
      expect(await page.getByRole("region", { name: "Shift delivery receipt", exact: true }).count()).toBe(0);
      expect(await page.getByRole("button", { name: "Approve shift", exact: true }).isEnabled()).toBe(true);
    } finally { await page.close(); }
  });
  it.each(["offline-receipt", "expired", "revoked", "superseded", "refused"])(
    "keeps an old receipt visibly unconfirmed on a subscription failure or malformed installed answer (%s)", async captureState => {
    const page = await open();
    try {
      await page.getByRole("button", { name: "Approve shift", exact: true }).click();
      await page.getByRole("heading", { name: "Approved; waiting for the bus" }).waitFor();
      await page.evaluate(() => window.shiftTest.emit("error"));
      await page.getByRole("alert").filter({ hasText: "may be old" }).waitFor();
      if (captureState === "offline-receipt") await capture(page, "offline-receipt");
      await page.evaluate(() => window.shiftTest.malformed());
      await page.getByRole("alert").filter({ hasText: "Nothing is assumed installed" }).waitFor();
      expect(await page.getByRole("heading", { name: "Installation acknowledged", exact: true }).count()).toBe(0);
      for (const status of ["expired", "revoked", "superseded", "refused"]) {
        await page.evaluate(value => window.shiftTest.emit(value), status);
        if (captureState === status) await capture(page, status);
      }
    } finally { await page.close(); }
  });
  it("announces each delivery transition and never the advancing contact age", async () => {
    const page = await open(false, true);
    try {
      await page.getByRole("button", { name: "Approve shift", exact: true }).click();
      await page.getByRole("heading", { name: "Approved; waiting for the bus" }).waitFor();
      await page.evaluate(() => {
        const w = window as unknown as { liveChanges: string[] };
        w.liveChanges = [];
        new MutationObserver(records => records.forEach(record => {
          const node = record.target instanceof Element ? record.target : record.target.parentElement;
          const live = node?.closest("[aria-live],[role=status],[role=alert]");
          if (live) w.liveChanges.push(live.textContent ?? "");
        })).observe(document.body, { subtree: true, childList: true, characterData: true });
      });
      const changes = () => page.evaluate(() => (window as unknown as { liveChanges: string[] }).liveChanges.splice(0));
      await page.evaluate(() => window.shiftTest.emit("downloaded"));
      await page.getByText(/^Last bus check less than a minute ago/).waitFor();
      expect((await changes()).join(" ")).toContain("Downloaded; not installed");
      // Only time passes: the visible age advances, no live region changes.
      await page.clock.runFor(75_000);
      await page.getByText(/^Last bus check 1 minute ago/).waitFor();
      expect(await changes()).toEqual([]);
      await page.evaluate(() => window.shiftTest.emit("installed"));
      await page.getByRole("heading", { name: "Installation acknowledged", exact: true }).waitFor();
      expect((await changes()).join(" ")).toContain("Installation acknowledged");
      await page.clock.runFor(61_000);
      expect(await changes()).toEqual([]);
    } finally { await page.close(); }
  });
});
