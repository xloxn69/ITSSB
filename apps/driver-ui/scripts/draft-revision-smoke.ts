/** Mounted revision workflow with fictional local-service answers. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";
import type { DraftDetail } from "../src/snapshot";
const out = process.env.REVISION_CAPTURES;
if (out) mkdirSync(out, { recursive: true });
const server = await createServer({ server: { port: 5193, strictPort: true } });
await server.listen();
const browser = await chromium.launch();
const NOW = Date.now();
let cases = 0;
try {
  for (const colorScheme of ["light", "dark"] as const) for (const wide of [false, true]) for (const maximum of (process.env.REVISION_MAXIMUM_ONLY ? [true] : [false, true])) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme });
    page.setDefaultTimeout(5000);
    const original: DraftDetail = {
      draftId: "fictional_original", name: maximum ? "車".repeat(60) : "Cedar Morning", direction: "to_school", status: "finished", submission: "rejected",
      submissionDetail: { requestId: "fictional_submission", queuedAtMs: NOW - 60000, attempts: 1, waitingReason: null, code: null,
        problem: null, decisionReason: maximum ? "停".repeat(300) : "Rename Stop 2 to Cedar Corner.", reviewedAtMs: NOW - 30000, reviewCheckedAtMs: NOW - 1000 },
      startedAtMs: NOW - 300000, finishedAtMs: NOW - 200000, pointCount: 3, gapCount: 0, lastPointCapturedAtMs: NOW - 201000, stopCount: 2,
      path: [0, 1, 2].map(i => ({ latitude: 34.1 + i * .001, longitude: -83.98, capturedAtMs: NOW - 300000 + i * 1000, gapBefore: false })),
      stops: [1, 2].map(i => ({ stopId: `fictional_stop_${i}`, position: i, name: `Stop ${i}`, latitude: 34.1 + i * .001, longitude: -83.98, capturedAtMs: NOW - 300000 + i * 1000 })),
    };
    const originalBytes = JSON.stringify(original);
    let revision: DraftDetail | null = null, rejectedAnswer = true, moving = false, locked = false;
    let driverId = "fictional_driver", bootId = "fictional_boot";
    const requests: string[] = [], errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/api/**", async route => {
      const url = new URL(route.request().url()), path = url.pathname;
      let body: unknown = {};
      if (path === "/api/session") body = { csrfToken: "fictional", driver: { driverId, displayName: "Dana Example" }, drivers: [], routes: [], lockoutRemainingS: 0 };
      else if (path === "/api/status") body = snapshot({ generatedAtMs: Date.now(), process: { ...snapshot().process, bootId }, session: { unlocked: !locked, driverName: locked ? null : "Dana Example" },
        motion: { state: moving ? "moving" : "stopped", parked: !moving }, capabilities: { recordRoute: { available: true }, reviseRoute: { available: true }, submitRoute: { available: true } } });
      else if (path === "/api/recordings/library" || path === "/api/recordings/review-status" || path === "/api/recordings") body = { drafts: [original], total: 1, nextCursor: null, checked: true, problem: null };
      else if (path.endsWith("/revise")) {
        requests.push(route.request().postData()!);
        revision ??= { ...structuredClone(original), draftId: "fictional_revision", submission: "not_submitted", submissionDetail: null,
          revision: { sourceDraftId: original.draftId, createdAtMs: NOW, decisionReason: original.submissionDetail!.decisionReason },
          stops: original.stops.map(s => ({ ...s, stopId: `new_${s.stopId}` })) };
        if (rejectedAnswer) { rejectedAnswer = false; await route.abort("timedout"); return; }
        if (requests.length === 2) {
          await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "LOCKED", message: "Unlock driver before retrying." }) });
          return;
        }
        body = revision;
      } else if (path.includes("/stops/")) {
        const stop = revision!.stops.find(s => s.stopId === path.split("/").at(-1))!;
        stop.name = route.request().postDataJSON().name;
        body = { stops: revision!.stops };
      } else if (path.endsWith("/submit")) { revision!.submission = "pending"; body = revision; }
      else if (path === `/api/recordings/${original.draftId}`) body = original;
      else if (path === "/api/recordings/fictional_revision") body = revision;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    const prefix = `${colorScheme}-${wide ? "wide" : "normal"}-${maximum ? "maximum" : "standard"}`;
    async function check(name: string) {
      const problems = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".page, button, h1, .banner, .muted, .draft-feedback")]
        .filter(el => el.getBoundingClientRect().height > 0)
        .filter(el => {
          const r = el.getBoundingClientRect();
          return r.top < 0 || r.bottom > innerHeight + 1 || r.left < 0 || r.right > innerWidth + 1 || el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
        }).map(el => ({ text: el.textContent?.slice(0, 80), bounds: el.getBoundingClientRect().toJSON() })));
      if (out) await page.screenshot({ path: `${out}/${prefix}-${name}.png` });
      assert.deepEqual(problems, [], `${prefix}/${name} fits`);
      cases++;
    }
    try {
      await page.goto("http://localhost:5193");
      if (wide) await page.addStyleTag({ content: ':root { --font-family: "DejaVu Sans", Verdana, sans-serif; }' });
      await page.locator("[data-screen=D05]").waitFor();
      await page.getByRole("button", { name: "Saved routes", exact: true }).click();
      await page.locator(".item").filter({ hasText: original.name }).click();
      await page.getByRole("button", { name: "Create revision", exact: true }).waitFor();
      await page.getByRole("region", { name: "School feedback", exact: true }).waitFor();
      assert.equal(await page.locator(".draft-feedback p").innerText(), original.submissionDetail!.decisionReason);
      await check("rejected");
      await page.getByRole("button", { name: "View stops", exact: true }).click();
      const originalRename = page.getByRole("button", { name: "Rename", exact: true });
      assert.equal(await originalRename.count(), original.stops.length);
      for (const control of await originalRename.all()) assert.equal(await control.isDisabled(), true);
      await check("original-frozen-stops");
      await page.locator(".page > .row > .btn.back").click();
      await page.getByRole("button", { name: "Review status", exact: true }).click();
      await page.getByRole("button", { name: "Create revision", exact: true }).waitFor();
      await page.getByRole("button", { name: "Create revision", exact: true }).click();
      await page.getByText("No answer from the device. Tap again to retry the same action.", { exact: true }).waitFor();
      await check("lost-answer");
      await page.getByRole("button", { name: "Create revision", exact: true }).click();
      await page.getByText("Unlock driver before retrying.", { exact: true }).waitFor();
      await check("retry-refused");
      await page.getByRole("button", { name: "Create revision", exact: true }).click();
      await page.getByRole("button", { name: "Original review", exact: true }).waitFor();
      assert.equal(requests.length, 3);
      assert.equal(new Set(requests).size, 1, "Lost answer and later access refusal must retain the same command identity");
      await check("editable-copy");
      await page.getByRole("button", { name: "Edit stops", exact: true }).click();
      await page.locator(".item").filter({ hasText: "2. Stop 2" }).getByRole("button", { name: "Rename", exact: true }).click();
      await page.getByRole("textbox", { name: "Edit stop name" }).fill("Cedar Corner");
      await page.getByRole("button", { name: "Save name", exact: true }).click();
      await page.getByText("2. Cedar Corner", { exact: true }).waitFor();
      await check("renamed-stop");
      await page.locator(".page > .row > .btn.back").click();
      await page.getByRole("button", { name: "Submit for review", exact: true }).click();
      await page.getByText("Saved on this device. Sending to the school server for review.", { exact: true }).waitFor();
      assert.equal(revision!.submission, "pending");
      await check("resubmitted-pending");
      await page.getByRole("button", { name: "Original review", exact: true }).click();
      await page.getByRole("button", { name: "Create revision", exact: true }).waitFor();
      assert.equal(JSON.stringify(original), originalBytes);
      assert.deepEqual(revision!.path, original.path);
      await check("original-retained");
      rejectedAnswer = true;
      await page.getByRole("button", { name: "Create revision", exact: true }).click();
      await page.getByText("No answer from the device. Tap again to retry the same action.", { exact: true }).waitFor();
      const unansweredDriverRequest = requests.at(-1);
      driverId = "fictional_relief_driver";
      bootId = "fictional_new_session_boot";
      await page.waitForResponse(r => new URL(r.url()).pathname === "/api/session");
      await page.getByRole("button", { name: "Create revision", exact: true }).click();
      await page.getByRole("button", { name: "Original review", exact: true }).waitFor();
      assert.notEqual(requests.at(-1), unansweredDriverRequest, "A different authorized driver must not reuse another driver's unresolved request");
      await check("new-driver-copy");
      await page.getByRole("button", { name: "Original review", exact: true }).click();
      await page.getByRole("button", { name: "Create revision", exact: true }).waitFor();
      moving = true;
      await page.waitForResponse(r => new URL(r.url()).pathname === "/api/status");
      await page.getByRole("button", { name: "Create revision", exact: true }).and(page.locator(":disabled")).waitFor();
      await check("moving-disabled");
      locked = true;
      await page.waitForResponse(r => new URL(r.url()).pathname === "/api/status");
      await page.locator("[data-screen=D04]").waitFor();
      assert.equal(await page.getByRole("button", { name: "Create revision", exact: true }).count(), 0);
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
  console.log(`PASS: ${cases} mounted revision states; retry identity, stop rename, immutable original, capture provenance, motion and lock gates`);
} finally { await browser.close(); await server.close(); }
