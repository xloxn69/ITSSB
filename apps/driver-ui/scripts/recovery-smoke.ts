/** Real driver shell, fictional service responses and a controlled monotonic clock. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";
import type { DraftDetail } from "../src/snapshot";

const NOW = Date.UTC(2026, 10, 30, 12);
const baseDraft: DraftDetail = {
  draftId: "fictional_draft", name: "Example morning route", direction: "to_school",
  status: "finished", submission: "not_submitted", startedAtMs: NOW - 120_000, finishedAtMs: NOW - 60_000,
  pointCount: 3, gapCount: 0, lastPointCapturedAtMs: NOW - 60_000, stopCount: 2, path: [],
  stops: ["Example Oak Corner", "Example School Gate"].map((name, i) => ({
    stopId: `stop_${i}`, position: i + 1, name, latitude: 34.1, longitude: -83.98, capturedAtMs: NOW - 90_000,
  })),
};
const server = await createServer({ server: { port: 5184, strictPort: true } });
await server.listen();
const browser = await chromium.launch();
const failures: string[] = [];
const out = process.env.RECOVERY_SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });

async function capture(page: Page, name: string): Promise<void> {
  if (!out) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: join(out, `${name}-${colorScheme}.png`) });
  }
  const overflow = await page.locator(".page").evaluate(el => el.scrollHeight > el.clientHeight + 1);
  assert.equal(overflow, false, `${name} must fit the Pi panel without scrolling`);
  const outside = await page.locator("button").evaluateAll(buttons => buttons.filter(el => {
    const r = el.getBoundingClientRect();
    return r.width && r.height && (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth);
  }).map(el => el.textContent));
  assert.deepEqual(outside, [], `${name} controls must fit`);
}

for (const scenario of ["lockout", "detail", "detail-recording", "detail-stops", "detail-awaiting", "rename"]) {
  if (process.env.RECOVERY_CASE && process.env.RECOVERY_CASE !== scenario) continue;
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(1800);
  // Drain fixture reads before advancing again: the polling loop schedules its
  // next timer only after the previous request and JSON body have completed.
  await page.addInitScript(() => {
    const requests = { pending: 0 };
    Object.assign(window, { recoveryRequests: requests });
    const original = window.fetch;
    window.fetch = async (...args) => {
      requests.pending++;
      try {
        const response = await original(...args);
        await response.clone().text();
        return response;
      } finally { requests.pending--; }
    };
  });
  await page.clock.install({ time: NOW });
  await page.clock.pauseAt(NOW);
  const draft = structuredClone(baseDraft);
  if (scenario === "detail-recording") draft.status = "recording";
  if (scenario === "detail-awaiting") draft.submission = "submitted";
  let locked = scenario === "lockout", lockout = 0, sessionReads = 0, boot = "fictional_boot_1";
  let detailStatus = scenario.startsWith("detail") && scenario !== "detail-stops" ? 503 : 200;
  let renameFailure: "validation" | "timeout" | null = "validation";
  let sessionFailed = false;
  const writes: { stopId: string; name: string }[] = [];
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = {}, status = 200;
    if (path === "/api/session") {
      sessionReads++;
      if (sessionFailed) { await route.abort(); return; }
      body = { csrfToken: "fictional", driver: null, drivers: ["Dana Driver", "Riley Relief", "Taylor Substitute"].map((displayName, i) => ({ driverId: `example_driver_${i}`, displayName })), routes: [], lockoutRemainingS: lockout };
    } else if (path === "/api/session/unlock") {
      status = 429; lockout = 3; body = { error: "LOCKED_OUT", message: "Too many attempts. Try again shortly." };
    } else if (path === "/api/status") {
      body = snapshot({
        generatedAtMs: Date.now(), process: { version: "demo", bootId: boot, uptimeS: 60 },
        gps: { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 100, lastValidFixAgeMs: 100, lastValidFixCapturedAtMs: Date.now() - 100 },
        motion: { state: "stopped", parked: true }, session: { unlocked: !locked, driverName: "Dana Driver" },
        recording: draft.status === "recording" ? draft : null,
        capabilities: { recordRoute: { available: true }, submitRoute: { available: true } },
      });
    } else if (path === "/api/recordings" || path === "/api/recordings/library" || path === "/api/recordings/review-status") {
      body = { drafts: [{ ...draft, archived: false }], total: 1, nextCursor: null, checked: true, problem: null };
    } else if (path === `/api/recordings/${draft.draftId}`) {
      status = detailStatus;
      body = status === 200 ? draft : { error: status === 404 ? "NOT_FOUND" : status === 403 ? "LOCKED" : "UNAVAILABLE", message: "Fictional read failure" };
    } else if (path.includes("/stops/")) {
      const input = route.request().postDataJSON();
      writes.push({ stopId: path.split("/").at(-1)!, name: input.name });
      if (renameFailure === "timeout") { await route.abort("timedout"); return; }
      if (renameFailure === "validation") { status = 409; body = { error: "INVALID_NAME", message: "Choose a shorter stop name." }; }
      else { draft.stops[0]!.name = input.name; body = { stops: draft.stops }; }
    }
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  async function tick(ms = 1000): Promise<void> {
    const idle = () => (window as Window & { recoveryRequests: { pending: number } }).recoveryRequests.pending === 0;
    // Settle each polling interval before advancing again. A single long jump
    // can otherwise advance the request timeout before its fixture has answered.
    for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
      await page.waitForFunction(idle);
      await page.clock.runFor(Math.min(1000, ms - elapsed));
      await page.waitForFunction(idle);
    }
  }
  async function openDraft(): Promise<void> {
    if (draft.status === "recording") {
      await page.getByRole("button", { name: "Continue recording", exact: true }).click();
      return;
    }
    await page.getByRole("button", { name: "Saved routes", exact: true }).click();
    await page.locator(".item").filter({ hasText: draft.name }).click();
  }
  try {
    await page.goto("http://localhost:5184");
    await page.locator('[data-screen="D05"]').waitFor();
    if (scenario === "lockout") {
      await page.getByRole("button", { name: "Unlock driver", exact: true }).click();
      await page.getByRole("button", { name: "Dana Driver", exact: true }).click();
      for (const key of ["1", "2", "3", "4"]) await page.getByRole("button", { name: key, exact: true }).click();
      await page.getByRole("button", { name: "Unlock", exact: true }).click();
      await page.getByRole("button", { name: "Try again in 3 s", exact: true }).waitFor();
      assert.equal(await page.locator(".pin").getAttribute("aria-label"), "0 digits entered");
      await tick();
      await page.getByRole("button", { name: "Try again in 2 s", exact: true }).waitFor();
      await capture(page, "lockout-countdown");
      lockout = 8;
      const before = sessionReads;
      await tick(2000);
      await page.getByRole("button", { name: "Try again in 8 s", exact: true }).waitFor();
      assert.ok(sessionReads > before, "expiry must consult the authoritative session");
      sessionFailed = true;
      await tick(8000);
      await page.getByText("Could not check PIN lockout. Retrying…", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Checking lockout…", exact: true }).isDisabled(), true);
      await capture(page, "lockout-refresh-failed");
      sessionFailed = false; lockout = 0;
      await tick();
      await page.getByRole("button", { name: "Unlock", exact: true }).waitFor();
      // A new lockout must also be replaced immediately when the service restarts.
      for (const key of ["1", "2", "3", "4"]) await page.getByRole("button", { name: key, exact: true }).click();
      await page.getByRole("button", { name: "Unlock", exact: true }).click();
      await page.getByRole("button", { name: "Try again in 3 s", exact: true }).waitFor();
      boot = "fictional_boot_2"; lockout = 0;
      await tick();
      await page.getByRole("button", { name: "Unlock", exact: true }).waitFor();
      for (const key of ["1", "2", "3", "4"]) await page.getByRole("button", { name: key, exact: true }).click();
      assert.equal(await page.getByRole("button", { name: "Unlock", exact: true }).isEnabled(), true);
      assert.equal(await page.getByText("Too many attempts. Try again shortly.", { exact: true }).count(), 0);
      await capture(page, "lockout-expired");
    } else if (scenario.startsWith("detail")) {
      await openDraft();
      if (scenario === "detail-stops") {
        await page.getByRole("button", { name: "Edit stops", exact: true }).click();
        detailStatus = 503;
        for (let i = 0; i < 3; i++) await tick();
      }
      await page.getByRole("button", { name: "Retry draft", exact: true }).waitFor();
      assert.equal(await page.getByText("Loading…", { exact: true }).count(), 0);
      await capture(page, `${scenario}-initial-failure`);
      detailStatus = 200;
      await page.getByRole("button", { name: "Retry draft", exact: true }).click();
      await page.getByRole("button", { name: "Retry draft", exact: true }).waitFor({ state: "detached" });
      detailStatus = 503;
      for (let i = 0; i < 3; i++) await tick();
      await page.getByText(/Could not refresh.*Last loaded/).waitFor();
      await capture(page, `${scenario}-retained-failure`);
      detailStatus = 404;
      await page.getByRole("button", { name: "Retry draft", exact: true }).click();
      await page.getByText("This draft is no longer on this device.", { exact: true }).waitFor();
      if (draft.status !== "recording") assert.equal(await page.getByRole("button", { name: "Edit stops", exact: true }).count(), 0);
      await capture(page, `${scenario}-missing`);
      detailStatus = 403;
      await page.getByRole("button", { name: "Retry draft", exact: true }).click();
      await page.getByText("Driver access is unavailable. Unlock again to read this draft.", { exact: true }).waitFor();
      await capture(page, `${scenario}-no-access`);
    } else {
      await openDraft();
      await page.getByRole("button", { name: "Edit stops", exact: true }).click();
      await page.getByRole("button", { name: "Rename", exact: true }).first().click();
      await page.getByRole("button", { name: "X", exact: true }).click();
      const attempted = await page.locator(".field").innerText();
      await page.getByRole("button", { name: "Save name", exact: true }).click();
      await page.getByText("Choose a shorter stop name.", { exact: true }).waitFor();
      assert.equal(await page.getByRole("heading", { name: "Rename stop 1", exact: true }).count(), 1);
      assert.equal(await page.locator(".field").innerText(), attempted);
      await capture(page, "rename-validation-failed");
      detailStatus = 503;
      for (let i = 0; i < 3; i++) await tick();
      await page.getByRole("button", { name: "Retry draft", exact: true }).waitFor();
      assert.equal(await page.locator(".field").innerText(), attempted);
      assert.equal(await page.getByRole("button", { name: "Save name", exact: true }).isDisabled(), true);
      await capture(page, "rename-read-failed");
      detailStatus = 200;
      await page.getByRole("button", { name: "Retry draft", exact: true }).click();
      await page.getByRole("button", { name: "Save name", exact: true }).waitFor();
      renameFailure = "timeout";
      await page.getByRole("button", { name: "Save name", exact: true }).click();
      await page.getByText("No answer from the device. Tap again to retry the same action.", { exact: true }).waitFor();
      assert.equal(await page.locator(".field").innerText(), attempted);
      await capture(page, "rename-timeout");
      renameFailure = null;
      await page.getByRole("button", { name: "Save name", exact: true }).click();
      await page.getByRole("heading", { name: "Stops in order", exact: true }).waitFor();
      assert.deepEqual(writes, Array.from({ length: 3 }, () => ({ stopId: "stop_0", name: attempted })));
      await capture(page, "rename-success");
    }
    console.log(`PASS ${scenario}`);
  } catch (err) {
    failures.push(`${scenario}: ${err}`);
    console.error(`FAIL ${scenario}: ${err}`);
  } finally { await page.close(); }
}
await browser.close();
await server.close();
assert.deepEqual(failures, [], "driver recovery regressions");
