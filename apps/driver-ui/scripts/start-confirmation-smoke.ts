/** Mounted start receipts with fictional responses and a controlled polling clock. */
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright-core";
import { snapshot } from "../src/testing";

async function trackReads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const reads = { pending: 0 };
    Object.assign(window, { startConfirmationReads: reads });
    const original = window.fetch;
    window.fetch = async (...args) => {
      const method = args[1]?.method ?? (args[0] instanceof Request ? args[0].method : "GET");
      if (method !== "GET") return original(...args);
      reads.pending++;
      try {
        const response = await original(...args);
        await response.clone().text();
        return response;
      } finally { reads.pending--; }
    };
  });
}

async function tick(page: Page, reads: () => number): Promise<void> {
  const idle = () => (window as Window & { startConfirmationReads: { pending: number } }).startConfirmationReads.pending === 0;
  await page.waitForFunction(idle);
  const next = reads() + 1;
  const polled = page.waitForResponse(r => new URL(r.url()).pathname === "/api/status" && Number(r.headers()["x-status-read"]) >= next);
  await page.clock.runFor(1100);
  await (await polled).finished();
  await page.waitForFunction(idle);
  assert.ok(reads() >= next);
  await page.clock.runFor(100);
}

async function checkPendingPoll(browser: Browser, url: string): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(4000);
  await trackReads(page);
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  let statusReads = 0;
  let release!: () => void, started!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const submitted = new Promise<void>(resolve => { started = resolve; });
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = {};
    if (path === "/api/session") body = { csrfToken: "fictional", driver: null, drivers: [], routes: [], lockoutRemainingS: 0 };
    if (path === "/api/status") {
      statusReads++;
      if (statusReads === 1) { started(); await gate; }
      body = snapshot({ generatedAtMs: Date.now(), run: null });
    }
    await route.fulfill({ headers: { "x-status-read": String(statusReads) }, contentType: "application/json", body: JSON.stringify(body) });
  });
  const advance = page.clock.runFor.bind(page.clock);
  let advanced: Promise<void> | undefined;
  page.clock.runFor = milliseconds => { advanced = advance(milliseconds); return advanced; };
  try {
    await page.goto(url);
    await submitted;
    const nextPoll = tick(page, () => statusReads);
    // Flush the helper's initial browser operation while the first read remains held.
    await page.evaluate(() => undefined);
    if (advanced) await advanced;
    release();
    await nextPoll;
    assert.ok(statusReads >= 2, "a pending read must finish before advancing to the next serial poll");
  } finally { release(); await page.close(); }
  console.log("Mounted held-read polling regression passed");
}

export async function checkStartConfirmations(browser: Browser, url: string): Promise<void> {
  await checkPendingPoll(browser, url);
  for (const scenario of ["response-first", "snapshot-first", "other-run", "driver", "lock-return", "boot", "ended"] as const) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.setDefaultTimeout(4000);
    await trackReads(page);
    await page.clock.install();
    await page.clock.pauseAt(new Date());
    let driver = "fictional_driver", bootId = "fictional_boot", unlocked = true;
    let runId: string | null = null, statusReads = 0;
    let release!: () => void, started!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const submitted = new Promise<void>(resolve => { started = resolve; });
    const message = "Trip started. Its roster is saved on this bus.";
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {};
      if (path === "/api/session") body = { csrfToken: "fictional", driver: { driverId: driver, displayName: driver }, drivers: [], routes: [{ routeVersionId: "route_a", label: "Example route" }], lockoutRemainingS: 0 };
      if (path === "/api/status") { statusReads++; body = snapshot({ generatedAtMs: Date.now(), process: { bootId, uptimeS: 10 }, session: { unlocked, driverId: driver, driverName: driver }, run: runId ? { runId, state: "active" } : null, motion: { state: "stopped", parked: true }, capabilities: { startRoute: { available: true }, showStudents: { available: !!runId } } }); }
      if (path === "/api/runs/start") { started(); await gate; body = { status: "accepted", runId: "accepted_run", rosterPrepared: true, message }; }
      if (path === "/api/roster") body = { runId, routeVersionId: "route_a", students: [], actions: [], fetchedAtMs: Date.now(), ageMs: 0, stale: false, staleReason: null };
      if (path === "/api/map") body = { runId, routeMap: null, stops: [], position: null };
      await route.fulfill({ headers: { "x-status-read": String(statusReads) }, contentType: "application/json", body: JSON.stringify(body) });
    });
    const advancePoll = () => tick(page, () => statusReads);
    try {
      await page.goto(url);
      await page.getByRole("button", { name: "Start Route", exact: true }).click();
      await page.getByRole("button", { name: "Example route", exact: true }).click();
      await page.getByRole("button", { name: "Start run", exact: true }).click();
      await submitted;
      if (scenario === "driver") { driver = "another_driver"; await advancePoll(); }
      if (scenario === "boot") { bootId = "another_boot"; await advancePoll(); }
      if (scenario === "lock-return") { unlocked = false; await advancePoll(); unlocked = true; await advancePoll(); }
      if (scenario !== "response-first") { runId = scenario === "other-run" ? "another_run" : "accepted_run"; await advancePoll(); }
      if (scenario === "ended") { runId = null; await advancePoll(); }
      const answered = page.waitForResponse(r => new URL(r.url()).pathname === "/api/runs/start");
      release(); await answered;
      await page.clock.runFor(100);
      if (scenario === "response-first") { runId = "accepted_run"; await advancePoll(); }
      const allowed = scenario === "response-first" || scenario === "snapshot-first";
      if (allowed) {
        await page.getByText(message, { exact: true }).waitFor();
        await advancePoll();
        assert.equal(await page.getByText(message, { exact: true }).count(), 1, `${scenario}: accepted receipt survives its run snapshot`);
      } else {
        await advancePoll();
        assert.equal(await page.getByText(message, { exact: true }).count(), 0, `${scenario}: stale receipt must not enter another context`);
        assert.equal(await page.locator("[data-screen=D17]").count(), 0, `${scenario}: late start must not navigate another context`);
      }
    } finally { release(); await page.close(); }
  }
  console.log("7 mounted start-confirmation ordering/context cases passed");
}
