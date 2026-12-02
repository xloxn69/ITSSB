import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import comparison from "../../../../packages/contracts/fixtures/routeReview.comparison.json";

const harness = `
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {StaffApp} from '/src/staff/StaffApp.tsx';
import {installStyles} from '/src/styles.ts';
const comparison=${JSON.stringify(comparison)};
installStyles();
const path=[{latitude:34.1,longitude:-83.98},{latitude:34.1005,longitude:-83.9795},{latitude:34.101,longitude:-83.979}];
const make=(id)=>({draftId:id,routeId:'fictional-route',label:'Fictional '+id,direction:'to_school',status:'submitted',submittedAtMs:1795609085000,pointCount:3,stopCount:2,reviewedAtMs:null,reviewerName:null,decisionReason:null,approvedVersionId:null,
 path,gapBeforeIndexes:[2],stops:[{...path[0],sequence:0,label:'Fictional west corner',instructions:null},{...path[2],sequence:1,label:'Fictional east corner',instructions:'Check the road side'}],checks:[{code:'gap_in_recording',severity:'warning',message:'GPS was lost; check the road.'}],...comparison});
const values={A:make('A'),B:make('B')};const listeners=new Set();const calls=[];const pending=[];
const source={serverTime:async()=>Date.now(),watch(name,args,onValue){const emit=()=>onValue(name==='routeMigrations:plan' ? {schemaVersion:1,status:'not_applicable',serverNowMs:Date.now(),reason:'no_assignments'} : {schemaVersion:1,status:'ready',serverNowMs:Date.now(),draft:values[args.draftId]});listeners.add(emit);emit();return()=>listeners.delete(emit);},
 mutate(name,args){calls.push({name,args:{...args}});return new Promise((resolve,reject)=>pending.push({resolve,reject}));},act:async()=>{throw Error('Unexpected action');}};
const root=createRoot(document.getElementById('root'));
window.reviewTest={calls,async lose(){await act(async()=>pending[0].reject(Error('Lost acknowledgement')));},async navigate(){await act(async()=>{location.hash='#/staff/review/B';window.dispatchEvent(new HashChangeEvent('hashchange'));});}};
location.hash='#/staff/review/A';
root.render(<main className="shell"><StaffApp source={source}/></main>);
`;

