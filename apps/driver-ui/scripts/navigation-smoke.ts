/** Exercise the mounted driver shell with fictional local responses. */
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";

const out = process.env.NAVIGATION_CAPTURES;
if (out) mkdirSync(out, { recursive: true });
const server = await createServer({ server: { port: 5191, strictPort: true } });
await server.listen();
const browser = await chromium.launch();
let scenarios = 0;
const destinations = ["Home", "Saved routes", "Report delay", "Device"];

async function check(page: Page, screen: string, selected: string, name: string): Promise<void> {
  await page.locator(`[data-screen=${screen}]`).waitFor();
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  if (await nav.getByRole("button").allTextContents().then(labels => labels.length !== 4)) throw Error("Missing destination");
  for (const label of destinations) {
    const control = nav.getByRole("button", { name: label, exact: true });
    if (await control.count() !== 1) throw Error(`Missing truthful destination: ${label}`);
    if ((await control.getAttribute("aria-current") === "page") !== (label === selected)) throw Error(`Wrong selected destination: ${label}`);
  }
  const problems = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".page, .bottom-nav, button, h1, .item, .muted")]
    .filter(el => el.getBoundingClientRect().height && getComputedStyle(el).visibility !== "hidden")
    .filter(el => {
      const r = el.getBoundingClientRect();
      return r.top < 0 || r.left < 0 || r.bottom > innerHeight + 1 || r.right > innerWidth + 1 ||
        el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
    }).map(el => ({ text: el.textContent?.slice(0, 100), bounds: el.getBoundingClientRect().toJSON(),
      content: [el.scrollWidth, el.scrollHeight], space: [el.clientWidth, el.clientHeight] })));
  if (problems.length) throw Error(`Clipped ${name}: ${JSON.stringify(problems)}`);
  if (out) await page.screenshot({ path: `${out}/${name}.png` });
  scenarios++;
}

