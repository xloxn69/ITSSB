/**
 * Mounted route choice and map placeholder checks (second audit A2-DRV-03, A2-DRV-06), run by the
 * predeparture smoke. Fictional routes, bus and responses only.
 */
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright-core";
import { snapshot } from "../src/testing";

const ROUTES = [
  { routeVersionId: "route_morning", label: "Example Route 17 Morning" },
  { routeVersionId: "route_afternoon", label: "Example Route 17 Afternoon" },
  { routeVersionId: "route_late", label: "Example Route 18 Late pickup (fictional)" },
] as const;
const BUS = "Example Bus 12";

async function fits(page: Page, step: string): Promise<void> {
  const problems = await page.evaluate(() => {
    const found: string[] = [];
    const main = document.querySelector<HTMLElement>("main");
    if (main && main.scrollHeight > main.clientHeight + 1) found.push(`page ${main.scrollHeight}px in ${main.clientHeight}px`);
    for (const el of document.querySelectorAll<HTMLElement>("button")) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.bottom > innerHeight + 1 || r.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)) found.push(`button ${el.textContent}`);
    }
    return found;
  });
  assert.deepEqual(problems, [], `${step} must fit 1280x720`);
}

/** The one line that names the route Start and Prepare use. */
async function selectedLine(page: Page): Promise<string> {
  const line = page.locator("[data-screen=D12] .selected-route");
  assert.equal(await line.count(), 1, "exactly one selected-route line");
  return (await line.innerText()).trim();
}

async function visibleChoice(page: Page): Promise<{ label: string; selected: boolean }> {
  const choice = page.locator("[data-screen=D12] .choice");
  assert.equal(await choice.count(), 1, "three routes are paged one at a time");
  return { label: (await choice.innerText()).trim(), selected: await choice.evaluate(el => el.classList.contains("selected")) };
}

export async function checkRouteChoiceAndMap(browser: Browser, url: string): Promise<void> {
  let checks = 0;
  const failures: string[] = [];
  async function finding(label: string, check: () => Promise<void>): Promise<void> {
    try { await check(); } catch (error) { failures.push(`${label}: ${(error as Error).message.split("\n")[0]}`); }
  }
  for (const theme of ["light", "dark"] as const) for (const wide of [false, true]) {
    const step = `${theme}-${wide ? "wide" : "normal"}`;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: theme });
    page.setDefaultTimeout(4000);
    const starts: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {}, status = 200;
      if (path === "/api/session") body = { csrfToken: "fictional", driver: { driverId: "driver", displayName: "Dana Example" }, drivers: [], routes: ROUTES, lockoutRemainingS: 0 };
      if (path === "/api/status") body = snapshot({ generatedAtMs: Date.now(), run: null, motion: { state: "stopped", parked: true },
        gps: { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 100, lastValidFixAgeMs: 100, lastValidFixCapturedAtMs: Date.now() - 100 },
        session: { unlocked: true, driverId: "driver", driverName: "Dana Example" }, operatingHelp: { busLabel: BUS, officeContact: null },
        capabilities: { startRoute: { available: true }, prepareRoute: { available: true }, manageShift: { available: false } } });
      // The map answer has not brought this bus's position yet.
      if (path === "/api/map") body = { runId: null, generatedAtMs: Date.now(), serverNowMs: null, routeMap: null, stops: [], routeAgeMs: null, routeStale: false, position: null };
      if (path === "/api/runs/start") {
        starts.push(route.request().postDataJSON().routeVersionId);
        status = 202; body = { status: "unknown", message: "No answer from the school server. No run has started on this device." };
      }
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    try {
      await page.goto(url);
      if (wide) await page.addStyleTag({ content: ":root { --font-family: Verdana, sans-serif; }" });
      await finding(`A2-DRV-06 ${step}`, async () => {
        // Valid GPS and no trip never reads as waiting for GPS.
        await page.getByRole("heading", { name: "No active trip", exact: true }).waitFor();
        assert.equal(await page.getByRole("heading", { name: "Waiting for GPS" }).count(), 0, "valid GPS without a trip must not say Waiting for GPS");
        await fits(page, `${step} home`); checks++;
      });
      await finding(`A2-DRV-03 ${step}`, async () => {
        // With three routes paged one at a time, the route Start uses stays named on every page.
        await page.getByRole("button", { name: "Start Route", exact: true }).click();
        await page.locator("[data-screen=D12]").waitFor();
        assert.equal(await selectedLine(page), "No route selected. Choose one above.");
        assert.ok(await page.getByRole("button", { name: "Start run", exact: true }).isDisabled(), "nothing selected: Start stays off");
        await page.getByRole("button", { name: ROUTES[0].label, exact: true }).click();
        const morning = `Selected: ${ROUTES[0].label} · ${BUS}`;
        assert.equal(await selectedLine(page), morning);
        await fits(page, `${step} page 1`); checks++;
        for (const [index, route] of [[2, ROUTES[1]], [3, ROUTES[2]]] as const) {
          await page.getByRole("button", { name: "Next", exact: true }).click();
          await page.getByText(`${index} / 3`, { exact: true }).waitFor();
          assert.deepEqual(await visibleChoice(page), { label: route.label, selected: false }, `${step}: page ${index} shows another route, unselected`);
          assert.equal(await selectedLine(page), morning, `${step}: paging never hides or changes the selected route`);
          assert.ok(await page.getByRole("button", { name: "Start run", exact: true }).isEnabled(), "Start still uses the named selection");
          await fits(page, `${step} page ${index}`); checks++;
        }
        // Choosing on the last page names that route; paging back keeps it.
        await page.getByRole("button", { name: ROUTES[2].label, exact: true }).click();
        const late = `Selected: ${ROUTES[2].label} · ${BUS}`;
        assert.equal(await selectedLine(page), late);
        await page.getByRole("button", { name: "Previous", exact: true }).click();
        await page.getByRole("button", { name: "Previous", exact: true }).click();
        await page.getByText("1 / 3", { exact: true }).waitFor();
        assert.deepEqual(await visibleChoice(page), { label: ROUTES[0].label, selected: false });
        assert.equal(await selectedLine(page), late);
        await fits(page, `${step} back on page 1`); checks++;
        await page.getByRole("button", { name: "Start run", exact: true }).click();
        await page.getByText(/^No answer from the school server/).waitFor();
        assert.deepEqual(starts, [ROUTES[2].routeVersionId], `${step}: Start sends the named route, not the visible page`);
      });
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
  if (failures.length) throw Error(`Route choice and map placeholder checks failed:\n${failures.join("\n")}`);
  console.log(`${checks} mounted route-choice and map-placeholder states passed`);
}