declare global {
  interface Window { reviewTest: {
    calls: { name: string; args: { draftId: string; reason?: string } }[];
    lose(): Promise<void>;
    navigate(): Promise<void>;
  } }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("mounted geographic route review", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "route-review-test", resolveId: id => id === "/route-review-test.tsx" ? id : undefined,
        load: id => id === "/route-review-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (req.url !== "/route-review-test") return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/route-review-test.tsx"></script>'));
        }); } }],
    });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function withPage(test: (page: Page, tiles: string[]) => Promise<void>, fail = false) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    const tiles: string[] = [];
    await page.route("https://tile.openstreetmap.org/**", route => {
      tiles.push(route.request().url());
      return fail ? route.abort() : route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e9e8e4"/><path d="M0 100H256M90 0V256" stroke="white" stroke-width="20"/><text x="5" y="95">Fictional road tile</text></svg>' });
    });
    page.on("dialog", d => void d.accept());
    try { await page.goto(`${url}route-review-test`); await page.getByRole("heading", { name: "Fictional A", exact: true }).waitFor(); await test(page, tiles); }
    finally { await page.close(); }
  }

  it("keeps external tiles opt-in and exposes the same missing-GPS endpoints in text", () => withPage(async (page, tiles) => {
    await page.getByText("Schematic · relative shape", { exact: false }).waitFor();
    expect(tiles).toEqual([]);
    await page.getByRole("button", { name: "Focus GPS gap 1", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByText("Focused: GPS gap 1", { exact: true }).waitFor();
    expect(await page.getByText("Missing GPS between 34.10050, -83.97950 and 34.10100, -83.97900.", { exact: false }).count()).toBe(1);
    expect(await page.locator(".route-line.gap").count()).toBe(1);
    expect(await page.locator(".review-focus-pin").count()).toBe(2);
  }));

  it("loads geographic tiles and focuses a keyboard-selected stop at its actual coordinate", () => withPage(async (page, tiles) => {
    await page.getByRole("button", { name: "Load street map", exact: true }).click();
    await page.getByText("Street background loaded.", { exact: false }).waitFor();
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.every(u => /^https:\/\/tile.openstreetmap.org\/\d+\/\d+\/\d+\.png$/.test(u))).toBe(true);
    await page.getByRole("button", { name: "Focus stop 2: Fictional east corner", exact: true }).focus();
    await page.keyboard.press("Enter");
    const map = await page.locator(".review-street-map").boundingBox();
    const stop = await page.locator(".review-stop-marker").filter({ hasText: "2" }).boundingBox();
    expect(map).not.toBeNull(); expect(stop).not.toBeNull();
    expect(Math.abs(stop!.x + stop!.width / 2 - map!.x - map!.width / 2)).toBeLessThan(4);
    expect(Math.abs(stop!.y + stop!.height / 2 - map!.y - map!.height / 2)).toBeLessThan(4);
    const number = await page.locator(".review-stop-marker").filter({ hasText: "2" }).evaluate(marker => {
      const range = document.createRange(); range.selectNodeContents(marker);
      const rect = range.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    expect(Math.abs(number.x + number.width / 2 - stop!.x - stop!.width / 2)).toBeLessThan(4);
    expect(Math.abs(number.y + number.height / 2 - stop!.y - stop!.height / 2)).toBeLessThan(4);
    expect(await page.locator(".review-gap-line").count()).toBe(1);
  }));

  it("keeps numbered map pins centered when the real app loads staff styles lazily", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await page.route("https://tile.openstreetmap.org/**", route => route.abort());
      await page.goto(`${url}?fixture=staff#/staff/review/demo_draft_009`);
      await page.getByRole("button", { name: "Load street map", exact: true }).click();
      await page.getByText("Street background incomplete or unavailable.", { exact: false }).waitFor();
      const pin = page.locator(".review-stop-marker").filter({ hasText: "2" });
      const box = await pin.boundingBox();
      const number = await pin.evaluate(marker => {
        const range = document.createRange(); range.selectNodeContents(marker);
        const rect = range.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      });
      expect(box).not.toBeNull();
      expect(Math.abs(number.x + number.width / 2 - box!.x - box!.width / 2)).toBeLessThan(4);
      expect(Math.abs(number.y + number.height / 2 - box!.y - box!.height / 2)).toBeLessThan(4);
    } finally { await page.close(); }
  });

  it("shows approved comparison separately without replacing the recorded GPS gap", () => withPage(async page => {
    await page.getByRole("checkbox", { name: "Compare current approved", exact: false }).check();
    expect(await page.locator(".review-approved-line").count()).toBe(1);
    expect(await page.locator(".route-line.gap").count()).toBe(1);
    await page.getByText("Current approved stops", { exact: true }).click();
    expect(await page.getByText("Stop 1 · Fictional Corner", { exact: false }).count()).toBe(1);
    expect(await page.evaluate(() => window.reviewTest.calls)).toEqual([]);
  }));

  it("keeps road failure explicit and leaves the schematic, focus and decision usable", () => withPage(async page => {
    await page.getByRole("button", { name: "Load street map", exact: true }).click();
    await page.getByText("Street background incomplete or unavailable.", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Schematic", exact: true }).click();
    expect(await page.locator(".route-map").count()).toBe(1);
    expect(await page.locator(".review-street-map").count()).toBe(0);
    expect(await page.getByRole("button", { name: "Focus GPS gap 1", exact: true }).isEnabled()).toBe(true);
  }, true));

  it("requires a warning note then retries the identical decision after a lost response", () => withPage(async page => {
    const approve = page.getByRole("button", { name: "Approve this route", exact: true });
    expect(await approve.isDisabled()).toBe(true);
    const note = page.getByLabel("Reason for approving", { exact: false });
    await note.fill("Checked the fictional missing road with the driver.");
    await approve.click();
    await page.waitForFunction(() => window.reviewTest.calls.length === 1);
    await page.evaluate(() => window.reviewTest.lose());
    expect(await note.isDisabled()).toBe(true);
    expect(await page.getByLabel("Reason for rejecting", { exact: true }).isDisabled()).toBe(true);
    await page.getByRole("button", { name: "Retry the same decision", exact: true }).click();
    await page.waitForFunction(() => window.reviewTest.calls.length === 2);
    const calls = await page.evaluate(() => window.reviewTest.calls);
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[1]?.args).toEqual({ draftId: "A", reason: "Checked the fictional missing road with the driver." });
  }));

  it("clears the old draft's note and external map when navigating to another draft", () => withPage(async page => {
    await page.getByLabel("Reason for approving", { exact: false }).fill("Only for draft A");
    await page.getByRole("button", { name: "Load street map", exact: true }).click();
    await page.evaluate(() => window.reviewTest.navigate());
    await page.getByRole("heading", { name: "Fictional B", exact: true }).waitFor();
    expect(await page.getByLabel("Reason for approving", { exact: false }).inputValue()).toBe("");
    expect(await page.locator(".review-street-map").count()).toBe(0);
    expect(await page.evaluate(() => window.reviewTest.calls)).toEqual([]);
  }));
});