try {
  for (const appearance of ["light", "dark"] as const) for (const wide of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: appearance });
    let unlocked = true, active = false, parked = true, longLabels = false;
    const errors: string[] = [], writes: string[] = [], reports: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/run-reports") {
        reports.push(route.request().postData() ?? "");
        await route.abort("timedout");
        return;
      }
      if (route.request().method() !== "GET" && url.pathname !== "/api/recordings/review-status") writes.push(url.pathname);
      let body: unknown = {};
      if (url.pathname === "/api/status") body = snapshot({ generatedAtMs: Date.now(),
        motion: { state: parked ? "stopped" : "moving", parked },
        gps: { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 0, lastValidFixAgeMs: 0, lastValidFixCapturedAtMs: Date.now() },
        session: { unlocked, driverName: "Dana Example" }, run: active ? { runId: "fictional_run", state: "active",
          ...(wide ? { tripIdentity: {
            routeVersionId: "fictional_route", routeLabel: "Fictional Route 17", direction: "from_school",
            busLabel: "Fictional Bus 12", serviceDate: "2026-11-25",
            serviceTimezone: "America/New_York", startedAtMs: 1795629600000,
          } } : {}) } : null });
      if (url.pathname === "/api/session") body = { csrfToken: "fictional", driver: unlocked ? { driverId: "fictional_driver", displayName: "Dana Example" } : null, drivers: [], routes: [], lockoutRemainingS: 0 };
      if (url.pathname === "/api/map") body = { runId: active ? "fictional_run" : null, routeMap: null, stops: [], position: null };
      if (url.pathname === "/api/recordings/review-status") body = { drafts: [], checked: true, problem: null };
      if (url.pathname === "/api/recordings/library") {
        const offset = Number(url.searchParams.get("cursor") ?? 0);
        body = { drafts: [0, 1].map(n => ({ draftId: `fictional_${offset+n}`, name: longLabels ? "車".repeat(59) + (n ? "二" : "一") : `Example route ${offset+n+1}`, direction: "to_school", status: "finished", submission: url.searchParams.get("filter") === "waiting" ? "pending" : "not_submitted", startedAtMs: 1000, finishedAtMs: 2000, pointCount: 3, gapCount: 0, lastPointCapturedAtMs: 2000, stopCount: 1, archived: false })), total: 6, nextCursor: offset < 4 ? String(offset+2) : null, checked: true, problem: null };
      }
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto("http://localhost:5191");
    if (wide) await page.addStyleTag({ content: ':root { --font-family: "DejaVu Sans", Verdana, sans-serif; }' });
    const prefix = `${appearance}-${wide ? "wide" : "normal"}`;
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await page.locator("[data-screen=D05]").waitFor();
    await check(page, "D05", "Home", `${prefix}-home`);
    if (await page.getByRole("button", { name: "Record Route", exact: true }).count()) throw Error("Route recording must stay in Saved routes, separate from daily trip actions");
    const report = nav.getByRole("button", { name: "Report delay", exact: true });
    if (!await report.isDisabled() || !await nav.getByText("Start a trip first", { exact: true }).count()) throw Error("Unavailable report must explain its prerequisite");
    await nav.getByRole("button", { name: "Saved routes", exact: true }).click();
    await page.getByText("6 all saved routes · Page 1", { exact: true }).waitFor();
    await check(page, "D06", "Saved routes", `${prefix}-routes`);
    await page.waitForResponse(response => new URL(response.url()).pathname === "/api/status");
    await page.getByRole("combobox", { name: "Saved route filter" }).selectOption({ label: "Waiting" });
    await page.getByText("6 waiting routes · Page 1", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Next routes", exact: true }).click();
    await page.getByText("6 waiting routes · Page 2", { exact: true }).waitFor();
    await nav.getByRole("button", { name: "Device", exact: true }).click();
    await check(page, "D21", "Device", `${prefix}-device`);
    await nav.getByRole("button", { name: "Saved routes", exact: true }).click();
    await page.getByText("6 waiting routes · Page 2", { exact: true }).waitFor();
    if (await page.getByRole("combobox", { name: "Saved route filter" }).inputValue() !== "waiting") throw Error("Returning lost the route filter");
    await check(page, "D06", "Saved routes", `${prefix}-routes-return`);
    longLabels = true;
    await page.getByRole("button", { name: "Refresh library", exact: true }).click();
    await page.getByText("車".repeat(59) + "一", { exact: true }).waitFor();
    await check(page, "D06", "Saved routes", `${prefix}-routes-long`);
    active = true;
    await page.waitForResponse(response => new URL(response.url()).pathname === "/api/status");
    await report.waitFor({ state: "visible" });
    await report.click();
    await check(page, "D20", "Report delay", `${prefix}-report`);
    await page.getByRole("button", { name: "Weather", exact: true }).click();
    await page.getByRole("button", { name: "15 min", exact: true }).click();
    await check(page, "D20", "Report delay", `${prefix}-report-chosen`);
    await nav.getByRole("button", { name: "Device", exact: true }).click();
    await nav.getByRole("button", { name: "Report delay", exact: true }).click();
    await page.getByRole("heading", { name: "Report: weather", exact: true }).waitFor();
    if (!await page.getByText(/Staff and families will see:.*15 min/).count()) throw Error("Leaving the report lost its selected reason or minutes");
    await check(page, "D20", "Report delay", `${prefix}-report-return`);
    const send = page.getByRole("button", { name: "Send report", exact: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      await send.click();
      await page.getByText("No answer from the device. Tap Send again to retry the same report.", { exact: true }).waitFor();
      await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".report-delay .primary")?.disabled);
      await page.getByText(wide ? /Fictional Route 17 · From school · Fictional Bus 12/ : "Trip name unavailable").waitFor();
      await check(page, "D20", "Report delay", `${prefix}-report-timeout-${attempt + 1}`);
      const usable = await send.evaluate(el => {
        const button = el.getBoundingClientRect();
        const page = el.closest(".page")!.getBoundingClientRect();
        const nav = document.querySelector(".bottom-nav")!.getBoundingClientRect();
        const minimum = Number.parseFloat(getComputedStyle(el).getPropertyValue("--touch-driver-control"));
        return button.height >= minimum && button.top >= page.top && button.bottom <= page.bottom && button.bottom <= nav.top;
      });
      if (!usable) throw Error("Report retry must retain its full touch target above navigation");
    }
    if (reports.length !== 2 || reports[0] !== reports[1]) throw Error("Report retry changed its request identity or selected delay");
    parked = false;
    await page.locator("[data-screen=D13]").waitFor();
    if (await nav.count() || await page.getByRole("button", { name: "Send report", exact: true }).count()) throw Error("Motion retained parked navigation/report controls");
    parked = true; unlocked = false;
    await page.locator("[data-screen=D04]").waitFor();
    await page.locator("[data-screen=D04]").getByRole("button", { name: /Back/ }).click();
    await check(page, "D05", "Home", `${prefix}-locked`);
    if (!await report.isDisabled() || !await nav.getByText("Unlock first", { exact: true }).count()) throw Error("Locked report must explain its prerequisite");
    if (writes.length || errors.length) throw Error(JSON.stringify({ writes, errors }));
    await page.close();
  }
  console.log(`PASS: ${scenarios} mounted navigation/fit states; destination returns, report draft, motion and access gates held.`);
} finally { await browser.close(); await server.close(); }
