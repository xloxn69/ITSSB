import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

const harness = `
import React from'react';import{createRoot}from'react-dom/client';import{StaffApp}from'/src/staff/StaffApp.tsx';import{Shell}from'/src/Shell.tsx';
import{staffFixtureSource}from'/src/dev/staffFixtures.ts';import{withPagedInventory}from'/src/dev/pagedInventoryFixtures.ts';import{installStyles}from'/src/styles.ts';installStyles();
const base=staffFixtureSource('staff'),callbacks=new Map(),values=new Map(),calls=[];let deferGrant=false,finishGrant;const connectionListeners=new Set();
const mode=new URLSearchParams(location.search).get('mode');
// Several reads share one snapshot (a paged read and a choice list), so every subscriber is kept.
const each=(name,fn)=>{for(const entry of callbacks.get(name)??[])fn(entry);};
const snapshots={...base,connection(onChange){connectionListeners.add(onChange);onChange(true);return()=>connectionListeners.delete(onChange);},watch(name,args,value,error){const entry={value,error};if(!callbacks.has(name))callbacks.set(name,new Set());callbacks.get(name).add(entry);const stop=base.watch(name,args,raw=>{
 values.set(name,raw);
 if(mode==='failed')error(Error('Fictional failure'));
 else if(mode==='denied')value({schemaVersion:1,status:'access_unavailable',reason:'not_permitted'});
 else if(mode==='many'&&name==='fleet:listDevices')value({...raw,devices:Array.from({length:500},(_,i)=>({...raw.devices[0],deviceId:'fictional-device-'+i,label:'Example device '+i}))});
 else if(mode==='empty')value({...raw,devices:[],drivers:[],grants:[]});
 else if(mode==='shift'&&name==='fleet:listDevices'){const ended=Date.now()-10*60000;value({...raw,devices:raw.devices.map(d=>d.deviceId==='demo_device_001'?{...d,activeRun:{...d.activeRun,startShift:{expiresAtMs:ended,withdrawn:false,endableUntilMs:ended+6*3600000}}}
  :d.deviceId==='demo_device_002'?{...d,activeRun:{...d.activeRun,startShift:{expiresAtMs:Date.now()+3600000,withdrawn:true,endableUntilMs:Date.now()+7*3600000}}}:d)});}
 else if(mode==='finishing'&&name==='driverGrants:listForStaff'){const expiresAtMs=Date.now()-10*60000;value({...raw,grants:[{grantId:'demo_grant_finishing',driverUserId:'demo_user_022',deviceId:'demo_device_002',deviceLabel:'Pi in Bus 7',
  routeVersions:[{routeVersionId:'demo_route_version_004',label:'Route 4 Afternoon'}],issuedAtMs:expiresAtMs-8*3600000,expiresAtMs,issuedByName:'Riley Staff',
  finishingTrip:{runId:'demo_run_002',routeLabel:'Route 4 Afternoon',endableUntilMs:expiresAtMs+6*3600000}},...raw.grants]});}
 else if(mode!=='loading')value(raw);
},error);return()=>{callbacks.get(name).delete(entry);stop();};},mutate(name,args){calls.push({name,args});return base.mutate(name,args);},act(name,args){calls.push({name,args});if(deferGrant)return new Promise(resolve=>{finishGrant=()=>resolve(base.act(name,args));});return base.act(name,args);}};
const source=withPagedInventory(snapshots);
window.staffInventoryTest={calls,disconnect(){for(const listener of connectionListeners)listener(false);},deferGrant(){deferGrant=true;},finishGrant(){finishGrant();},deny(){for(const entries of callbacks.values())for(const {value}of entries)value({schemaVersion:1,status:'access_unavailable',reason:'not_permitted'});},
removeSelected(){const name='fleet:listDevices',old=values.get(name);each(name,({value})=>value({...old,devices:old.devices.slice(1)}));},
refresh(){for(const [name,raw]of values)each(name,({value})=>value({...raw}));}};
createRoot(document.getElementById('root')).render(<Shell right={<span>Fictional data</span>}><StaffApp source={source}/></Shell>);
`;
declare global {
  interface Window { staffInventoryTest: {
    calls: { name: string; args: Record<string, unknown> }[];
    deny(): void; removeSelected(): void; refresh(): void; deferGrant(): void; finishGrant(): void; disconnect(): void;
  } }
}
const detail = (page: Page) => page.locator(".staff-inventory-detail");
const panel = (page: Page) => detail(page).locator(".staff-inventory-panel:not([hidden])");
const options = (page: Page) => page.locator(".staff-inventory-options").getByRole("button");
async function capture(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.STAFF_INVENTORY_SCREENSHOTS) {
    mkdirSync(process.env.STAFF_INVENTORY_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: join(process.env.STAFF_INVENTORY_SCREENSHOTS, `${name}.png`), fullPage: true });
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("staff inventory workflows", () => {
  let server: ViteDevServer, browser: Browser, url: string;
  beforeAll(async () => {
    server = await createServer({ root: new URL("../../", import.meta.url).pathname, configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-staff-inventory", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "staff-inventory-test", resolveId: id => id === "/staff-inventory-test.tsx" ? id : undefined,
        load: id => id === "/staff-inventory-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/staff-inventory-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/staff-inventory-test.tsx"></script>'));
        }); } }],
    });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });
  for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) {
    const label = `${width}-${colorScheme}`;
    it(`searches devices and preserves a draft at ${label}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme }); page.setDefaultTimeout(3000);
      try {
        await page.goto(`${url}staff-inventory-test?mode=ready#/staff/devices`);
        await page.getByRole("searchbox", { name: "Search devices", exact: true }).waitFor();
        expect(await options(page).count()).toBe(4);
        await panel(page).getByLabel("Bus name families see").fill("Fictional unsaved bus");
        await options(page).nth(1).focus(); await page.keyboard.press("Enter");
        await page.waitForFunction(() => document.activeElement?.classList.contains("staff-inventory-detail"));
        await capture(page, `device-selected-${label}`);
        await detail(page).getByRole("button", { name: "Back to devices list" }).click();
        await page.waitForFunction(() => document.activeElement?.classList.contains("staff-inventory-list"));
        await options(page).first().click();
        expect(await panel(page).getByLabel("Bus name families see").inputValue()).toBe("Fictional unsaved bus");
        // The server matches any search word, so this shares no word with any device name.
        await page.getByRole("searchbox", { name: "Search devices", exact: true }).fill("zebra");
        await page.getByRole("searchbox", { name: "Search devices", exact: true }).press("Enter");
        await page.getByText('No devices match device name "zebra". Try another name, or show all devices.', { exact: true }).waitFor();
        expect(await options(page).count()).toBe(0);
        expect(await detail(page).getByText(/^Not on this page\. Shown as received at /).isVisible()).toBe(true);
        await capture(page, `device-no-matches-${label}`);
        await page.getByRole("searchbox", { name: "Search devices", exact: true }).fill("bench");
        await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.getByText("Page 1 · 1 match on this page · No more matches returned.", { exact: true }).waitFor();
        expect(await options(page).count()).toBe(1);
        await page.evaluate(() => window.staffInventoryTest.refresh());
        expect(await panel(page).getByLabel("Bus name families see").inputValue()).toBe("Fictional unsaved bus");
        await detail(page).getByRole("button", { name: "Save name", exact: true }).click();
        await detail(page).getByText("Bus name saved.", { exact: true }).waitFor();
        expect((await page.evaluate(() => window.staffInventoryTest.calls)).filter(c => c.name === "fleet:setBusLabel"))
          .toEqual([{ name: "fleet:setBusLabel", args: { deviceId: "demo_device_001", busLabel: "Fictional unsaved bus" } }]);
      } finally { await page.close(); }
    });
    it(`finds a driver by trip and retains a grant draft at ${label}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme }); page.setDefaultTimeout(3000);
      try {
        await page.goto(`${url}staff-inventory-test?mode=ready#/staff/drivers`);
        await page.getByRole("searchbox", { name: "Search drivers", exact: true }).waitFor();
        await panel(page).locator(".issue-grant summary").click();
        await panel(page).locator(".issue-grant").getByLabel("Bus device").selectOption("demo_device_001");
        await panel(page).locator(".issue-grant").getByLabel("Valid for").selectOption("8");
        await panel(page).locator(".issue-grant").getByRole("checkbox").first().check();
        await options(page).nth(1).click();
        await detail(page).getByText("No current grant. Approve a shift on the bus before this driver departs.", { exact: true }).waitFor();
        await capture(page, `driver-no-listed-grant-${label}`);
        await options(page).first().click();
        expect(await panel(page).locator(".issue-grant").getByLabel("Bus device").inputValue()).toBe("demo_device_001");
        expect(await panel(page).locator(".issue-grant").getByLabel("Valid for").inputValue()).toBe("8");
        expect(await panel(page).locator(".issue-grant").getByRole("checkbox").first().isChecked()).toBe(true);
        await page.getByRole("searchbox", { name: "Search drivers", exact: true }).fill("dana");
        await page.getByRole("searchbox", { name: "Search drivers", exact: true }).press("Enter");
        await page.getByText("Page 1 · 1 match on this page · No more matches returned.", { exact: true }).waitFor();
        expect(await options(page).count()).toBe(1);
        expect(await options(page).first().innerText()).toContain("Dana Driver");
        expect(await options(page).first().innerText()).toContain("Bench Pi · until");
        await capture(page, `driver-name-search-${label}`);
        expect(await panel(page).locator(".issue-grant").getByLabel("Bus device").inputValue()).toBe("demo_device_001");
        await capture(page, `driver-grant-draft-${label}`);
        expect(await page.evaluate(() => window.staffInventoryTest.calls)).toEqual([]);
      } finally { await page.close(); }
    });
    it(`finds diagnostic facts without exposing another panel at ${label}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme }); page.setDefaultTimeout(3000);
      try {
        await page.goto(`${url}staff-inventory-test?mode=ready#/staff/diagnostics`);
        await page.getByRole("searchbox", { name: "Search diagnostic devices", exact: true }).fill("demo_device_003");
        expect(await options(page).count()).toBe(1); await options(page).first().click();
        await page.waitForFunction(() => document.activeElement?.classList.contains("staff-inventory-detail"));
        expect(await detail(page).getByRole("heading", { name: "Spare Pi", exact: true }).isVisible()).toBe(true);
        expect(await detail(page).getByRole("heading", { name: /Morning Pi/ }).count()).toBe(0);
        expect(await detail(page).innerText()).toContain("Software");
        await capture(page, `diagnostics-selected-${label}`);
      } finally { await page.close(); }
    });
  }
  it("moves focus to a chosen diagnostic device before the next key press can act", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 844 } }); page.setDefaultTimeout(3000);
    try {
      await page.clock.install();
      await page.goto(`${url}staff-inventory-test?mode=ready#/staff/diagnostics`);
      await options(page).nth(2).waitFor();
      // No further animation frame: anything waiting for one cannot help the keys that follow.
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
      const chosen = options(page).nth(1);
      const name = (await chosen.locator("strong").innerText()).trim();
      await chosen.focus();
      await page.keyboard.press("Enter");
      // Quick keys after choosing act on the chosen device's detail: its first control returns to the list.
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      expect(await chosen.getAttribute("aria-pressed")).toBe("true");
      expect(await options(page).nth(2).getAttribute("aria-pressed")).toBe("false");
      expect(await detail(page).getAttribute("aria-label")).toBe(`Selected: ${name}`);
      expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Diagnostic devices list");
    } finally { await page.close(); }
  });
  it("filters stale active devices without losing their run or selected draft", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}staff-inventory-test?mode=ready#/staff/devices`);
      const filter = page.getByRole("combobox", { name: "Show devices on this page", exact: true });
      await filter.selectOption("unavailable");
      expect(await options(page).count()).toBe(2);
      await options(page).filter({ hasText: "Pi in Bus 7" }).click();
      expect(await panel(page).innerText()).toContain("Not reporting");
      expect(await panel(page).innerText()).toContain("Active run: Route 4 Afternoon");
      await capture(page, "device-not-reporting-active-run");
      await filter.selectOption("running");
      expect(await options(page).count()).toBe(2);
      expect(await options(page).filter({ hasText: "Pi in Bus 7" }).count()).toBe(1);
      await filter.selectOption("revoked");
      expect(await options(page).count()).toBe(1);
      await options(page).first().click();
      expect(await panel(page).innerText()).toContain("Revoked");
      expect(await panel(page).getByRole("button", { name: "Replace credential", exact: true }).count()).toBe(0);
      await capture(page, "device-revoked-filter");
    } finally { await page.close(); }
  });
  it("says whether the bus or only the office can end a trip that outlived its shift", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}staff-inventory-test?mode=shift#/staff/devices`);
      await options(page).filter({ hasText: "Bench Pi" }).click();
      expect(await panel(page).innerText()).toMatch(/Driver shift ended .+\. The driver can still end this trip on the bus until /);
      await capture(page, "device-trip-shift-ended-phone");
      await options(page).filter({ hasText: "Pi in Bus 7" }).click();
      expect(await panel(page).innerText()).toContain("Driver shift withdrawn: the driver can't end this trip on the bus. When it's over, end it here with Cancel run; families then see the trip as cancelled.");
      await capture(page, "device-trip-shift-withdrawn-phone");
      // Disconnected: the cached shift answer may be out of date, so nothing is claimed.
      await options(page).filter({ hasText: "Bench Pi" }).click();
      await page.evaluate(() => window.staffInventoryTest.disconnect());
      await panel(page).getByText(/^Driver shift can't be confirmed/).waitFor();
      expect(await panel(page).innerText()).not.toMatch(/can still end this trip/);
      await capture(page, "device-trip-shift-disconnected-phone");
    } finally { await page.close(); }
  });
  it("keeps an expired shift that can still end its trip listed and revocable", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(3000);
    const confirms: string[] = [];
    page.on("dialog", (dialog) => { confirms.push(dialog.message()); void dialog.accept(); });
    try {
      await page.goto(`${url}staff-inventory-test?mode=finishing#/staff/drivers`);
      const morgan = options(page).filter({ hasText: "Morgan Driver" });
      expect(await morgan.innerText()).toContain("Pi in Bus 7 · shift ended, can still end its trip until");
      await morgan.click();
      // The driver's own grants come from a lookup scoped to that driver.
      await panel(page).getByText(/Can still end its active trip on Route 4 Afternoon until/).waitFor();
      await capture(page, "driver-shift-finishing-trip-phone");
      await panel(page).getByRole("button", { name: "Revoke grant", exact: true }).click();
      await page.waitForFunction(() => window.staffInventoryTest.calls.length === 1);
      expect(confirms).toEqual([expect.stringContaining("revoking also stops it from ending its active trip")]);
      expect(await page.evaluate(() => window.staffInventoryTest.calls[0])).toEqual({ name: "driverGrants:revokeForStaff", args: { grantId: "demo_grant_finishing" } });
    } finally { await page.close(); }
  });
  it("retains a shift approval draft on its named driver across selection", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}staff-inventory-test?mode=ready#/staff/drivers`);
      const shift = () => panel(page).locator(".shift-approval");
      await shift().locator("summary").click();
      await shift().getByLabel("Bus device", { exact: true }).selectOption("demo_device_001");
      await shift().getByLabel("Pairing code", { exact: true }).fill("ABCD234567");
      await shift().getByRole("checkbox").first().check();
      await options(page).nth(1).click();
      expect(await shift().getByLabel("Pairing code", { exact: true }).inputValue()).toBe("");
      await options(page).first().click();
      expect(await shift().getByLabel("Bus device", { exact: true }).inputValue()).toBe("demo_device_001");
      expect(await shift().getByLabel("Pairing code", { exact: true }).inputValue()).toBe("ABCD234567");
      expect(await shift().getByRole("checkbox").first().isChecked()).toBe(true);
      expect(await page.evaluate(() => window.staffInventoryTest.calls)).toEqual([]);
      await capture(page, "driver-shift-retained-phone");
    } finally { await page.close(); }
  });
  it("retains an in-flight grant and its one-time result across driver selection", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}staff-inventory-test?mode=ready#/staff/drivers`);
      await options(page).nth(1).click();
      await panel(page).locator(".issue-grant summary").click();
      await panel(page).locator(".issue-grant").getByLabel("Bus device").selectOption("demo_device_003");
      await panel(page).locator(".issue-grant").getByRole("checkbox").first().check();
      await page.evaluate(() => window.staffInventoryTest.deferGrant());
      await panel(page).getByRole("button", { name: "Issue grant", exact: true }).click();
      await options(page).first().click();
      await options(page).nth(1).click();
      expect(await panel(page).getByRole("button", { name: "Issue grant", exact: true }).isDisabled()).toBe(true);
      await options(page).first().click();
      await page.evaluate(() => window.staffInventoryTest.finishGrant());
      await options(page).nth(1).click();
      const entry = panel(page).getByLabel("Drivers file entry");
      await entry.waitFor(); const original = await entry.inputValue();
      expect(original).toContain("demo_user_022");
      await entry.scrollIntoViewIfNeeded();
      await capture(page, "driver-one-time-result-phone");
      await options(page).first().click();
      expect(await page.getByRole("alert").count()).toBe(0);
      await options(page).nth(1).click();
      expect(await entry.inputValue()).toBe(original);
      expect((await page.evaluate(() => window.staffInventoryTest.calls)).filter(c => c.name === "driverGrants:issueForDriver")).toHaveLength(1);
      await panel(page).getByRole("button", { name: "I've installed it, hide it" }).click();
      expect(await panel(page).getByLabel("Drivers file entry").count()).toBe(0);
    } finally { await page.close(); }
  });
  it("keeps a long paged list and selected detail reachable at narrow width with enlarged text", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}staff-inventory-test?mode=many#/staff/devices`);
      await page.getByRole("searchbox", { name: "Search devices", exact: true }).waitFor();
      await page.addStyleTag({ content: "html { font-size: 200%; }" });
      await page.getByText("Page 1 · 25 devices on this page · More available. Not a total count.", { exact: true }).waitFor();
      expect(await options(page).count()).toBe(25);
      await options(page).last().click();
      await page.waitForFunction(() => document.activeElement?.classList.contains("staff-inventory-detail"));
      const chosen = (await options(page).last().locator("strong").innerText()).trim();
      expect(await detail(page).getByRole("heading", { name: chosen }).isVisible()).toBe(true);
      await capture(page, "device-large-text-long-list");
      await detail(page).getByRole("button", { name: "Back to devices list" }).click();
      await page.waitForFunction(() => document.activeElement?.classList.contains("staff-inventory-list"));
      await page.getByRole("searchbox", { name: "Search devices", exact: true }).fill("499");
      await page.getByRole("searchbox", { name: "Search devices", exact: true }).press("Enter");
      await page.getByText("Page 1 · 1 match on this page · No more matches returned.", { exact: true }).waitFor();
      expect(await options(page).first().innerText()).toContain("Example device 499");
    } finally { await page.close(); }
  });
  it("keeps a selection a live update removed from the page, opens no other, and clears protected details on denial", async () => {
    const page = await browser.newPage(); page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}staff-inventory-test?mode=ready#/staff/devices`);
      await page.getByRole("searchbox", { name: "Search devices", exact: true }).waitFor();
      await panel(page).getByLabel("Bus name families see").fill("Fictional unsaved bus");
      await page.evaluate(() => window.staffInventoryTest.removeSelected());
      await detail(page).getByText(/^Not on this page\. Shown as received at /).waitFor();
      expect(await options(page).filter({ hasText: "Bench Pi" }).count()).toBe(0);
      expect(await page.locator(".staff-inventory-options [aria-pressed=true]").count()).toBe(0);
      expect(await panel(page).getByLabel("Bus name families see").inputValue()).toBe("Fictional unsaved bus");
      await options(page).filter({ hasText: "Pi in Bus 7" }).click();
      await detail(page).getByRole("button", { name: "Save name", exact: true }).waitFor();
      await page.evaluate(() => window.staffInventoryTest.deny());
      await page.getByRole("heading", { name: "Staff access needed", exact: true }).first().waitFor();
      expect(await page.locator(".staff-inventory").count()).toBe(0);
      expect(await page.getByLabel("Bus name families see").count()).toBe(0);
    } finally { await page.close(); }
  });
  it("distinguishes loading, failure, denial and empty inventory", async () => {
    const page = await browser.newPage(); page.setDefaultTimeout(3000);
    try {
      for (const mode of ["loading", "failed", "denied", "empty"]) {
        await page.goto(`${url}staff-inventory-test?mode=${mode}#/staff/devices`);
        const target = mode === "loading" ? "Loading devices…" : mode === "failed" ? "Something went wrong" : mode === "denied" ? "Staff access needed" : "No devices are enrolled yet.";
        await page.getByText(target, { exact: true }).first().waitFor();
        expect(await options(page).count()).toBe(0);
        expect(await panel(page).count()).toBe(0);
        const retry = await page.getByRole("button", { name: "Retry", exact: true }).count();
        const inventory = await page.locator(".staff-inventory").count();
        expect({ mode, retry, inventory }).toEqual({ mode, retry: mode === "failed" ? 1 : 0, inventory: mode === "denied" ? 0 : 1 });
      }
    } finally { await page.close(); }
  });
});
