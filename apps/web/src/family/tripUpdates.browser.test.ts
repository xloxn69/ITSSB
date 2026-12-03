import { mkdir } from "node:fs/promises";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {FamilyApp} from '/src/family/FamilyApp.tsx';
import {familyFlowSource} from '/src/dev/familyFlowFixtures.ts';
import {TrackPage} from '/src/family/TrackPage.tsx';
import {TrackStore} from '/src/tracking/store.ts';
import {fixtureSource} from '/src/dev/fixtureSource.ts';
import {installStyles} from '/src/styles.ts';
installStyles();
const base=fixtureSource('two-students'), commands=[], saved=new Map();
let inboxError, trackingError, assignmentsEmit, snapshot, hold=false;
const ids=['demo_assignment_001','demo_assignment_002'];
const updates=ids.flatMap((assignmentId,index)=>['trip_cancelled','replacement_started'].map((type,n)=>({
 alertId:'update_'+index+'_'+n,type,assignmentId,runId:'earlier_'+n,
 createdAtMs:Date.UTC(2026,10,25+index,12,n),serviceDate:'2026-11-'+(25+index),serviceTimezone:'America/New_York'
})));
const envelope=preference=>({schemaVersion:1,status:'ready',serverNowMs:Date.now(),preference});
const source={...base,
 assignments(emit,error){assignmentsEmit=emit;trackingError=error;if(hold)return ()=>{};
  return base.assignments(raw=>{snapshot=raw;emit(raw);},error);},
 alerts(emit,error){inboxError=error;emit({schemaVersion:1,status:'ready',serverNowMs:Date.now(),alerts:[],tripUpdates:updates});return ()=>{};},
 preference(id,emit){emit(envelope(saved.get(id)||{assignmentId:id,approachingEnabled:false,approachingMinutes:5,tripUpdatesEnabled:false,updatedAtMs:null}));return ()=>{};},
 async setPreference(command){
  commands.push({...command});
  if(!saved.has(command.assignmentId)){
   saved.set(command.assignmentId,{assignmentId:command.assignmentId,approachingEnabled:command.approachingEnabled,
    approachingMinutes:command.approachingMinutes,tripUpdatesEnabled:command.tripUpdatesEnabled,updatedAtMs:100});
   throw new Error('committed, acknowledgment lost');
  }
  const first=commands.find(c=>c.assignmentId===command.assignmentId);
  if(JSON.stringify(first)!==JSON.stringify(command))return {schemaVersion:1,status:'invalid',message:'different command'};
  return {...envelope(saved.get(command.assignmentId)),status:'saved'};
 }
};
window.tripUpdateTest={commands, failInbox(){inboxError(new Error('inbox terminated'));},
 failTracking(){hold=true;trackingError(new Error('tracking terminated'));},
 resume(){hold=false;assignmentsEmit(snapshot);}};
