import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Real family page/presentation/Leaflet, fictional subscriptions and bounded tile responses.
const harness = `
import React from 'react';import {createRoot} from 'react-dom/client';
import {TrackPage} from '/src/family/TrackPage.tsx';import {TrackStore} from '/src/tracking/store.ts';
import {FamilyTrackingVisibility} from '/src/family/FamilyTrackingVisibility.ts';
import {fixtureSource} from '/src/dev/fixtureSource.ts';import {installStyles} from '/src/styles.ts';
installStyles();const initial=fixtureSource('live');let emitRun,rawRun,assignmentError,emitRoute,rawRoute,holdRoute=false;const connections=new Set();
const source={...initial,connection(emit){connections.add(emit);emit(true);return()=>connections.delete(emit);},assignments(emit,error){assignmentError=error;return initial.assignments(emit,error);},
 route(id,emit,error){emitRoute=emit;if(holdRoute)return()=>{};
  return initial.route(id,raw=>{rawRoute=raw;emit(raw);},error);},
 run(id,emit,error){emitRun=emit;return initial.run(id,raw=>{rawRun=raw;emit(raw);},error);}};
const store=new TrackStore(source);let visible=true;const root=createRoot(document.getElementById('root'));
function render(){root.render(<main className="shell"><FamilyTrackingVisibility value={visible}>
 <TrackPage store={store} onSignIn={()=>{}}/></FamilyTrackingVisibility></main>);}
window.mapTest={move(old=false){const now=Date.now();rawRun={...rawRun,serverNowMs:now,run:{...rawRun.run,
 lastPosition:{...rawRun.run.lastPosition,eventId:'move-'+now,latitude:rawRun.run.lastPosition.latitude+0.001,
 capturedAtMs:now-(old?310000:0),receivedAtMs:now}}};emitRun(rawRun);},
 disconnect(){holdRoute=true;for(const emit of connections)emit(false);},
 reconnect(){for(const emit of connections)emit(true);},
 confirmStop(){emitRoute({...rawRoute,assignedStop:{...rawRoute.assignedStop,instructions:'Use the south gate'}});},
 hide(){visible=false;render();},show(){visible=true;render();},deny(){assignmentError(new Error('read failed'));}};render();`;
