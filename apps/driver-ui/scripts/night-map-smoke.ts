/** Real kiosk Home with fictional GPS, route and raster tiles. Run from apps/driver-ui. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";

const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
try {
  const address = server.resolvedUrls?.local[0];
  assert.ok(address, "Vite did not provide a local address");
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: "light" });
    const captureDir = process.env.ITSSB_MAP_CAPTURES;
    if (captureDir) mkdirSync(captureDir, { recursive: true });
    async function capture(state: string) {
      const overflow = await page.locator("#app > .page").evaluate(main => {
        const problems = [];
        const bounds = main.getBoundingClientRect();
        if (main.scrollHeight > main.clientHeight + 1 || main.scrollWidth > main.clientWidth + 1) {
          problems.push(`content ${main.scrollWidth}×${main.scrollHeight}, space ${main.clientWidth}×${main.clientHeight}`);
        }
        for (const button of main.querySelectorAll("button")) {
          const rect = button.getBoundingClientRect();
          if (rect.bottom > bounds.bottom + 1 || rect.right > bounds.right + 1) {
            problems.push(`control outside screen: ${button.getAttribute("aria-label") ?? button.textContent}`);
          }
        }
        return problems;
      });
      if (captureDir) await page.screenshot({ path: join(captureDir, `driver-map-${state}.png`) });
      assert.deepEqual(overflow, [], `Driver map ${state} does not fit the kiosk`);
    }

    async function setFont() {
      const family = process.env.SCREENSHOT_FONT;
      if (family) await page.addStyleTag({ content: `:root { --font-family: ${family}; }` });
    }

    page.setDefaultTimeout(8000);
    let stale = false;
    let locked = false;
    let routeOnly = false;
    let gpsLost = false;
    let noRoute = false;
    let mapFailed = false;
    const runId = "fictional_run";
    await page.route("**/api/**", async route => {
      const now = Date.now();
      const ageMs = stale ? 8000 : 100;
      const capturedAtMs = now - ageMs;
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/map" && mapFailed) {
        await route.abort();
        return;
      }
      let body: unknown = {};
      if (path === "/api/session") body = {
        csrfToken: "fictional", driver: locked ? null : { driverId: "demo", displayName: "Dana Driver" },
        drivers: [], routes: [], lockoutRemainingS: 0,
      };
      if (path === "/api/status") body = snapshot({
        generatedAtMs: now, gps: { status: gpsLost ? "no_fix" : "valid", gpsd: "connected", receivers: gpsLost ? 0 : 1, lastReportAgeMs: ageMs,
          lastValidFixAgeMs: ageMs, lastValidFixCapturedAtMs: capturedAtMs },
        network: { status: "online", detail: null, lastCheckedAtMs: now, lastOnlineAtMs: now },
        backend: { status: "ok", detail: null, lastOkAtMs: now },
        session: { unlocked: !locked, driverName: "Dana Driver" }, run: { runId, state: "active" },
        motion: gpsLost ? { state: "unknown", parked: false }
          : stale || locked ? { state: "stopped", parked: true } : { state: "moving", parked: false },
      });
      if (path === "/api/map") body = {
        runId, generatedAtMs: now, serverNowMs: now,
        position: routeOnly || gpsLost ? null : { latitude: 34.1, longitude: -83.98, capturedAtMs, ageMs, current: !stale },
        routeMap: noRoute ? null : { busLabel: "Demo bus", routeLabel: "Example route", progressCapturedAtMs: capturedAtMs,
          path: [{ latitude: 34.098, longitude: -83.986 }, { latitude: 34.1, longitude: -83.98 },
            { latitude: 34.102, longitude: -83.974 }], nextStopId: "demo_stop", eta: null },
        stops: [{ stopId: "demo_stop", label: "Example Oak Corner", sequence: 0, latitude: 34.102, longitude: -83.974 }],
        routeAgeMs: 0, routeStale: stale,
      };
      await route.fulfill({ json: body });
    });

    const tiles = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><path fill="#f3efe3" d="M0 0h256v256H0z"/><path fill="#c5dfb6" d="M5 5h106v106H5z"/><path fill="none" stroke="#fff" stroke-width="10" d="M0 216L230 0 M0 46L256 180"/></svg>';
    const pending = Promise.withResolvers<void>();
    let requests = 0;
    let failAll = false;
    await page.route("https://tile.openstreetmap.org/**", async route => {
      if (++requests === 1) { await route.abort(); return; }
      if (failAll) { await route.fulfill({ status: 503, body: "" }); return; }
      await pending.promise;
      await route.fulfill({ contentType: "image/svg+xml", body: tiles });
    });
    const current = page.locator(".map-bus.current");
    const streetPane = page.locator(".leaflet-tile-pane");
    const notice = page.locator(".tile-note");
    const tileLoaded = page.locator(".leaflet-tile-loaded").first();
    try {
      await page.goto(address);
      await setFont();
      await current.waitFor();
      await notice.filter({ hasText: /^Street tiles unavailable · route and GPS still shown$/ }).waitFor();
    } finally {
      pending.resolve();
    }
    await tileLoaded.waitFor();
    await notice.filter({ hasText: /^Street tiles incomplete$/ }).waitFor();
    const lightFilter = await streetPane.evaluate(el => getComputedStyle(el).filter);
    await capture("light-partial");

    await page.emulateMedia({ colorScheme: "dark" });
    const darkFilter = await streetPane.evaluate(el => getComputedStyle(el).filter);
    assert.notEqual(darkFilter, lightFilter, "Night mode uses the day street palette");
    assert.equal(await current.evaluate(el => getComputedStyle(el).filter), "none");
    await page.getByRole("link", { name: "OpenStreetMap" }).waitFor();
    assert.ok(await page.getByText("Controls are locked while the bus moves.").isVisible());
    const attributionUsesSurface = await page.locator(".leaflet-control-attribution").evaluate(el =>
      getComputedStyle(el).backgroundColor === getComputedStyle(document.querySelector(".map-bus span")!).backgroundColor,
    );
    assert.ok(attributionUsesSurface, "Street attribution kept the default bright background");
    await page.locator(".leaflet-overlay-pane path").first().waitFor();
    await capture("dark-partial");

    stale = true;
    const parkedHome = page.locator("[data-screen=D05]");
    await parkedHome.locator(".map-bus.old").getByText(/^Last known · /).waitFor();
    await parkedHome.getByText("Last known next stop: Example Oak Corner", { exact: true }).waitFor();
    assert.ok(await parkedHome.getByRole("button", { name: /^Show QR Code, unavailable/ }).isDisabled());
    assert.ok(await parkedHome.getByRole("button", { name: /^Show Students, unavailable/ }).isDisabled());
    assert.ok(await parkedHome.getByRole("button", { name: "End run", exact: true }).isEnabled());
    await capture("dark-stale");
    locked = true;
    await page.getByRole("heading", { name: "Unlock to see the map" }).waitFor();
    assert.equal(await page.locator(".map-bus").count(), 0);
    assert.equal(await notice.count(), 0);

    failAll = true;
    locked = false;
    stale = false;
    await page.reload();
    await setFont();
    await current.waitFor();
    await notice.filter({ hasText: /^Street tiles unavailable · route and GPS still shown$/ }).waitFor();
    assert.equal(await page.locator(".leaflet-tile-loaded").count(), 0);
    await page.locator(".leaflet-overlay-pane path").first().waitFor();
    await capture("dark-unavailable");

    routeOnly = true;
    await notice.filter({ hasText: /^Street tiles unavailable · route still shown$/ }).waitFor();
    assert.equal(await page.locator(".map-bus").count(), 0);
    await capture("dark-unavailable-route-only");

    locked = true;
    await page.getByRole("heading", { name: "Unlock to see the map" }).waitFor();
    failAll = false;
    routeOnly = false;
    locked = false;
    await current.waitFor();
    await tileLoaded.waitFor();
    assert.equal(await notice.isVisible(), false, "Reopened map retained the old tile failure");
    await capture("dark-recovered");
    noRoute = true;
    await page.getByText("Approved route unavailable", { exact: true }).waitFor();
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      mapFailed = true;
      await page.locator(".map-bus.old").waitFor();
      await capture(`${theme}-update-failed`);

      gpsLost = true;
      await page.getByRole("heading", { name: "Trip still active · GPS unavailable" }).waitFor();
      assert.equal(await page.locator(".map-bus").count(), 0);
      assert.equal(await page.getByRole("button", { name: "End run", exact: true }).count(), 0);
      assert.equal(await page.getByText(/position below/i).count(), 0,
        "The recovery screen points at a position it no longer displays");
      await capture(`${theme}-gps-recovery`);

      gpsLost = false;
      mapFailed = false;
      await current.waitFor();
    }
    console.log("Night map, tile outages, stale GPS, GPS recovery and lock clearing passed");
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