const store=new TrackStore(source);
createRoot(document.getElementById('root')).render(<FamilyApp source={familyFlowSource('default')} track={<TrackPage store={store} onSignIn={()=>{}}/>}/>);
`;

declare global {
  interface Window {
    tripUpdateTest: {
      commands: { requestId: string; assignmentId: string; tripUpdatesEnabled?: boolean;
        approachingEnabled: boolean; approachingMinutes: number }[];
      failInbox(): void;
      failTracking(): void;
      resume(): void;
    };
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("family trip-update controls", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-trip-update-tests",
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "trip-update-test",
        resolveId: id => id === "/trip-update-test.tsx" ? id : undefined,
        load: id => id === "/trip-update-test.tsx" ? harness : undefined,
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/trip-update-test?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(await vite.transformIndexHtml(req.url,
              '<div id="root"></div><script type="module" src="/trip-update-test.tsx"></script>'));
          });
        },
      }],
    });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function open(theme: "light" | "dark", scale = 1): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: theme });
    page.setDefaultTimeout(5_000);
    await page.goto(`${url}trip-update-test?`);
    await page.getByRole("link", { name: "Alert settings", exact: true }).waitFor();
    await page.evaluate(factor => { document.documentElement.style.fontSize = `${factor * 100}%`; }, scale);
    return page;
  }
  async function capture(page: Page, name: string) {
    const out = process.env.TRIP_UPDATE_SCREENSHOTS;
    if (!out) return;
    await mkdir(out, { recursive: true });
    await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  }

  for (const theme of ["light", "dark"] as const) {
    for (const scale of [1, 2]) {
      it(`keeps dated facts separate from current trip in ${theme}, ${scale}x text`, async () => {
        const page = await open(theme, scale);
        try {
          await page.getByRole("link", { name: "Alert settings", exact: true }).click();
          await page.getByText("the web does not send phone notifications", { exact: false }).waitFor();
          await page.getByRole("link", { name: "Back to Track", exact: true }).click();
          const alerts = page.getByRole("region", { name: "Alerts", exact: true });
          const summaries = alerts.locator("summary");
          await summaries.first().waitFor();
          expect(await summaries.count()).toBe(2);
          const row = alerts.locator("details").filter({ has: page.getByText("Trip cancelled", { exact: true }) });
          await row.locator("summary").click();
          expect(await row.innerText()).toContain("Service date 2026-11-25");
          expect(await row.innerText()).toContain("Earlier trip update");
          expect(await row.innerText()).not.toContain("Estimated arrival");
          expect(await row.innerText()).toContain("America/New_York");
          await capture(page, `${theme}-${scale}x-cancelled`);
          await row.getByRole("button", { name: "View current trip" }).click();
          expect(await page.locator("#current-trip").evaluate(el => el === document.activeElement)).toBe(true);
          await page.getByRole("button", { name: "Jordan Example", exact: true }).click();
          await summaries.first().waitFor();
          expect(await summaries.count()).toBe(2);
          expect(await page.locator("#current-trip").innerText()).toContain("Jordan Example");
          const replacement = alerts.locator("details").filter({ has: page.getByText("Replacement trip started", { exact: true }) });
          await replacement.locator("summary").click();
          expect(await replacement.innerText()).not.toContain("Estimated arrival");
          expect(await alerts.innerText()).toContain("Service date 2026-11-26");
          expect(await alerts.innerText()).not.toContain("Service date 2026-11-25");
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
          await capture(page, `${theme}-${scale}x-replacement`);
        } finally { await page.close(); }
      });
    }
    it(`retains exact operational choice across tracking restart and child switching in ${theme}`, async () => {
      const page = await open(theme);
      try {
        await page.getByRole("link", { name: "Alert settings", exact: true }).click();
        const toggle = page.getByRole("checkbox", { name: "Phone alerts for cancellations and replacement starts" });
        const approaching = page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" });
        await toggle.click();
        await page.getByRole("button", { name: "Retry save" }).waitFor();
        expect(await toggle.isDisabled()).toBe(true);
        expect(await approaching.isDisabled()).toBe(true);
        expect(await page.getByText("Trip updates requested: On.", { exact: false }).innerText()).toContain("Last confirmed: Off.");
        await capture(page, `${theme}-pending`);
        const first = await page.evaluate(() => window.tripUpdateTest.commands[0]);
        expect(first).toMatchObject({ tripUpdatesEnabled: true, approachingEnabled: false, approachingMinutes: 5 });
        await page.evaluate(() => window.tripUpdateTest.failTracking());
        await page.getByRole("button", { name: "Try again", exact: true }).click();
        await page.getByText("Finding your bus…").waitFor();
        await page.evaluate(() => window.tripUpdateTest.resume());
        await page.getByRole("button", { name: "Retry save" }).waitFor();
        await page.getByRole("button", { name: "Jordan Example", exact: true }).click();
        await toggle.waitFor();
        expect(await toggle.isDisabled()).toBe(false);
        expect(await toggle.isChecked()).toBe(false);
        await page.getByRole("button", { name: "Sam Example", exact: true }).click();
        await page.getByRole("button", { name: "Retry save" }).click();
        await page.waitForFunction(() => window.tripUpdateTest.commands.length === 2);
        const commands = await page.evaluate(() => window.tripUpdateTest.commands);
        expect(commands[1]).toEqual(first);
        await toggle.and(page.locator("input:enabled")).waitFor();
        expect(await toggle.isChecked()).toBe(true);
        expect(await approaching.isChecked()).toBe(false);
        expect(await page.getByRole("button", { name: "Retry save" }).count()).toBe(0);
        await capture(page, `${theme}-confirmed`);
      } finally { await page.close(); }
    });
  }
});
