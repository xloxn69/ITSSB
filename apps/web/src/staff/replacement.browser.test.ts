import { chromium, type Browser, type Page } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

const harness = `
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {StaffApp} from '/src/staff/StaffApp.tsx';
import {installStyles} from '/src/styles.ts';
import {withPagedInventory} from '/src/dev/pagedInventoryFixtures.ts';
installStyles();
const now=Date.now();
const devices=[
 {deviceId:'bus_original',label:'Example bus',busLabel:'Bus 12',revoked:false,activeRun:{runId:'run_original',routeLabel:'Example Oak',startedAtMs:now-600000},lastContactAtMs:now-1000},
 {deviceId:'bus_spare',label:'Example spare',busLabel:'Bus 30',revoked:false,activeRun:null,lastContactAtMs:null}
];
const listeners=new Set(), calls=[];
let mode='ok';
const source={
 serverTime:async()=>Date.now(),
 watch(name,args,onValue){const emit=()=>onValue({schemaVersion:1,status:'ready',serverNowMs:Date.now(),...(name==='fleet:listDevices'?{devices}:{windows:[]})});listeners.add(emit);emit();return()=>listeners.delete(emit);},
 async mutate(name,args){calls.push({name,...args});if(mode==='lost')throw Error('Lost answer');return {schemaVersion:1,status:mode==='ok'?'ok':'refused',serverNowMs:Date.now(),code:'device_busy',message:'The selected bus started another trip.'};},
 async act(){throw Error('Unexpected action');}
};
window.replacementTest={calls,
 async change(change){globalThis.IS_REACT_ACT_ENVIRONMENT=true;try{await act(async()=>{
  if(change==='run')devices[0].activeRun={...devices[0].activeRun,runId:'run_next'};
  if(change==='busy')devices[1].activeRun={runId:'other_trip',routeLabel:'Example Pine',startedAtMs:Date.now()};
  if(change==='stale')devices[1].lastContactAtMs=Date.now()-600000;
  if(change==='fresh')devices[1].lastContactAtMs=Date.now();
  if(change==='lost'||change==='refused')mode=change;
  for(const emit of listeners)emit();
 });}finally{globalThis.IS_REACT_ACT_ENVIRONMENT=false;}}
};
location.hash='#/staff/devices';
createRoot(document.getElementById('root')).render(<main className="shell"><StaffApp source={withPagedInventory(source)}/></main>);
`;

declare global {
  interface Window {
    replacementTest: { calls: { name: string; runId: string; replacementDeviceId: string; reason: string }[]; change(value: string): Promise<void> };
  }
}

const arrange = (page: Page) => page.locator(".run-actions").getByRole("button", { name: /replacement$/i });
async function capture(page: Page, name: string) {
  const out = process.env.REPLACEMENT_SCREENSHOTS;
  if (!out) return;
  mkdirSync(out, { recursive: true });
  for (const [width, device] of [[390, "phone"], [1280, "desktop"]] as const) for (const colorScheme of ["light", "dark"] as const) {
    await page.setViewportSize({ width, height: 844 }); await page.emulateMedia({ colorScheme });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: join(out, `${name}-${device}-${colorScheme}.png`), fullPage: true });
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("mounted replacement arrangement", () => {
  let server: ViteDevServer, browser: Browser, url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-replacement-test", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "replacement-test", resolveId: id => id === "/replacement-test.tsx" ? id : undefined,
        load: id => id === "/replacement-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (req.url !== "/replacement-test") return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/replacement-test.tsx"></script>'));
        }); } }],
    });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });
  async function withPage(test: (page: Page) => Promise<void>) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(4000);
    try {
      await page.goto(`${url}replacement-test`);
      await page.locator(".run-actions summary").click();
      await page.getByLabel("Reason (staff and drivers see it)").fill("Mechanical problem at Example Oak.");
      await page.locator(".run-actions").getByRole("combobox").selectOption("bus_spare");
      await test(page);
    } finally { await page.close(); }
  }
  it("clears the previous trip's replacement draft when a new run appears", () => withPage(async page => {
    await page.evaluate(() => window.replacementTest.change("run"));
    await page.locator(".run-actions summary").click();
    expect(await page.getByLabel("Reason (staff and drivers see it)").inputValue()).toBe("");
    expect(await page.locator(".run-actions").getByRole("combobox").inputValue()).toBe("");
    expect(await arrange(page).isDisabled()).toBe(true);
    expect(await page.evaluate(() => window.replacementTest.calls)).toEqual([]);
  }));
  it("blocks a selected spare that becomes busy before confirmation", () => withPage(async page => {
    await page.evaluate(() => window.replacementTest.change("busy"));
    expect(await arrange(page).isDisabled()).toBe(true);
    expect(await page.evaluate(() => window.replacementTest.calls)).toEqual([]);
    await capture(page, "spare-no-longer-free");
  }));
  it("keeps cancellation and planned selection separate from a real trip start", () => withPage(async page => {
    await capture(page, "selected-unknown");
    await page.evaluate(() => window.replacementTest.change("stale")); await capture(page, "selected-stale");
    await page.evaluate(() => window.replacementTest.change("fresh")); await capture(page, "selected-contact");
    page.once("dialog", dialog => dialog.dismiss()); await arrange(page).click();
    expect(await page.evaluate(() => window.replacementTest.calls)).toEqual([]);
    page.once("dialog", dialog => dialog.accept()); await arrange(page).click();
    await page.locator(".run-actions [role=status]").waitFor();
    expect(await page.evaluate(() => window.replacementTest.calls)).toEqual([{name:"runOps:replaceDevice",runId:"run_original",replacementDeviceId:"bus_spare",reason:"Mechanical problem at Example Oak."}]);
    await capture(page, "plan-saved");
  }));
  it("keeps refusal and a lost answer visible without claiming a start", () => withPage(async page => {
    await page.evaluate(() => window.replacementTest.change("refused"));
    page.once("dialog", dialog => dialog.accept()); await arrange(page).click();
    await page.getByRole("status").filter({ hasText: "The selected bus started another trip." }).waitFor(); await capture(page, "plan-refused");
    await page.evaluate(() => window.replacementTest.change("lost"));
    page.once("dialog", dialog => dialog.accept()); await arrange(page).click();
    await page.getByRole("status").filter({ hasText: "No answer from the server." }).waitFor(); await capture(page, "plan-unconfirmed");
    expect((await page.evaluate(() => window.replacementTest.calls)).every(call => call.name === "runOps:replaceDevice")).toBe(true);
  }));
});
