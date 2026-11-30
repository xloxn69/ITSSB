/** Real kiosk shell, 70 fictional students, controlled polling and in-progress presses. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";
import type { RosterAction, RosterResponse, RosterStudent } from "../src/students";

const NOW = Date.UTC(2026, 10, 30, 12);
const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
const browser = await chromium.launch();
const out = process.env.ROSTER_SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });
const failures: string[] = [];

async function capture(page: Page, name: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    if (out) await page.screenshot({ path: join(out, `${name}-${colorScheme}.png`) });
    assert.equal(await page.locator(".page").evaluate(el => el.scrollHeight > el.clientHeight + 1), false,
      `${name}/${colorScheme} must fit without scrolling`);
    assert.deepEqual(await page.locator("button").evaluateAll(buttons => buttons.filter(el => {
      const box = el.getBoundingClientRect();
      return box.width && box.height && (box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth);
    }).map(el => el.textContent)), [], `${name}/${colorScheme} controls must fit`);
  }
}

try {
  for (const scenario of ["poll", "insert-before", "insert-between", "remove-before", "remove-target", "pending-target"] as const) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.setDefaultTimeout(4000);
    await page.addInitScript(() => {
      const requests = { pending: 0 };
      Object.assign(window, { rosterRequests: requests });
      const original = window.fetch;
      window.fetch = async (...args) => {
        requests.pending++;
        try { const response = await original(...args); await response.clone().text(); return response; }
        finally { requests.pending--; }
      };
    });
    await page.clock.install({ time: NOW });
    await page.clock.pauseAt(NOW);
    const students: RosterStudent[] = Array.from({ length: 70 }, (_, i) => ({
      assignmentId: `student_${String(i + 1).padStart(3, "0")}`,
      studentDisplayName: `Student ${String(i + 1).padStart(3, "0")} Example`,
      stopId: "fictional_stop", stopLabel: "Example Oak", stopSequence: 0,
      seatLabel: null, driverNote: null, checkIn: null,
    }));
    const actions: RosterAction[] = [];
    const writes: Record<string, unknown>[] = [];
    let reads = 0;
    let locked = false;
    let moving = false;
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const pending = (assignmentId: string): RosterAction => ({
      requestId: `pending_${assignmentId}`, type: "recordAttendance", assignmentId, runId: "fictional_run",
      studentDisplayName: students.find(student => student.assignmentId === assignmentId)!.studentDisplayName,
      sync: "pending", result: null, code: null, problem: null, checkIn: null, capturedAtMs: NOW,
      details: { status: "boarded" },
    });
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {};
      let status = 200;
      if (path === "/api/session") body = { csrfToken: "fictional", driver: { driverId: "demo", displayName: "Dana Driver" }, drivers: [], routes: [], lockoutRemainingS: 0 };
      else if (path === "/api/status") body = snapshot({
        generatedAtMs: Date.now(), gps: { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 100, lastValidFixAgeMs: 100, lastValidFixCapturedAtMs: Date.now() - 100 },
        network: { status: "online", detail: null, lastCheckedAtMs: Date.now(), lastOnlineAtMs: Date.now() },
        backend: { status: "ok", detail: null, lastOkAtMs: Date.now() },
        run: { runId: "fictional_run", state: "active" }, motion: { state: moving ? "moving" : "stopped", parked: !moving },
        session: { unlocked: !locked, driverName: "Dana Driver" }, capabilities: { showStudents: { available: true }, showQr: { available: true } },
      });
      else if (path === "/api/map") { status = 403; }
      else if (path === "/api/roster") {
        reads++;
        body = { runId: "fictional_run", routeVersionId: "fictional_route", students, fetchedAtMs: NOW,
          ageMs: Date.now() - NOW, stale: false, staleReason: null, actions } satisfies RosterResponse;
      } else if (path === "/api/roster-actions") {
        const data = route.request().postDataJSON() as Record<string, unknown>;
        writes.push(data);
        body = { action: { ...pending(String(data.assignmentId)), requestId: data.requestId } };
      }
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    const idle = () => (window as unknown as { rosterRequests: { pending: number } }).rosterRequests.pending === 0;
    async function tick(ms = 1000): Promise<void> {
      for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
        await page.waitForFunction(idle);
        await page.clock.runFor(Math.min(1000, ms - elapsed));
        await page.waitForFunction(idle);
      }
    }
    try {
      await page.goto(server.resolvedUrls!.local[0]!);
      await page.getByRole("button", { name: "Show Students", exact: true }).click();
      await page.locator(".roster .student").first().waitFor();
      for (let i = 0; i < 29; i++) await page.getByRole("button", { name: "Next", exact: true }).click();
      assert.deepEqual(await page.locator(".roster .student .name").allTextContents(), ["Student 059 Example", "Student 060 Example"]);
      const targetId = scenario === "insert-between" ? "student_060" : "student_059";
      const target = page.locator(".roster .student").filter({ hasText: targetId === "student_060" ? "Student 060 Example" : "Student 059 Example" });
      const button = await target.getByRole("button", { name: "Boarded", exact: true }).elementHandle();
      assert.ok(button);
      await button.focus();
      const box = await button.boundingBox(); assert.ok(box);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      if (scenario === "insert-before") students.unshift({ ...students[0]!, assignmentId: "new_student", studentDisplayName: "A New Example" });
      if (scenario === "insert-between") students.push({ ...students[0]!, assignmentId: "new_student", studentDisplayName: "Student 059 Zed Example" });
      if (scenario === "remove-before") students.shift();
      if (scenario === "remove-target") students.splice(students.findIndex(student => student.assignmentId === targetId), 1);
      // A change earlier in the full roster must not displace the visible controls.
      actions.push(pending(scenario === "pending-target" ? targetId : "student_002"));
      const previousReads = reads;
      await tick(4000);
      assert.ok(reads > previousReads, "the interaction must cross an actual roster poll");
      const keepsTarget = scenario === "poll" || scenario === "insert-before" || scenario === "remove-before";
      if (keepsTarget) {
        assert.equal(await button.evaluate(el => el.isConnected && el === document.activeElement), true,
          `${scenario}: the focused student's control must remain mounted`);
        assert.deepEqual(await page.locator(".roster .student .name").allTextContents(), ["Student 059 Example", "Student 060 Example"]);
      } else {
        assert.equal(await button.evaluate(el => el.isConnected), false,
          `${scenario}: a different student/action must not reuse the pressed control`);
      }
      await page.mouse.up();
      await page.waitForFunction(idle);
      assert.deepEqual(writes.map(write => write.assignmentId), keepsTarget ? [targetId] : [],
        `${scenario}: releasing the original press must never record another student`);
      await page.locator('[data-screen="D17"]').waitFor();
      await capture(page, scenario);
      if (scenario === "insert-before") {
        await page.getByRole("button", { name: "Previous", exact: true }).click();
        await page.getByRole("button", { name: "Next", exact: true }).click();
        assert.equal(await page.locator(".roster .student .name").first().innerText(), "Student 059 Example");
        while (await page.getByRole("button", { name: "Previous", exact: true }).isEnabled()) {
          await page.getByRole("button", { name: "Previous", exact: true }).click();
        }
        const visited = new Set<string>();
        for (;;) {
          for (const name of await page.locator(".roster .student .name").allTextContents()) visited.add(name);
          if (!await page.getByRole("button", { name: "Next", exact: true }).isEnabled()) break;
          await page.getByRole("button", { name: "Next", exact: true }).click();
        }
        assert.deepEqual([...visited].sort(), students.map(student => student.studentDisplayName).sort(),
          "all 71 students remain reachable after insertion before the anchored page");
      }
      if (scenario === "poll") {
        moving = true; await tick();
        await page.locator('[data-screen="D13"]').waitFor();
        assert.equal(await page.locator(".student").count(), 0);
        moving = false; locked = true; await tick();
        assert.equal(await page.locator(".student").count(), 0);
      }
      assert.deepEqual(errors, []);
      console.log(`PASS: ${scenario}`);
    } catch (error) { failures.push(`${scenario}: ${String(error)}`); }
    finally { await page.close(); }
  }
} finally { await browser.close(); await server.close(); }
assert.deepEqual(failures, []);
console.log("PASS: focused roster controls, exact press targets, new/removed rows, pending actions and motion/lock fences");
