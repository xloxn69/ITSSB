/** Mounted start receipts with fictional responses and a controlled polling clock. */
import assert from "node:assert/strict";
import type { Browser } from "playwright-core";
import { snapshot } from "../src/testing";

export async function checkStartConfirmations(browser: Browser, url: string): Promise<void> {
  for (const scenario of ["response-first", "snapshot-first", "other-run", "driver", "lock-return", "boot", "ended"] as const) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.setDefaultTimeout(4000);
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
    async function tick(): Promise<void> {
      const next = statusReads + 1;
      const polled = page.waitForResponse(r => new URL(r.url()).pathname === "/api/status" && Number(r.headers()["x-status-read"]) >= next);
      await page.clock.runFor(1100);
      await polled;
      assert.ok(statusReads >= next);
      await page.clock.runFor(100);
    }
    try {
      await page.goto(url);
      await page.getByRole("button", { name: "Start Route", exact: true }).click();
      await page.getByRole("button", { name: "Example route", exact: true }).click();
      await page.getByRole("button", { name: "Start run", exact: true }).click();
      await submitted;
      if (scenario === "driver") { driver = "another_driver"; await tick(); }
      if (scenario === "boot") { bootId = "another_boot"; await tick(); }
      if (scenario === "lock-return") { unlocked = false; await tick(); unlocked = true; await tick(); }
      if (scenario !== "response-first") { runId = scenario === "other-run" ? "another_run" : "accepted_run"; await tick(); }
      if (scenario === "ended") { runId = null; await tick(); }
      const answered = page.waitForResponse(r => new URL(r.url()).pathname === "/api/runs/start");
      release(); await answered;
      await page.clock.runFor(100);
      if (scenario === "response-first") { runId = "accepted_run"; await tick(); }
      const allowed = scenario === "response-first" || scenario === "snapshot-first";
      if (allowed) {
        await page.getByText(message, { exact: true }).waitFor();
        await tick();
        assert.equal(await page.getByText(message, { exact: true }).count(), 1, `${scenario}: accepted receipt survives its run snapshot`);
      } else {
        await tick();
        assert.equal(await page.getByText(message, { exact: true }).count(), 0, `${scenario}: stale receipt must not enter another context`);
        assert.equal(await page.locator("[data-screen=D17]").count(), 0, `${scenario}: late start must not navigate another context`);
      }
    } finally { release(); await page.close(); }
  }
  console.log("7 mounted start-confirmation ordering/context cases passed");
}
