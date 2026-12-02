import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// The real staff pages over a fictional server with 530 devices and drivers: offset cursors,
// the server's name order and search rule, scoped grant lookups, and controls for loading,
// failure, denial and live updates. Every name and ID is fictional.
const harness = `
import React from'react';import{createRoot}from'react-dom/client';import{StaffApp}from'/src/staff/StaffApp.tsx';import{Shell}from'/src/Shell.tsx';
import{installStyles}from'/src/styles.ts';installStyles();
const params=new URLSearchParams(location.search),now=Date.now(),HOUR=3600000,PAGE=25,pad=i=>String(i).padStart(3,'0');
const empty=params.get('fleet')==='empty';
const devices=empty?[]:Array.from({length:530},(_,i)=>({deviceId:'fictional-device-'+pad(i),label:'Example device '+pad(i),busLabel:null,revoked:false,activeRun:null,lastContactAtMs:now-(i%2)*30000}));
if(!empty){Object.assign(devices[512],{label:'Harbor Pi',busLabel:'Bus 77'});devices[1].activeRun={runId:'fictional-run-001',routeLabel:'Route 17 Morning',startedAtMs:now-20*60000};}
const drivers=empty?[]:Array.from({length:530},(_,i)=>({userId:'fictional-driver-'+pad(i),displayName:'Driver Example '+pad(i)}));
if(!empty)drivers[515].displayName='Zuri Harbor';
const routeVersions=[{routeVersionId:'fictional-route-17',label:'Route 17 Morning',versionNumber:2}];
const grantOf=(id,driver,device,hours)=>({grantId:id,driverUserId:driver.userId,deviceId:device.deviceId,deviceLabel:device.label,routeVersions:[{routeVersionId:'fictional-route-17',label:'Route 17 Morning'}],issuedAtMs:now-HOUR,expiresAtMs:now+hours*HOUR,issuedByName:'Riley Staff'});
let grants=empty?[]:[{...grantOf('fictional-grant-zuri',drivers[515],devices[3],6),moreRouteVersions:2},
 // An expired shift that can still end its trip, whose route name the server did not read.
 {...grantOf('fictional-grant-finishing',drivers[5],devices[6],-1),finishingTrip:{runId:'fictional-run-006',routeLabel:null,routeLabelOmitted:true,endableUntilMs:now+5*HOUR}},...[1,2,3,4].map(h=>grantOf('fictional-grant-busy-'+h,drivers[2],devices[h],h)),
 ...Array.from({length:30},(_,h)=>grantOf('fictional-grant-long-'+h,drivers[4],devices[5],h+1))];
const held=new Set(params.getAll('hold')),failing=new Set(params.getAll('fail')),listeners=new Set(),calls=[],searched=[];let denied=params.has('deny'),refuseSearches=false;
// Drivers whose finishing check stopped at its bound on the server; 004 also has 30 current grants.
const unchecked=new Set(empty?[]:[drivers[3].userId,drivers[4].userId]);
const byName=(a,b)=>a<b?-1:a>b?1:0;
const matches=(text,name)=>{const terms=(text??'').trim().toLowerCase().split(/\\s+/).filter(Boolean);if(!terms.length)return true;if(!name)return false;const words=name.toLowerCase().split(/\\s+/);return terms.some(t=>words.some(w=>w.startsWith(t)));};
const pageOf=(rows,cursor,key)=>{const offset=Number(cursor??0);return{[key]:rows.slice(offset,offset+PAGE),nextCursor:offset+PAGE<rows.length?String(offset+PAGE):null};};
const env=body=>({schemaVersion:1,status:'ready',serverNowMs:Date.now(),...body});
const no={schemaVersion:1,status:'access_unavailable',reason:'not_permitted'};
function answer(name,args){
 if(denied)return{...no,serverNowMs:Date.now()};
 if(refuseSearches&&args.text&&(name==='fleet:pageDevices'||name==='fleet:pageDrivers'))return{schemaVersion:1,status:'refused',serverNowMs:Date.now(),code:'invalid_search',message:'Use at most 16 words and 80 characters, with letters or numbers.'};
 switch(name){
  case 'fleet:pageDevices':{const field=args.field==='busLabel'?'busLabel':'label';return env(pageOf(devices.toSorted((a,b)=>byName(a.label,b.label)).filter(d=>matches(args.text,d[field])),args.cursor,'devices'));}
  case 'fleet:listDevices':return env({devices:devices.slice(0,500).toSorted((a,b)=>a.label.localeCompare(b.label))});
  case 'fleet:listMaintenance':return env({windows:[]});
  case 'fleet:pageDrivers':return env(pageOf(drivers.toSorted((a,b)=>byName(a.displayName,b.displayName)).filter(d=>matches(args.text,d.displayName)).map(d=>{const own=grants.filter(g=>g.driverUserId===d.userId).toSorted((a,b)=>a.expiresAtMs-b.expiresAtMs);return{...d,currentGrants:{grants:own.slice(0,3),complete:own.length<=3&&!unchecked.has(d.userId)}};}),args.cursor,'drivers'));
  case 'driverGrants:forDriver':{const d=drivers.find(x=>x.userId===args.driverUserId);if(!d)return{schemaVersion:1,status:'not_found',serverNowMs:Date.now()};return env({driver:d,...pageOf(grants.filter(g=>g.driverUserId===d.userId).toSorted((a,b)=>b.expiresAtMs-a.expiresAtMs),args.cursor,'grants'),finishingComplete:!unchecked.has(d.userId)});}
  case 'driverGrants:routeChoices':return env({routeVersions,complete:true});
  default:return env({});
 }
}
function deliver(l){if(failing.has(l.name)){l.onError(Error('Fictional connection failure'));return;}if(held.has(l.name))return;l.onValue(structuredClone(answer(l.name,l.args)));}
function emitAll(){for(const l of listeners)deliver(l);}
const source={serverTime:async()=>Date.now(),
 watch(name,args,onValue,onError){if(args.text)searched.push(args.text);const l={name,args,onValue,onError};listeners.add(l);setTimeout(()=>{if(listeners.has(l))deliver(l);},0);return()=>listeners.delete(l);},
 async mutate(name,args){calls.push({name,args});if(denied)return{...no,serverNowMs:Date.now()};
  if(name==='fleet:setBusLabel')devices.find(d=>d.deviceId===args.deviceId).busLabel=String(args.busLabel).trim();
  if(name==='driverGrants:revokeForStaff')grants=grants.filter(g=>g.grantId!==args.grantId);
  setTimeout(emitAll,0);return{schemaVersion:1,status:'ok',serverNowMs:Date.now()};},
 async act(name,args){calls.push({name,args});
  if(name==='fleet:rotateDeviceCredential')return{schemaVersion:1,status:'issued',serverNowMs:Date.now(),deviceId:args.deviceId,deviceSecret:'fictional-one-time-secret-'+'x'.repeat(40)};
  if(name==='fleet:provisionDevice'){const d={deviceId:'fictional-device-provisioned',label:String(args.label).trim(),busLabel:String(args.busLabel??'').trim()||null,revoked:false,activeRun:null,lastContactAtMs:null};devices.push(d);setTimeout(emitAll,0);
   return{schemaVersion:1,status:'issued',serverNowMs:Date.now(),deviceId:d.deviceId,deviceSecret:'fictional-new-device-secret-'+'y'.repeat(40)};}
  if(name==='driverGrants:issueForDriver'){const d=drivers.find(x=>x.userId===args.driverUserId),device=devices.find(x=>x.deviceId===args.deviceId),g={...grantOf('fictional-grant-new',d,device,8)};grants=[...grants,g];setTimeout(emitAll,0);
   return{schemaVersion:1,status:'issued',serverNowMs:Date.now(),grantId:g.grantId,grant:'F'.repeat(43),expiresAtMs:g.expiresAtMs,driverUserId:d.userId,driverName:d.displayName,deviceId:device.deviceId,routeVersions:g.routeVersions};}
  throw Error('Unexpected action '+name);},
};
window.fleetTest={calls,searched,refuseSearches(){refuseSearches=true;},
 hold(name){held.add(name);},release(name){held.delete(name);for(const l of listeners)if(l.name===name)deliver(l);},
 fail(name){held.delete(name);failing.add(name);for(const l of listeners)if(l.name===name)deliver(l);},recover(name){failing.delete(name);},
 deny(){denied=true;emitAll();},
 insertFirst(){devices.push({deviceId:'fictional-device-new',label:'Example device 000a',busLabel:null,revoked:false,activeRun:null,lastContactAtMs:null});emitAll();}};
location.hash=params.get('page')==='drivers'?'#/staff/drivers':'#/staff/devices';
createRoot(document.getElementById('root')).render(<Shell right={<span>Fictional data</span>}><StaffApp source={source}/></Shell>);
`;

