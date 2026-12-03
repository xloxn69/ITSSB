import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Actual mounted family pages and store. Every identity, route and subscription is fictional.
const harness = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { FamilyApp } from '/src/family/FamilyApp.tsx';
import { TrackPage } from '/src/family/TrackPage.tsx';
import { TrackStore } from '/src/tracking/store.ts';
import { fixtureSource } from '/src/dev/fixtureSource.ts';
import { familyFlowSource } from '/src/dev/familyFlowFixtures.ts';
import { myRunReady, myRouteReady } from '@itssb/contracts/fixtures';
import { installStyles } from '/src/styles.ts';
installStyles();
const params=new URLSearchParams(location.search);
const first={assignmentId:'am',studentId:'one',direction:'to_school',relationship:'guardian',studentDisplayName:'Sam Fictional',routeLabel:'Route 17',stopLabel:'Oak'};
const all=[first,{...first,assignmentId:'pm',direction:'from_school',routeLabel:'Route 4'},
  {...first,assignmentId:'sibling',studentId:'two'}];
let current=params.has('single')?all.slice(0,2):all;
if(params.has('legacy'))current=current.map(({studentId,direction,...assignment})=>assignment);
let emitAssignments;
const source={...fixtureSource('live'),
 assignments(emit){emitAssignments=emit;emit({schemaVersion:1,status:'ready',serverNowMs:Date.now(),assignments:current});return()=>{};},
 route(id,emit){const a=all.find(a=>a.assignmentId===id);emit({...myRouteReady,assignmentId:id,routeLabel:a.routeLabel,assignedStop:{...myRouteReady.assignedStop,instructions:params.has('legacy')?undefined:(id==='pm'?'South gate for the homeward trip':'North corner beside the fictional library')},serverNowMs:Date.now()});return()=>{};},
 run(id,emit){emit({...myRunReady,assignmentId:id,serverNowMs:Date.now(),run:{...myRunReady.run,runId:'run-'+id}});return()=>{};},
 alerts(emit){emit({schemaVersion:1,status:'ready',serverNowMs:Date.now(),alerts:[]});return()=>{};},
};
const store=new TrackStore(source);
window.tripContextTest={selected:()=>store.selectedAssignmentId,
 removeSelected(){current=current.filter(a=>a.assignmentId!==store.selectedAssignmentId);emitAssignments({schemaVersion:1,status:'ready',serverNowMs:Date.now(),assignments:current});},
 replay(){emitAssignments({schemaVersion:1,status:'ready',serverNowMs:Date.now(),assignments:current});},
};
createRoot(document.getElementById('root')).render(<main className="shell"><FamilyApp source={familyFlowSource('default')}
 track={<TrackPage store={store} onSignIn={()=>{}}/>}/></main>);
