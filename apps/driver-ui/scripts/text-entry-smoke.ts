/** Production kiosk editors with fictional local responses and controlled polling. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";
import type { RosterStudent } from "../src/students";

const NOW = Date.UTC(2026, 10, 30, 12);
const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
const browser = await chromium.launch();
const out = process.env.TEXT_ENTRY_SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });
const failures: string[] = [];
let checks = 0;

async function capture(page: Page, name: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const overflow = await page.locator(".page").evaluate(el => el.scrollHeight > el.clientHeight + 1);
    if (out) await page.screenshot({ path: join(out, `text-entry-${name}-${colorScheme}.png`) });
    assert.equal(overflow, false, `${name}/${colorScheme} fits without scrolling: ${JSON.stringify(await page.locator(".page, .keyboard, .keyboard-meta, .keyboard-input, .keyboard-keys, .page > .row, .page > .split").evaluateAll(els => els.map(el => ({class: el.className, height: el.clientHeight, scroll: el.scrollHeight, top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom}))))}`);
    const outside = await page.locator("button, input, select").evaluateAll(elements => elements.filter(el => {
      const r = el.getBoundingClientRect();
      return r.width && r.height && (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth);
    }).map(el => el.getAttribute("aria-label") ?? el.textContent));
    assert.deepEqual(outside, [], `${name}/${colorScheme} keeps every control on screen`);
  }
}

try {
  for (const scenario of ["route", "student", "rename"] as const) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, hasTouch: true });
    page.setDefaultTimeout(3000);
    if (process.env.SCREENSHOT_FONT) await page.addInitScript(font => {
      addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = `:root { --font-family: ${font} !important; }`;
        document.head.append(style);
      });
    }, process.env.SCREENSHOT_FONT);
    await page.addInitScript(() => {
      const requests = { pending: 0 };
      Object.assign(window, { textRequests: requests });
      const original = window.fetch;
      window.fetch = async (...args) => {
        requests.pending++;
        try { const response = await original(...args); await response.clone().text(); return response; }
        finally { requests.pending--; }
      };
    });
    await page.clock.install({ time: NOW });
    await page.clock.pauseAt(NOW);
    let moving = false, locked = false, statusReads = 0;
    const writes: Record<string, unknown>[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const student: RosterStudent = {
      assignmentId: "fictional_student", studentDisplayName: "Sam Example", stopId: "fictional_stop",
      stopLabel: "Example Oak", stopSequence: 0, seatLabel: null, driverNote: null,
      checkIn: { checkInId: "fictional_check", status: "boarded", source: "staff_recorded", recordedAtMs: NOW, receivedAtMs: NOW },
    };
    const draft = {
      draftId: "fictional_draft", name: "Example morning route", direction: "to_school", status: "finished",
      submission: "not_submitted", startedAtMs: NOW - 120000, finishedAtMs: NOW - 60000,
      pointCount: 3, gapCount: 0, lastPointCapturedAtMs: NOW - 60000, stopCount: 1, path: [],
      stops: [{ stopId: "fictional_stop", position: 1, name: "Example Oak", latitude: 34.1, longitude: -83.98, capturedAtMs: NOW - 90000 }],
    };
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {}, status = 200;
      if (route.request().method() === "POST") {
        writes.push(route.request().postDataJSON());
        status = 409;
        body = { error: "FICTIONAL_REFUSAL", message: "Fictional save refused; keep your draft." };
      } else if (path === "/api/session") body = { csrfToken: "fictional", driver: { driverId: "demo", displayName: "Dana Driver" }, drivers: [], routes: [], lockoutRemainingS: 0 };
      else if (path === "/api/status") {
        statusReads++;
        body = snapshot({ generatedAtMs: Date.now(), process: { bootId: "fictional_boot", uptimeS: 60 },
          gps: { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 100, lastValidFixAgeMs: 100, lastValidFixCapturedAtMs: Date.now() - 100 },
          session: { unlocked: !locked, driverName: "Dana Driver" }, motion: { state: moving ? "moving" : "stopped", parked: !moving },
          run: scenario === "student" ? { runId: "fictional_run", state: "active" } : null,
          capabilities: { showStudents: { available: true }, recordRoute: { available: true } } });
      } else if (path === "/api/roster") body = { students: [student], actions: [], runId: "fictional_run", routeVersionId: "fictional_route", routeLabel: "Example route", ageMs: 0, stale: false };
      else if (path === `/api/recordings/${draft.draftId}`) body = draft;
      else if (path.startsWith("/api/recordings")) body = { drafts: scenario === "rename" ? [{ ...draft, archived: false }] : [], total: scenario === "rename" ? 1 : 0, nextCursor: null, checked: true, problem: null };
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    const idle = () => (window as unknown as { textRequests: { pending: number } }).textRequests.pending === 0;
    async function tick(ms = 4000): Promise<void> {
      for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
        await page.waitForFunction(idle);
        await page.clock.runFor(Math.min(1000, ms - elapsed));
        await page.waitForFunction(idle);
      }
    }
    async function check(name: string, action: () => Promise<void>): Promise<void> {
      await action(); checks++; console.log(`PASS ${scenario}: ${name}`);
    }
    try {
      await page.goto(server.resolvedUrls!.local[0]!);
      if (scenario === "student") {
        await page.getByRole("button", { name: "Show Students", exact: true }).click();
        await page.getByRole("button", { name: "Details", exact: true }).click();
        await page.getByRole("button", { name: "Edit seat and note", exact: true }).click();
        await page.getByRole("button", { name: "Note for drivers", exact: true }).click();
      } else {
        await page.getByRole("button", { name: "Saved routes", exact: true }).click();
        if (scenario === "rename") {
          await page.locator(".item").filter({ hasText: draft.name }).click();
          await page.getByRole("button", { name: "Edit stops", exact: true }).click();
          await page.getByRole("button", { name: "Rename", exact: true }).click();
        } else await page.getByRole("button", { name: "Record a new route", exact: true }).click();
      }
      const field = page.getByRole("textbox");
      await field.waitFor();
      await check("native mixed-case and Unicode text", async () => {
        await field.fill("St. John's / 3rd — École");
        assert.equal(await field.inputValue(), "St. John's / 3rd — École");
        await capture(page, `${scenario}-mixed-text`);
      });
      await check("poll retains native selection and input identity", async () => {
        await field.evaluate((el: HTMLInputElement) => { el.focus(); el.setSelectionRange(4, 10); });
        const original = await field.elementHandle();
        const before = statusReads;
        await tick();
        assert.ok(statusReads > before);
        assert.equal(await original!.evaluate(el => el.isConnected && el === document.activeElement), true);
        assert.deepEqual(await field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]), [4, 10]);
      });
      await check("virtual key replaces selection at caret", async () => {
        await page.getByRole("button", { name: "X", exact: true }).tap();
        assert.equal(await field.inputValue(), "St. X / 3rd — École");
        await page.getByRole("button", { name: "Move cursor left", exact: true }).tap();
        await page.getByRole("button", { name: "Delete previous character or selection", exact: true }).tap();
        assert.equal(await field.inputValue(), "St.X / 3rd — École");
      });
      await check("deletion respects graphemes and physical caret editing", async () => {
        await field.fill("A👨‍👩‍👧‍👦éB");
        await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(el.value.length - 1, el.value.length - 1));
        const remove = page.getByRole("button", { name: "Delete previous character or selection", exact: true });
        await remove.tap();
        assert.equal(await field.inputValue(), "A👨‍👩‍👧‍👦B");
        await remove.tap();
        assert.equal(await field.inputValue(), "AB");
        await field.press("Home");
        await field.press("ArrowRight");
        await field.pressSequentially(".");
        assert.equal(await field.inputValue(), "A.B");
        const max = scenario === "student" ? 200 : 60;
        await field.fill("x".repeat(max - 1) + "😀");
        assert.equal(await field.inputValue(), "x".repeat(max - 1), "the length limit never splits a surrogate pair");
      });
      await check("virtual case, punctuation and accents survive polling", async () => {
        await field.fill("");
        await page.getByRole("button", { name: "Lowercase or uppercase letters", exact: true }).tap();
        await tick();
        await page.getByRole("button", { name: "a", exact: true }).tap();
        await page.getByRole("button", { name: "Numbers and punctuation", exact: true }).tap();
        await page.getByRole("button", { name: "'", exact: true }).tap();
        await page.getByRole("button", { name: "Accented letters", exact: true }).tap();
        await page.getByRole("button", { name: "é", exact: true }).tap();
        assert.equal(await field.inputValue(), "a'é");
        await capture(page, `${scenario}-accents`);
      });
      await check("composition survives polling then commits", async () => {
        await field.fill("A");
        await field.evaluate((el: HTMLInputElement) => {
          el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
          el.value = "A車";
          el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
        });
        await tick();
        assert.equal(await field.inputValue(), "A車");
        await field.evaluate(el => el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
        await tick();
        assert.equal(await field.inputValue(), "A車");
        assert.ok((await page.locator(".field").allTextContents()).join(" ").includes("A車"));
      });
      await check("long Clear confirms, cursor action cancels confirmation", async () => {
        await field.fill("Example text worth keeping");
        await page.getByRole("button", { name: "Clear text", exact: true }).tap();
        assert.equal(await field.inputValue(), "Example text worth keeping");
        await page.getByRole("button", { name: "Move cursor left", exact: true }).tap();
        assert.equal(await page.getByRole("button", { name: "Confirm clear text", exact: true }).count(), 0);
        await page.getByRole("button", { name: "Clear text", exact: true }).tap();
        await capture(page, `${scenario}-clear-confirmation`);
        await page.getByRole("button", { name: "Confirm clear text", exact: true }).tap();
        assert.equal(await field.inputValue(), "");
      });
      await check("max length fits and retains draft after refusal", async () => {
        const max = scenario === "student" ? 200 : 60;
        const text = "é".repeat(max - 2) + "車x";
        await field.fill(text);
        assert.equal(await page.locator(".keyboard-count").innerText(), "0 left");
        await page.getByRole("button", { name: scenario === "student" ? "Save seat and note" : scenario === "rename" ? "Save name" : "Start recording", exact: true }).click();
        await page.getByText("Fictional save refused; keep your draft.", { exact: true }).waitFor();
        assert.equal(await field.inputValue(), text);
        assert.equal(writes.at(-1)![scenario === "student" ? "driverNote" : "name"], text);
        await tick();
        assert.equal(await field.inputValue(), text);
        await capture(page, `${scenario}-max-refused`);
      });
      if (scenario === "student") {
        await check("field switch resets keyboard context and keeps both drafts", async () => {
          await field.fill("Note for next driver");
          await page.getByRole("button", { name: "Seat", exact: true }).click();
          assert.equal(await field.inputValue(), "");
          await field.fill("12-A");
          await page.getByRole("button", { name: "Note for drivers", exact: true }).click();
          assert.equal(await field.inputValue(), "Note for next driver");
        });
        await page.locator(".back").click();
        await page.getByRole("button", { name: "Correct attendance", exact: true }).click();
        const reason = page.getByRole("combobox", { name: "Common correction reason" });
        await check("common reasons and Other use the same editable value", async () => {
          await reason.selectOption({ label: "Tapped the wrong student" });
          await tick();
          assert.equal(await reason.inputValue(), "Tapped the wrong student");
          assert.equal(await field.inputValue(), "Tapped the wrong student");
          await reason.selectOption({ label: "Recorded the wrong attendance" });
          assert.equal(await field.inputValue(), "Recorded the wrong attendance");
          await reason.selectOption("");
          await field.fill("Checked with Émile's teacher.");
          await tick();
          assert.equal(await field.inputValue(), "Checked with Émile's teacher.");
          await capture(page, "correction-custom");
          await page.getByRole("button", { name: "Save correction", exact: true }).click();
          await page.getByText("Fictional save refused; keep your draft.", { exact: true }).waitFor();
          assert.equal(writes.at(-1)!.reason, "Checked with Émile's teacher.");
          assert.equal(await field.inputValue(), "Checked with Émile's teacher.");
        });
        await page.locator(".back").click();
        await page.getByRole("button", { name: "Remove", exact: true }).click();
        await field.fill("Different route / school confirmed.");
        await capture(page, "removal-reason");
      }
      await check("motion or lock removes editable controls", async () => {
        moving = scenario !== "rename";
        locked = !moving;
        await tick();
        assert.equal(await page.getByRole("textbox").count(), 0);
        await page.locator(`[data-screen="${locked ? "D04" : scenario === "student" ? "D13" : "D05"}"]`).waitFor();
      });
      assert.deepEqual(errors, []);
    } catch (error) { failures.push(`${scenario}: ${error}`); }
    finally { await page.close(); }
  }
} finally { await browser.close(); await server.close(); }
assert.deepEqual(failures, [], "driver text entry regressions");
console.log(`PASS ${checks} text-entry scenarios`);