// Walking 20 pages with captures at four sizes takes seconds; slower runners need room.
vi.setConfig({ testTimeout: 30_000 });

declare global {
  interface Window {
    fleetTest: {
      calls: { name: string; args: Record<string, unknown> }[];
      searched: string[]; refuseSearches(): void;
      hold(name: string): void; release(name: string): void; fail(name: string): void; recover(name: string): void;
      deny(): void; insertFirst(): void;
    };
  }
}

const detail = (page: Page) => page.locator(".staff-inventory-detail");
const panel = (page: Page) => detail(page).locator(".staff-inventory-panel:not([hidden])");
const options = (page: Page) => page.locator(".staff-inventory-options").getByRole("button");
const status = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text }).first().waitFor();

/** Every changed state at phone and desktop width, light and dark, with no sideways scroll. */
async function capture(page: Page, name: string) {
  const out = process.env.STAFF_FLEET_SCREENSHOTS;
  for (const [width, size] of [[390, "phone"], [1280, "desktop"]] as const) for (const colorScheme of ["light", "dark"] as const) {
    await page.setViewportSize({ width, height: 844 }); await page.emulateMedia({ colorScheme });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (out) {
      mkdirSync(out, { recursive: true });
      await page.screenshot({ path: join(out, `fleet-${name}-${size}-${colorScheme}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

async function search(page: Page, label: "devices" | "drivers", text: string, field?: string) {
  if (field) await page.getByRole("combobox", { name: "Search by", exact: true }).selectOption(field);
  await page.getByRole("searchbox", { name: `Search ${label}`, exact: true }).fill(text);
  await page.getByRole("searchbox", { name: `Search ${label}`, exact: true }).press("Enter");
}

async function nextPages(page: Page, count: number) {
  for (let i = 0; i < count; i++) {
    await page.getByRole("button", { name: "Next page", exact: true }).click();
    await status(page, `Page ${i + 2} ·`);
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("paged staff devices, drivers and grants", () => {
  let server: ViteDevServer, browser: Browser, url: string;
  beforeAll(async () => {
    server = await createServer({ root: new URL("../../", import.meta.url).pathname, configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-fleet-inventory", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "fleet-inventory-test", resolveId: id => id === "/fleet-inventory-test.tsx" ? id : undefined,
        load: id => id === "/fleet-inventory-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/fleet-inventory-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/fleet-inventory-test.tsx"></script>'));
        }); } }],
    });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function open(query: string): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(4000);
    page.on("dialog", dialog => void dialog.accept());
    await page.goto(`${url}fleet-inventory-test?${query}`);
    return page;
  }

  it("reaches and manages the 501st device, and keeps its one-time credential across pages and live updates", async () => {
    const page = await open("page=devices");
    try {
      await status(page, "Page 1 · 25 devices on this page · More available. Not a total count.");
      expect(await options(page).count()).toBe(25);
      await capture(page, "devices-first-page");
      await nextPages(page, 20);
      const device501 = options(page).filter({ hasText: "Example device 500" });
      await device501.click();
      await panel(page).getByRole("heading", { name: "Example device 500" }).waitFor();
      await capture(page, "devices-501st-on-page-21");
      // Manage it: a bus name and a credential shown once.
      await panel(page).getByLabel("Bus name families see").fill("Bus 501");
      await panel(page).getByRole("button", { name: "Save name", exact: true }).click();
      await panel(page).getByText("Bus name saved.", { exact: true }).waitFor();
      await panel(page).getByRole("button", { name: "Replace credential", exact: true }).click();
      const secret = panel(page).getByLabel("Device credential");
      await secret.waitFor();
      const shown = await secret.inputValue();
      expect(await page.evaluate(() => window.fleetTest.calls)).toEqual([
        { name: "fleet:setBusLabel", args: { deviceId: "fictional-device-500", busLabel: "Bus 501" } },
        { name: "fleet:rotateDeviceCredential", args: { deviceId: "fictional-device-500" } },
      ]);
      // A page change keeps the selection and its one-time result, labelled as last received.
      await page.getByRole("button", { name: "First page", exact: true }).click();
      await status(page, "Page 1 · 25 devices on this page");
      expect(await options(page).filter({ hasText: "Example device 500" }).count()).toBe(0);
      await detail(page).getByText(/^Not on this page\. Shown as received at /).waitFor();
      expect(await panel(page).getByLabel("Device credential").inputValue()).toBe(shown);
      await capture(page, "devices-credential-kept-off-page");
      // Choosing another device hides it; finding the device again shows the same result.
      await options(page).first().click();
      await panel(page).getByRole("heading", { name: "Example device 000" }).waitFor();
      expect(await panel(page).getByLabel("Device credential").count()).toBe(0);
      await search(page, "devices", "501", "busLabel");
      await status(page, "Page 1 · 1 match on this page · No more matches returned.");
      await options(page).filter({ hasText: "Example device 500 · Bus 501" }).click();
      expect(await panel(page).getByLabel("Device credential").inputValue()).toBe(shown);
      await capture(page, "devices-bus-name-search");
      // A live update that moves the selected device off the page keeps it, and opens nothing else.
      await page.getByRole("button", { name: "Show all devices", exact: true }).click();
      await options(page).filter({ hasText: "Example device 024" }).click();
      await panel(page).getByRole("button", { name: "Replace credential", exact: true }).click();
      const second = await panel(page).getByLabel("Device credential").inputValue();
      await page.evaluate(() => window.fleetTest.insertFirst());
      await detail(page).getByText(/^Not on this page\. Shown as received at /).waitFor();
      expect(await options(page).filter({ hasText: "Example device 024" }).count()).toBe(0);
      expect(await page.locator(".staff-inventory-options [aria-pressed=true]").count()).toBe(0);
      expect(await panel(page).getByLabel("Device credential").inputValue()).toBe(second);
      await capture(page, "devices-kept-after-live-update");
    } finally { await page.close(); }
  });

  it("keeps a new device's one-time credential through page changes and a failed page read", async () => {
    const page = await open("page=devices");
    try {
      await status(page, "Page 1 · 25 devices on this page");
      await page.locator(".add-device summary").click();
      await page.locator(".add-device").getByLabel("Device name").fill("Example new Pi");
      await page.locator(".add-device").getByRole("button", { name: "Add device", exact: true }).click();
      const secret = page.locator(".add-device").getByLabel("Device credential");
      await secret.waitFor();
      const shown = await secret.inputValue();
      await nextPages(page, 1);
      expect(await secret.inputValue()).toBe(shown);
      await page.evaluate(() => window.fleetTest.fail("fleet:pageDevices"));
      await page.getByRole("heading", { name: "Something went wrong", exact: true }).waitFor();
      expect(await secret.inputValue()).toBe(shown);
      await capture(page, "devices-new-credential-kept-through-failure");
      await page.evaluate(() => window.fleetTest.recover("fleet:pageDevices"));
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await status(page, "Page 2 ·");
      expect(await secret.inputValue()).toBe(shown);
      expect((await page.evaluate(() => window.fleetTest.calls)).filter(c => c.name === "fleet:provisionDevice")).toHaveLength(1);
    } finally { await page.close(); }
  });

  it("searches device and bus names on the server beyond the first page, and labels the last page", async () => {
    const page = await open("page=devices");
    try {
      await status(page, "Page 1 · 25 devices on this page");
      expect(await options(page).filter({ hasText: "Harbor Pi" }).count()).toBe(0);
      await search(page, "devices", "harbor");
      await status(page, "Page 1 · 1 match on this page · No more matches returned.");
      expect(await options(page).first().innerText()).toContain("Harbor Pi · Bus 77");
      await search(page, "devices", "77", "busLabel");
      await status(page, "Page 1 · 1 match on this page · No more matches returned.");
      await options(page).first().click();
      await panel(page).getByRole("heading", { name: /Harbor Pi/ }).waitFor();
      await capture(page, "devices-found-beyond-first-page");
      await search(page, "devices", "zebra", "label");
      await page.getByText('No devices match device name "zebra". Try another name, or show all devices.', { exact: true }).waitFor();
      await capture(page, "devices-no-matches");
      await page.getByRole("button", { name: "Show all devices", exact: true }).click();
      await nextPages(page, 21);
      await status(page, "Page 22 · 5 devices on this page · End of results. Not a total count.");
      expect(await page.getByRole("button", { name: "Next page", exact: true }).isDisabled()).toBe(true);
      await capture(page, "devices-end-of-results");
    } finally { await page.close(); }
  });

  it("shows loading, a failure with Retry, no access and an empty fleet without inventing records", async () => {
    const page = await open("page=devices&hold=fleet:pageDevices");
    try {
      await page.getByText("Loading devices…", { exact: true }).waitFor();
      expect(await options(page).count()).toBe(0);
      await capture(page, "devices-loading");
      await page.evaluate(() => window.fleetTest.fail("fleet:pageDevices"));
      await page.getByRole("heading", { name: "Something went wrong", exact: true }).waitFor();
      expect(await options(page).count()).toBe(0);
      await capture(page, "devices-failed");
      await page.evaluate(() => window.fleetTest.recover("fleet:pageDevices"));
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await status(page, "Page 1 · 25 devices on this page");
      await page.evaluate(() => window.fleetTest.deny());
      await page.getByRole("heading", { name: "Staff access needed", exact: true }).first().waitFor();
      expect(await page.locator(".staff-inventory").count()).toBe(0);
      expect(await page.getByLabel("Bus name families see").count()).toBe(0);
      await capture(page, "devices-denied");
    } finally { await page.close(); }
    const emptyFleet = await open("page=devices&fleet=empty");
    try {
      await emptyFleet.getByText("No devices are enrolled yet.", { exact: true }).waitFor();
      await status(emptyFleet, "Page 1 · 0 devices on this page · End of results.");
      await capture(emptyFleet, "devices-empty");
    } finally { await emptyFleet.close(); }
  });

  it("says when bus and route choices could not be refreshed, and keeps the forms that use them", async () => {
    const page = await open("page=devices");
    try {
      await status(page, "Page 1 · 25 devices on this page");
      await page.locator(".maintenance summary").click();
      await page.evaluate(() => window.fleetTest.fail("fleet:listDevices"));
      await page.getByText("Couldn't refresh device choices for maintenance and replacement. They may be out of date.", { exact: true }).waitFor();
      expect(await page.locator(".maintenance").getByRole("combobox").count()).toBe(1);
      await capture(page, "devices-choices-failed");
      await page.evaluate(() => window.fleetTest.recover("fleet:listDevices"));
      await page.getByRole("button", { name: "Retry device choices", exact: true }).click();
      await page.getByRole("button", { name: "Retry device choices", exact: true }).waitFor({ state: "detached" });
    } finally { await page.close(); }
    const drivers = await open("page=drivers");
    try {
      await drivers.getByText("No current grant. Approve a shift on the bus before this driver departs.", { exact: true }).waitFor();
      await drivers.evaluate(() => { window.fleetTest.fail("fleet:listDevices"); window.fleetTest.fail("driverGrants:routeChoices"); });
      await panel(drivers).getByText("Couldn't refresh bus choices. The buses below may be out of date.", { exact: true }).waitFor();
      await panel(drivers).getByText("Couldn't refresh route choices. The routes below may be out of date.", { exact: true }).waitFor();
      expect(await panel(drivers).locator(".shift-approval").count()).toBe(1);
      await capture(drivers, "drivers-choices-failed");
      await drivers.evaluate(() => { window.fleetTest.recover("fleet:listDevices"); window.fleetTest.recover("driverGrants:routeChoices"); });
      await panel(drivers).getByRole("button", { name: "Retry route choices", exact: true }).click();
      await panel(drivers).getByRole("button", { name: "Retry bus choices", exact: true }).click();
      await panel(drivers).getByText(/^Couldn't refresh/).first().waitFor({ state: "detached" });
    } finally { await drivers.close(); }
  });

  it("offers a spare bus found after a page change to the trip kept open off its page", async () => {
    const page = await open("page=devices");
    try {
      await options(page).filter({ hasText: "Example device 001" }).click();
      await panel(page).locator(".run-actions summary").click();
      await panel(page).getByLabel("Reason (staff and drivers see it)").fill("Fictional breakdown at Example Oak.");
      // A bus beyond the 500-device snapshot, found by search: the trip still open off its page must offer it.
      await search(page, "devices", "510");
      await status(page, "Page 1 · 1 match on this page");
      await detail(page).getByText(/^Not on this page\. Shown as received at /).waitFor();
      await panel(page).locator(".run-actions").getByRole("combobox").selectOption("fictional-device-510");
      await panel(page).getByRole("button", { name: "Arrange replacement", exact: true }).click();
      await panel(page).locator(".run-actions [role=status]").waitFor();
      expect((await page.evaluate(() => window.fleetTest.calls)).filter(c => c.name === "runOps:replaceDevice")).toEqual([
        { name: "runOps:replaceDevice", args: { runId: "fictional-run-001", replacementDeviceId: "fictional-device-510", reason: "Fictional breakdown at Example Oak." } },
      ]);
      await capture(page, "devices-spare-from-current-page");
    } finally { await page.close(); }
  });

  it("stops a search the server cannot run before sending it, and shows a server refusal without Retry", async () => {
    const page = await open("page=devices");
    try {
      await status(page, "Page 1 · 25 devices on this page");
      const words = Array.from({ length: 17 }, (_, i) => `w${i}`).join(" ");
      await search(page, "devices", words);
      await page.getByRole("alert").filter({ hasText: "Use at most 16 words in a search." }).waitFor();
      expect(await page.evaluate(() => window.fleetTest.searched)).not.toContain(words);
      await status(page, "Page 1 · 25 devices on this page · More available.");
      await capture(page, "devices-search-too-many-words");
      await page.evaluate(() => window.fleetTest.refuseSearches());
      await search(page, "devices", "bench");
      await page.getByRole("alert").filter({ hasText: "Use at most 16 words and 80 characters, with letters or numbers. Change the search, or show all devices." }).waitFor();
      expect(await page.getByRole("button", { name: "Retry", exact: true }).count()).toBe(0);
      expect(await options(page).count()).toBe(0);
      await capture(page, "devices-search-refused");
    } finally { await page.close(); }
  });

  it("never says a driver has no current grant when the server's finishing check stopped at its bound", async () => {
    const page = await open("page=drivers");
    try {
      const row = options(page).filter({ hasText: "Driver Example 003" });
      await row.waitFor();
      expect(await row.innerText()).toContain("Grants not fully checked");
      await row.click();
      await panel(page).getByText(/^Not every recently expired grant of Driver Example 003 was checked/).waitFor();
      expect(await panel(page).getByText(/^No current grant/).count()).toBe(0);
      await capture(page, "drivers-finishing-check-incomplete");
    } finally { await page.close(); }
  });

  it("says a finishing trip's route name was not loaded instead of leaving it out", async () => {
    const page = await open("page=drivers");
    try {
      await options(page).filter({ hasText: "Driver Example 005" }).click();
      const item = panel(page).getByRole("listitem").filter({ hasText: "Example device 006" });
      await item.waitFor();
      expect(await item.innerText()).toContain("Can still end its active trip (route name not loaded) until");
      await capture(page, "drivers-trip-route-name-not-loaded");
    } finally { await page.close(); }
  });

  it("keeps the not-fully-checked warning on every page of a driver's grants", async () => {
    const page = await open("page=drivers");
    try {
      await options(page).filter({ hasText: "Driver Example 004" }).click();
      const warning = /^Not every recently expired grant of Driver Example 004 was checked/;
      await panel(page).getByText(warning).waitFor();
      await panel(page).getByRole("button", { name: "More grants", exact: true }).click();
      await panel(page).getByText("Page 2 of unexpired grants, latest expiry first · End of unexpired grants.", { exact: true }).waitFor();
      expect(await panel(page).getByText(warning).isVisible()).toBe(true);
      await capture(page, "drivers-grants-page-two-unchecked");
    } finally { await page.close(); }
  });

  it("says a driver has no current grant only from that driver's own lookup, and says when it is unavailable", async () => {
    const page = await open("page=drivers");
    try {
      await status(page, "Page 1 · 25 drivers on this page · More available.");
      expect(await options(page).filter({ hasText: "Driver Example 000" }).innerText()).toContain("No current grant");
      expect(await options(page).filter({ hasText: "Driver Example 002" }).innerText()).toContain("; more may exist");
      await panel(page).getByText("No current grant. Approve a shift on the bus before this driver departs.", { exact: true }).waitFor();
      await capture(page, "drivers-first-page");
      // The scoped lookup fails: the page says so instead of claiming none.
      await page.evaluate(() => window.fleetTest.fail("driverGrants:forDriver"));
      await options(page).filter({ hasText: "Driver Example 001" }).click();
      await panel(page).getByText(/^Couldn't check Driver Example 001's current grants\. Don't assume there are none/).waitFor();
      expect(await panel(page).getByText(/^No current grant/).count()).toBe(0);
      await capture(page, "drivers-grant-lookup-failed");
      await page.evaluate(() => window.fleetTest.recover("driverGrants:forDriver"));
      await panel(page).getByRole("button", { name: "Retry grants", exact: true }).click();
      await panel(page).getByText("No current grant. Approve a shift on the bus before this driver departs.", { exact: true }).waitFor();
    } finally { await page.close(); }
  });

  it("finds a driver beyond the first page by name, revokes the grant there, and reaches the 501st driver", async () => {
    const page = await open("page=drivers");
    try {
      await status(page, "Page 1 · 25 drivers on this page");
      expect(await options(page).filter({ hasText: "Zuri Harbor" }).count()).toBe(0);
      await search(page, "drivers", "zuri");
      await status(page, "Page 1 · 1 match on this page · No more matches returned.");
      expect(await options(page).first().innerText()).toContain("Example device 003 · until");
      await options(page).first().click();
      await panel(page).getByRole("listitem").filter({ hasText: "Example device 003" }).waitFor();
      // Route names are bounded on the server; the rest are counted, never dropped silently.
      expect(await panel(page).getByRole("listitem").filter({ hasText: "Example device 003" }).innerText()).toContain("Route 17 Morning and 2 more routes");
      await capture(page, "drivers-found-beyond-first-page");
      await panel(page).getByRole("button", { name: "Revoke grant", exact: true }).click();
      await panel(page).getByText("No current grant. Approve a shift on the bus before this driver departs.", { exact: true }).waitFor();
      expect(await options(page).first().innerText()).toContain("No current grant");
      expect((await page.evaluate(() => window.fleetTest.calls)).filter(c => c.name === "driverGrants:revokeForStaff"))
        .toEqual([{ name: "driverGrants:revokeForStaff", args: { grantId: "fictional-grant-zuri" } }]);
      await capture(page, "drivers-grant-revoked");
      await page.getByRole("button", { name: "Show all drivers", exact: true }).click();
      await nextPages(page, 20);
      await options(page).filter({ hasText: "Driver Example 500" }).click();
      await panel(page).getByRole("heading", { name: "Driver Example 500" }).waitFor();
      await panel(page).getByText("No current grant. Approve a shift on the bus before this driver departs.", { exact: true }).waitFor();
      await capture(page, "drivers-501st-on-page-21");
      // A grant shown once stays with its driver across a page change.
      await panel(page).locator(".issue-grant summary").click();
      await panel(page).locator(".issue-grant").getByLabel("Bus device").selectOption("fictional-device-001");
      await panel(page).locator(".issue-grant").getByRole("checkbox").first().check();
      await panel(page).getByRole("button", { name: "Issue grant", exact: true }).click();
      const entry = panel(page).getByLabel("Drivers file entry");
      await entry.waitFor();
      const once = await entry.inputValue();
      expect(once).toContain("fictional-driver-500");
      await page.getByRole("button", { name: "Previous page", exact: true }).click();
      await status(page, "Page 20 ·");
      await detail(page).getByText(/^Not on this page\. Shown as received at /).waitFor();
      expect(await panel(page).getByLabel("Drivers file entry").inputValue()).toBe(once);
      await capture(page, "drivers-one-time-grant-kept-off-page");
    } finally { await page.close(); }
  });
});