`;

declare global { interface Window { tripContextTest: { selected(): string | null; removeSelected(): void; replay(): void } } }

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("child and trip selection", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-family-trip-context",
      optimizeDeps: { noDiscovery: true, include: ["react", "react-dom/client", "react/jsx-dev-runtime", "convex/server"] },
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "trip-context-test", resolveId: id => id === "/trip-context-test.tsx" ? id : undefined,
        load: id => id === "/trip-context-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/trip-context-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/trip-context-test.tsx"></script>'));
        }); } }] });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  it("shows the school's labels on the mounted family child chooser", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await page.goto(url + "?fixture=school-family-labels");
      const chooser = page.getByRole("group", { name: "Choose a child" });
      await chooser.getByRole("button", { name: "Sam Example · Sam A", exact: true }).waitFor();
      await chooser.getByRole("button", { name: "Sam Example · Sam B", exact: true }).press("Enter");
      await page.getByRole("heading", { name: "Sam Example · Sam B", exact: true }).waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    } finally { await page.close(); }
  });

  for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) {
    it(`approved stop guidance follows the selected direction at ${width} ${colorScheme}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme });
      page.setDefaultTimeout(3000);
      try {
        await page.goto(`${url}trip-context-test?single=1`);
        const details = page.locator("details").filter({ has: page.getByText("My route and stop", { exact: true }) });
        await details.locator(":scope > summary").press("Enter");
        await details.getByText("North corner beside the fictional library", { exact: true }).waitFor();
        expect(await details.getByText("Pickup stop", { exact: true }).count()).toBe(1);
        if (process.env.STOP_GUIDANCE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.STOP_GUIDANCE_SCREENSHOT_DIR}/pickup-${width}-${colorScheme}.png`, fullPage: true });
        await page.getByRole("button", { name: "From school · Route 4 · Oak", exact: true }).press("Enter");
        await details.getByText("South gate for the homeward trip", { exact: true }).waitFor();
        expect(await details.getByText("North corner beside the fictional library", { exact: true }).count()).toBe(0);
        expect(await details.getByText("Drop-off stop", { exact: true }).count()).toBe(1);
        await details.getByText("Ask the school about this stop", { exact: true }).press("Enter");
        const help = details.getByRole("link", { name: "Contact your school's office", exact: true });
        await help.waitFor();
        expect(await help.getAttribute("href")).toBe("#/help");
        if (process.env.STOP_GUIDANCE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.STOP_GUIDANCE_SCREENSHOT_DIR}/dropoff-${width}-${colorScheme}.png`, fullPage: true });
        await page.evaluate(() => window.tripContextTest.removeSelected());
        await page.getByRole("heading", { name: "Trip no longer available", exact: true }).waitFor();
        expect(await page.getByText("South gate for the homeward trip", { exact: true }).count()).toBe(0);
      } finally { await page.close(); }
    });
    it(`one child chooses two trips and keeps context after a task at ${width} ${colorScheme}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme });
      page.setDefaultTimeout(3000);
      try {
        await page.goto(`${url}trip-context-test?single=1`);
        const trips = page.getByRole("group", { name: "Choose a trip for Sam Fictional", exact: true });
        await trips.waitFor();
        expect(await page.getByRole("group", { name: "Choose a child", exact: true }).count()).toBe(0);
        expect(await trips.getByRole("button").count()).toBe(2);
        await trips.getByRole("button", { name: "From school · Route 4 · Oak", exact: true }).click();
        await page.getByRole("link", { name: "Link a student", exact: true }).click();
        await page.getByRole("link", { name: "Track", exact: true }).click();
        expect(await page.evaluate(() => window.tripContextTest.selected())).toBe("pm");
        expect(await trips.getByRole("button", { name: "From school · Route 4 · Oak", exact: true }).getAttribute("aria-pressed")).toBe("true");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      } finally { await page.close(); }
    });

    it(`same-name children stay distinct and a removed trip needs a deliberate choice at ${width} ${colorScheme}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme });
      page.setDefaultTimeout(3000);
      try {
        await page.goto(`${url}trip-context-test?children=1`);
        const children = page.getByRole("group", { name: "Choose a child", exact: true });
        await children.waitFor();
        expect(await children.getByRole("button").allTextContents()).toEqual([
          "Sam Fictional · School record 1", "Sam Fictional · School record 2",
        ]);
        await children.getByRole("button", { name: "Sam Fictional · School record 2", exact: true }).click();
        expect(await page.evaluate(() => window.tripContextTest.selected())).toBe("sibling");
        await page.evaluate(() => window.tripContextTest.removeSelected());
        await page.getByRole("heading", { name: "Trip no longer available", exact: true }).waitFor();
        await page.evaluate(() => window.tripContextTest.replay());
        expect(await page.evaluate(() => window.tripContextTest.selected())).toBeNull();
        expect(await page.getByText("Sam Fictional · School record 2", { exact: true }).count()).toBe(0);
        await page.getByRole("button", { name: "Show my current trips", exact: true }).click();
        await page.getByRole("group", { name: "Choose a trip for Sam Fictional", exact: true }).waitFor();
        expect(await page.evaluate(() => window.tripContextTest.selected())).toBe("am");
      } finally { await page.close(); }
    });
  }

  it("keeps stop guidance and school help usable with larger text", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}trip-context-test?single=1`);
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      const details = page.locator("details").filter({ has: page.getByText("My route and stop", { exact: true }) });
      await details.locator(":scope > summary").click();
      await details.getByText("North corner beside the fictional library", { exact: true }).waitFor();
      await details.getByText("Ask the school about this stop", { exact: true }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await details.getByRole("link", { name: "Walking directions in Google Maps", exact: true }).getAttribute("href")).toContain("travelmode=walking");
      if (process.env.STOP_GUIDANCE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.STOP_GUIDANCE_SCREENSHOT_DIR}/guidance-large-text.png`, fullPage: true });
    } finally { await page.close(); }
  });

  it("keeps legacy stop direction unknown and gives an honest missing-guidance state", async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}trip-context-test?legacy=1&single=1`);
      const details = page.locator("details").filter({ has: page.getByText("My route and stop", { exact: true }) });
      await details.locator(":scope > summary").click();
      await details.getByText("Assigned stop", { exact: true }).waitFor();
      await details.getByText("No stop instructions from the school yet.", { exact: true }).waitFor();
      if (process.env.STOP_GUIDANCE_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.STOP_GUIDANCE_SCREENSHOT_DIR}/legacy-missing-guidance.png`, fullPage: true });
      expect(await details.getByText(/^(Pickup|Drop-off) stop$/).count()).toBe(0);
    } finally { await page.close(); }
  });
});