declare global { interface Window { mapTest: { move(old?: boolean): void; disconnect(): void; reconnect(): void; confirmStop(): void; hide(): void; show(): void; deny(): void } } }
const tile = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=", "base64");

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("family street map", () => {
  let browser: Browser; let server: ViteDevServer; let url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-family-street-map", optimizeDeps: { noDiscovery: true,
        include: ["react", "react-dom/client", "react/jsx-dev-runtime", "leaflet", "convex/server"] },
      server: { host: "127.0.0.1", port: 0 }, plugins: [{ name: "street-map-test",
        resolveId: id => id === "/street-map-test.tsx" ? id : undefined,
        load: id => id === "/street-map-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/street-map-test?")) return next();
          res.setHeader("Content-Type", "text/html");res.end(await vite.transformIndexHtml(req.url,
            '<div id="root"></div><script type="module" src="/street-map-test.tsx"></script>'));
        }); } }] });
    await server.listen();url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });
  async function launch(width = 390, colorScheme: "light" | "dark" = "light", failTiles = false) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme });page.setDefaultTimeout(4000);
    await page.route("https://tile.openstreetmap.org/**", route => failTiles ? route.abort()
      : route.fulfill({ status: 200, contentType: "image/png", body: tile }));
    await page.goto(`${url}street-map-test?`);
    await page.getByRole("button", { name: "Follow bus", exact: true }).waitFor();
    await page.locator('.street-map-controls button[aria-label="Zoom in"]:enabled').first().waitFor();
    return page;
  }
  async function markerCentered(page: Page) {
    await page.waitForFunction(() => {
      const map = document.querySelector(".street-map")!.getBoundingClientRect();
      const marker = document.querySelector(".street-bus-wrap")!.getBoundingClientRect();
      return Math.abs((marker.left + marker.right - map.left - map.right) / 2) < 2
        && Math.abs((marker.top + marker.bottom - map.top - map.bottom) / 2) < 2;
    });
  }
  for (const width of [390, 1280]) for (const theme of ["light", "dark"] as const) {
    it(`follows reported points, pauses on pan and preserves historical age at ${width} ${theme}`, async () => {
      const page = await launch(width, theme);
      try {
        const follow = page.getByRole("button", { name: "Follow bus", exact: true });
        const map = page.locator(".street-map").first();
        expect(await map.locator(".leaflet-tile-loaded").count()).toBeGreaterThan(0);
        expect(await map.locator(".leaflet-overlay-pane path").count()).toBe(1);
        expect(await map.locator(".street-stop").count()).toBe(1);
        expect(await page.evaluate(() => getComputedStyle(document.querySelector(".street-map .leaflet-control-attribution")!).backgroundColor
          === getComputedStyle(document.querySelector(".track-grid > .card")!).backgroundColor)).toBe(true);
        expect(await map.getAttribute("aria-label")).toContain("Oak & Pine");
        expect(await map.locator(".street-bus-label").textContent()).toMatch(/Bus 12.*Updated/);
        expect(await page.getByRole("link", { name: "OpenStreetMap", exact: true }).first().getAttribute("href"))
          .toBe("https://www.openstreetmap.org/copyright");
        await follow.click();await markerCentered(page);
        await page.evaluate(() => window.mapTest.move());await markerCentered(page);
        expect(await follow.getAttribute("aria-pressed")).toBe("true");
        await map.scrollIntoViewIfNeeded();const box = (await map.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2 + 45, { steps: 8 });await page.mouse.up();
        await page.waitForFunction(() => [...document.querySelectorAll('button[aria-pressed="false"]')]
          .some(button => button.textContent === "Follow bus"));
        const camera = await map.locator(".leaflet-map-pane").getAttribute("style");
        await page.evaluate(() => window.mapTest.move(true));
        const oldPosition = page.getByRole("button", { name: "Show last position", exact: true });await oldPosition.waitFor();
        expect(await map.locator(".leaflet-map-pane").getAttribute("style")).toBe(camera);
        expect(await map.locator(".street-bus.is-historical").count()).toBe(1);
        expect(await map.locator(".street-bus-label").textContent()).toMatch(/Last known.*5 min/);
        await page.getByRole("button", { name: "View route", exact: true }).first().click();
        expect(await oldPosition.getAttribute("aria-pressed")).toBe("false");
        await oldPosition.click();await markerCentered(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const beforeZoom = await map.locator(".leaflet-overlay-pane path").getAttribute("d");
        await page.getByRole("button", { name: "Zoom out", exact: true }).first().click();
        expect(await map.locator(".leaflet-overlay-pane path").getAttribute("d")).not.toBe(beforeZoom);
      } finally { await page.close(); }
    });
  }
  it("keeps an aged map and withholds guidance until the route is confirmed", async () => {
    const page = await launch();
    try {
      const guidance = page.locator("summary").filter({ hasText: "My route and stop" });
      await guidance.waitFor();
      await page.evaluate(() => window.mapTest.disconnect());
      await page.getByRole("button", { name: "Show last position", exact: true }).waitFor();
      expect(await page.getByRole("button", { name: "Follow bus", exact: true }).count()).toBe(0);
      expect(await page.locator(".street-bus.is-historical").count()).toBe(1);
      expect(await page.locator(".street-bus-label").textContent()).toMatch(/Last known.*Updated/);
      expect(await page.getByText("Connection lost. Reconnecting… The bus position below keeps aging until updates return.", { exact: true }).count()).toBe(1);
      await guidance.waitFor({ state: "detached" });
      await page.evaluate(() => window.mapTest.reconnect());
      const map = page.locator(".street-map").first();
      expect(await map.locator(".leaflet-overlay-pane path").count()).toBe(1);
      expect(await map.locator(".street-bus-label").textContent()).toMatch(/Updated/);
      expect(await map.getAttribute("aria-label")).toContain("Last confirmed stop");
      expect(await guidance.count()).toBe(0);
      await page.evaluate(() => window.mapTest.confirmStop());
      await guidance.waitFor();
      await guidance.press("Enter");
      await page.getByText("Use the south gate", { exact: true }).waitFor();
      expect(await map.getAttribute("aria-label")).toContain("Your stop");
    } finally { await page.close(); }
  });
  it("keeps route and trip facts when streets fail and can retry tiles", async () => {
    const page = await launch(390, "dark", true);
    try {
      await page.getByRole("button", { name: "Retry streets", exact: true }).first().waitFor();
      expect(await page.locator(".street-bus-wrap").count()).toBe(1);
      expect(await page.locator(".street-map").first().locator(".leaflet-overlay-pane path").count()).toBe(1);
      expect(await page.getByRole("heading", { name: "Bus 12 is reporting its location", exact: true }).count()).toBe(1);
      await page.unroute("https://tile.openstreetmap.org/**");
      await page.route("https://tile.openstreetmap.org/**", route => route.fulfill({ status: 200, contentType: "image/png", body: tile }));
      await page.getByRole("button", { name: "Retry streets", exact: true }).first().click();
      await page.waitForFunction(() => !document.querySelector(".street-map-note")?.textContent);
      expect(await page.locator(".street-map .leaflet-tile-loaded").count()).toBeGreaterThan(0);
    } finally { await page.close(); }
  });
  it("retains the approved diagram and trip facts if the renderer cannot load", async () => {
    const page = await browser.newPage();
    try {
      await page.route("**/src/family/streetMap.ts*", route => route.abort());
      await page.goto(`${url}street-map-test?`);
      await page.getByText("Street map couldn't start. The approved route diagram is shown.", { exact: true }).first().waitFor();
      expect(await page.locator(".route-map .route-line").count()).toBe(2);
      expect(await page.getByRole("heading", { name: "Bus 12 is reporting its location", exact: true }).count()).toBe(1);
      expect(await page.locator(".street-map").first().isVisible()).toBe(false);
    } finally { await page.close(); }
  });
  it("destroys hidden map data, restores its size and removes it after access fails", async () => {
    const page = await launch();
    try {
      await page.evaluate(() => window.mapTest.hide());await page.waitForFunction(() => !document.querySelector(".leaflet-map-pane"));
      expect(await page.locator(".street-bus-wrap").count()).toBe(0);
      await page.evaluate(() => window.mapTest.show());await page.locator(".street-bus-wrap").waitFor();
      await page.getByRole("button", { name: "Follow bus", exact: true }).click();await markerCentered(page);
      await page.evaluate(() => window.mapTest.deny());await page.waitForFunction(() => !document.querySelector(".street-map"));
      expect(await page.locator(".street-bus-wrap").count()).toBe(0);
    } finally { await page.close(); }
  });
});
