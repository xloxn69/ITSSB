/** Real parked kiosk flows with seventy fictional students; no deployed data. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";
import type { RosterAction, RosterResponse, RosterStudent } from "../src/students";

const NOW = Date.UTC(2026, 10, 30, 12);
const out = process.env.ROSTER_WORKLOAD_SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });
const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
const browser = await chromium.launch();
let checked = 0;
async function fit(page: Page, name: string) {
  const bad = await page.locator(".page, button, .pager, .item").evaluateAll(elements => elements.filter(el => {
    const rect = el.getBoundingClientRect();
    return rect.width && rect.height && (rect.top < 0 || rect.left < 0 || rect.bottom > innerHeight + 1 || rect.right > innerWidth + 1
      || el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
  }).map(el => ({ text: el.textContent?.slice(0, 80), box: el.getBoundingClientRect().toJSON() })));
  if (out) await page.screenshot({ path: `${out}/${name}.png` });
  assert.deepEqual(bad, [], `No clipped controls or scrolling: ${name}`);
  checked++;
}
try {
  for (const theme of ["light", "dark"] as const) for (const wide of [false, true]) {
    const prefix = `${theme}-${wide ? "wide" : "normal"}`;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: theme });
    page.setDefaultTimeout(5000);
    await page.clock.install({ time: NOW }); await page.clock.pauseAt(NOW);
    await page.addInitScript(() => {
      const tracker = { pending: 0 }; Object.assign(window, { workloadTracker: tracker });
      const original = window.fetch;
      window.fetch = async (...args) => { tracker.pending++; try { const r = await original(...args); await r.clone().text(); return r; } finally { tracker.pending--; } };
    });
    let elapsed = 0; const now = () => NOW + elapsed;
    let locked = false, moving = false, stale = false, loseCorrection = false, refuseCorrection = false, gateCorrection = false, dropCorrection = false;
    let driverId = "fictional_driver";
    const runId = "fictional_run";
    const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
    const students: RosterStudent[] = Array.from({ length: 70 }, (_, i) => ({
      assignmentId: `assignment_${String(i).padStart(3, "0")}`,
      studentDisplayName: i === 33 ? `Alex ${"Fictional Long Name ".repeat(5)}` : `${i % 2 ? "Alex" : "Robin"} Example ${String(i).padStart(3, "0")}`,
      stopId: `stop_${Math.floor(i / 10)}`, stopLabel: `Example stop ${Math.floor(i / 10) + 1}`, stopSequence: Math.floor(i / 10),
      seatLabel: i % 2 ? null : "4A", driverNote: null,
      checkIn: i === 32 ? { checkInId: "student_claim", status: "boarded", source: "student_qr_claim", recordedAtMs: NOW - 1000, receivedAtMs: NOW } : null,
    }));
    const actions: RosterAction[] = [{ requestId: "removed", type: "removeAssignment", assignmentId: "removed_assignment", studentDisplayName: "Taylor Removed Example",
      runId, sync: "synced", result: "accepted", code: null, problem: null, checkIn: null, capturedAtMs: NOW, details: { reason: "Fictional move" } }];
    const writes: Record<string, unknown>[] = [];
    const roster = (): RosterResponse => ({ runId, routeVersionId: "fictional_route", students: structuredClone(students), actions: structuredClone(actions),
      fetchedAtMs: NOW, ageMs: now() - NOW, stale, staleReason: stale ? "School server unavailable. Last saved roster." : null });
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {}, status = 200;
      if (path === "/api/session") body = { csrfToken: "fictional", driver: locked ? null : { driverId, displayName: "Dana Example" }, routes: [], drivers: [], lockoutRemainingS: 0 };
      if (path === "/api/status") body = snapshot({ generatedAtMs: now(), run: { runId, state: "active" },
        session: { unlocked: !locked, driverName: "Dana Example", driverId },
        motion: { state: moving ? "moving" : "stopped", parked: !moving },
        gps: { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 100, lastValidFixAgeMs: 100, lastValidFixCapturedAtMs: now() - 100 },
        capabilities: { showStudents: { available: true }, showQr: { available: true } } });
      if (path === "/api/map") status = 403;
      if (path === "/api/stop") body = { ...roster(), stops: students.filter((_, i) => i % 10 === 0).map(s => ({ stopId: s.stopId, label: s.stopLabel, sequence: s.stopSequence })),
        position: "fresh", nearStop: { stopId: "stop_3", label: "Example stop 4", sequence: 3, distanceM: 12 }, nearestStop: null, nearRadiusM: 75 };
      if (path === "/api/roster") {
        const response = roster();
        body = response;
      }
      if (path === "/api/roster-actions") {
        const command = route.request().postDataJSON() as Record<string, unknown>; writes.push(command);
        // A request that never reached the device: nothing is saved, and no answer comes back.
        if (command.type === "correctAttendance" && dropCorrection) { dropCorrection = false; await route.abort("timedout"); return; }
        if (command.type === "correctAttendance" && gateCorrection) { gateCorrection = false; status = 409; body = { error: "NOT_PARKED", message: "Stop safely and confirm parked first." }; }
        else if (command.type === "correctAttendance" && refuseCorrection) { status = 409; body = { error: "CORRECTION_CHANGED", message: "The attendance record changed. Review it before correcting." }; }
        else {
          let action = actions.find(a => a.requestId === command.requestId);
          if (!action) {
            const student = students.find(s => s.assignmentId === command.assignmentId)!;
            action = { requestId: String(command.requestId), type: command.type as RosterAction["type"], assignmentId: student.assignmentId,
              studentDisplayName: student.studentDisplayName, runId, sync: "synced", result: "accepted", code: null, problem: null,
              checkIn: { checkInId: `record_${writes.length}`, status: command.status as "boarded" | "not_boarded", source: command.type === "correctAttendance" ? "staff_correction" : "staff_recorded", recordedAtMs: now(), receivedAtMs: now() + writes.length },
              capturedAtMs: now(), details: { status: command.status as "boarded" | "not_boarded", reason: command.reason as string } };
            actions.push(action);
          }
          body = { action };
          if (command.type === "correctAttendance" && loseCorrection) { loseCorrection = false; await route.abort("timedout"); return; }
        }
      }
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    const idle = () => (window as unknown as { workloadTracker: { pending: number } }).workloadTracker.pending === 0;
    async function tick(ms: number) { for (let i = 0; i < ms; i += 1000) { await page.waitForFunction(idle); elapsed += Math.min(1000, ms - i); await page.clock.runFor(Math.min(1000, ms - i)); await page.waitForFunction(idle); } }
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const rows = () => page.locator(".roster .student");
    async function filters() { await button("Find / filter").click(); await page.locator(".roster-filters").waitFor(); }
    async function search(name: string) { await filters(); await button("Search by name").click(); await page.getByRole("textbox", { name: "Student name" }).fill(name); await button("Show matches").click(); }
    try {
      await page.goto(server.resolvedUrls!.local[0]!);
      if (wide) await page.addStyleTag({ content: ':root { --font-family: "DejaVu Sans", Verdana, sans-serif; }' });
      await button("At this stop").click(); await page.getByRole("heading", { name: "Stopped near Example stop 4" }).waitFor();
      await button("Show students").click(); await rows().first().waitFor();
      assert.match(await page.locator(".roster-meta").innerText(), /Example stop 4/);
      assert.match(await page.locator(".roster .pager").innerText(), /\/ 10/);
      assert.deepEqual(await rows().locator(".muted").allTextContents(), ["Stop 4: Example stop 4", "Stop 4: Example stop 4"]);
      await fit(page, `${prefix}-current-stop`);
      await button("All students").click();
      for (let i = 0; i < 15; i++) await button("Next").click();
      await filters(); await fit(page, `${prefix}-filters`); await button("Search by name").click();
      await fit(page, `${prefix}-search-keyboard`); await page.getByRole("textbox", { name: "Student name" }).fill("Alex Example 031"); await button("Show matches").click();
      assert.equal(await rows().count(), 1); assert.match(await rows().innerText(), /Alex Example 031/);
      await fit(page, `${prefix}-search-match`);
      await filters(); await button("Clear all filters").click();
      assert.match(await rows().first().innerText(), /Alex Example 001/); // Old far-page cursor must not return.
      await search("Alex");
      assert.match(await page.locator(".roster-meta").innerText(), /35 matching/);
      await fit(page, `${prefix}-duplicate-first-names`);
      await filters(); await button("Clear all filters").click(); await filters();
      await button("Needs record").click(); await button("Show students").click();
      assert.match(await page.locator(".roster-meta").innerText(), /69 matching/);
      await filters(); await button("Needs attention").click(); await button("Show students").click();
      assert.equal(await rows().count(), 1); assert.match(await rows().innerText(), /Taylor Removed Example/);
      await rows().getByRole("button", { name: "Details" }).click(); await page.getByText("Not on the current roster. Previous changes are retained below.", { exact: true }).waitFor();
      await fit(page, `${prefix}-removed-history`); await page.getByRole("button", { name: /Back$/ }).click();
      await filters(); await button("Clear all filters").click(); await search("Example 031");
      await rows().getByRole("button", { name: "Record boarding", exact: true }).click();
      await button("Undo tap").waitFor(); await fit(page, `${prefix}-saved-tap`);
      await button("Undo tap").click(); await fit(page, `${prefix}-undo-confirmation`);
      loseCorrection = true;
      await button("Record not boarded").click();
      await page.getByText("No answer from the device. Tap again to retry the same change.", { exact: true }).waitFor();
      await tick(21_000); await fit(page, `${prefix}-unanswered-correction`);
      await button("Retry same correction").click(); await page.locator(".roster-page").waitFor();
      assert.deepEqual(writes[2], writes[1]); assert.equal(writes[1]?.expectedCurrentCheckInId, "record_1");
      assert.equal(actions.length, 3); assert.match(await rows().innerText(), /Not boarded · Staff correction/);
      await fit(page, `${prefix}-corrected-record`);
      // A full correction keeps the record the driver reviewed; a newer record is never corrected unseen.
      await rows().getByRole("button", { name: "Details" }).click(); await button("Correct attendance").click();
      assert.match(await page.locator(".student-form").innerText(), /Correcting: Not boarded · Staff correction/);
      const reasonBox = () => page.getByRole("textbox", { name: "Correction reason" });
      await reasonBox().fill("Checked with the office");
      students[31]!.checkIn = { checkInId: "office_newer", status: "boarded", source: "staff_correction", recordedAtMs: now(), receivedAtMs: now() + 1_000_000 };
      await tick(4000);
      await page.getByText(/^Changed while open\. Now: Boarded · Staff correction\./).waitFor();
      assert.equal(await button("Save correction").count(), 0); // nothing can be saved against the unseen record
      assert.equal(await reasonBox().inputValue(), "Checked with the office");
      await fit(page, `${prefix}-correction-changed`);
      const reviewedAt = writes.length;
      await button("Review the new record").click();
      assert.match(await page.locator(".student-form").innerText(), /Correcting: Boarded · Staff correction/);
      loseCorrection = true; await button("Save correction").click();
      await page.getByText("No answer from the device. Tap again to retry the same change.", { exact: true }).waitFor();
      await button("Retry same correction").waitFor();
      assert.equal(await reasonBox().count(), 0); // the unanswered command is frozen
      await fit(page, `${prefix}-correction-unanswered`);
      const back = () => page.getByRole("button", { name: /Back$/ }).click();
      async function openCorrectionFor(searchTerm: string) {
        await filters(); await button("Clear all filters").click(); await search(searchTerm);
        await rows().getByRole("button", { name: "Details" }).click(); await button("Correct attendance").click();
      }
      await back(); await back();
      students[34]!.checkIn = { ...students[32]!.checkIn!, checkInId: "student_claim_34" };
      await tick(4000);
      await openCorrectionFor("Example 034");
      assert.match(await page.locator(".student-form").innerText(), /Correcting: Boarded · Student checked in/);
      await reasonBox().fill("Checked the bus roster");
      await button("Save correction").click(); await button("Correct attendance").waitFor();
      const second = writes[reviewedAt + 1];
      assert.equal(second?.expectedCurrentCheckInId, "student_claim_34");
      await back();
      await openCorrectionFor("Example 031");
      assert.match(await page.locator(".student-form").innerText(), /Correcting: Boarded · Staff correction/);
      await fit(page, `${prefix}-correction-resumed-after-another-student`);
      await button("Retry same correction").click(); await button("Correct attendance").waitFor();
      assert.deepEqual(writes[reviewedAt + 2], writes[reviewedAt]);
      assert.equal(writes[reviewedAt]?.expectedCurrentCheckInId, "office_newer");
      assert.equal(writes[reviewedAt]?.reason, "Checked with the office");
      // A gate refusal (not parked) answers nothing about the saved request: the same correction stays.
      await back();
      students[36]!.checkIn = { ...students[32]!.checkIn!, checkInId: "student_claim_36" };
      await tick(4000);
      await openCorrectionFor("Example 036");
      await reasonBox().fill("Checked the paper list");
      loseCorrection = true; await button("Save correction").click(); await button("Retry same correction").waitFor();
      const frozenAt = writes.length - 1;
      gateCorrection = true; await button("Retry same correction").click();
      await page.getByText("Stop safely and confirm parked first.", { exact: true }).waitFor();
      await button("Retry same correction").waitFor(); assert.equal(await reasonBox().count(), 0);
      await fit(page, `${prefix}-correction-gate-refused`);
      // Locking and unlocking as the same driver keeps it; another driver never sees it.
      async function reopenAfterUnlock() {
        // Unlocking returns to the page with nothing selected: back to the roster, then the student.
        for (let i = 0; i < 5 && await page.locator(".roster-page").count() === 0; i++) {
          if (await button("Show students").count()) await button("Show students").click();
          else if (await button("At this stop").count()) await button("At this stop").click();
          else await page.getByRole("button", { name: /Back$/ }).click();
        }
        await tick(4000); await rows().first().waitFor();
        await openCorrectionFor("Example 036");
      }
      locked = true; await tick(2000); assert.equal(await page.getByText(/Alex Example/).count(), 0);
      driverId = "other_fictional_driver"; locked = false; await tick(2000);
      await reopenAfterUnlock();
      assert.equal(await button("Retry same correction").count(), 0); await reasonBox().waitFor();
      locked = true; await tick(2000); driverId = "fictional_driver"; locked = false; await tick(2000);
      await reopenAfterUnlock();
      await button("Retry same correction").click(); await button("Correct attendance").waitFor();
      assert.deepEqual(writes.slice(frozenAt), [writes[frozenAt], writes[frozenAt], writes[frozenAt]]);
      await page.getByRole("button", { name: /Back$/ }).click();
      // An unanswered undo keeps its exact retry after another student's tap replaces the shortcut.
      await filters(); await button("Clear all filters").click(); await search("Example 039");
      await rows().getByRole("button", { name: "Record boarding", exact: true }).click(); await button("Undo tap").click();
      loseCorrection = true; await button("Record not boarded").click();
      await page.getByText("No answer from the device. Tap again to retry the same change.", { exact: true }).waitFor();
      const undoAt = writes.length - 1;
      await page.getByRole("button", { name: /Back$/ }).click();
      await filters(); await button("Clear all filters").click(); await search("Example 041");
      await rows().getByRole("button", { name: "Record boarding", exact: true }).click(); await button("Undo tap").waitFor();
      await openCorrectionFor("Example 039");
      assert.equal(await reasonBox().count(), 0); assert.match(await page.locator(".student-form").innerText(), /Reason: Recorded the wrong attendance/);
      await fit(page, `${prefix}-undo-retry-in-details`);
      await button("Retry same correction").click(); await button("Correct attendance").waitFor();
      assert.deepEqual(writes[writes.length - 1], writes[undoAt]);
      await page.getByRole("button", { name: /Back$/ }).click();
      // A full-form correction that never reached the device: Undo for the same tap opens it, never sends it unseen.
      await filters(); await button("Clear all filters").click(); await search("Example 043");
      await rows().getByRole("button", { name: "Record boarding", exact: true }).click(); await button("Undo tap").waitFor();
      await rows().getByRole("button", { name: "Details" }).click(); await button("Correct attendance").click();
      await reasonBox().fill("Checked the seating chart");
      dropCorrection = true; await button("Save correction").click(); await button("Retry same correction").waitFor();
      const heldAt = writes.length - 1;
      await page.getByRole("button", { name: /Back$/ }).click(); await page.getByRole("button", { name: /Back$/ }).click();
      await button("Undo tap").click();
      await page.getByText("A correction for this student is waiting for the device's answer.", { exact: true }).waitFor();
      await fit(page, `${prefix}-undo-opens-waiting-correction`);
      await button("Open waiting correction").click();
      assert.match(await page.locator(".student-form").innerText(), /Reason: Checked the seating chart/);
      await button("Retry same correction").click(); await button("Correct attendance").waitFor();
      assert.deepEqual(writes[writes.length - 1], writes[heldAt]);
      await page.getByRole("button", { name: /Back$/ }).click();
      await filters(); await button("Clear all filters").click(); await search("Example 035");
      await rows().getByRole("button", { name: "Record boarding", exact: true }).click(); await button("Undo tap").click();
      refuseCorrection = true; await button("Record not boarded").click();
      await page.getByText("The attendance record changed. Review it before correcting.", { exact: true }).waitFor();
      await fit(page, `${prefix}-refused-correction`); assert.equal(await button("Undo tap").count(), 0);
      await filters(); await button("Clear all filters").click(); await search("Example 037");
      await rows().getByRole("button", { name: "Record boarding", exact: true }).click(); await button("Undo tap").waitFor();
      await tick(21_000); assert.equal(await button("Undo tap").count(), 0);
      await filters(); await button("Clear all filters").click();
      await search("Fictional Long Name"); await fit(page, `${prefix}-long-name-row`);
      await rows().getByRole("button", { name: "Details" }).click(); await fit(page, `${prefix}-long-name-details`);
      await page.getByRole("button", { name: /Back$/ }).click(); await filters(); await button("Clear all filters").click();
      await search("Example 032"); assert.match(await rows().innerText(), /Student checked in/);
      await rows().getByRole("button", { name: "Details" }).click(); await fit(page, `${prefix}-student-provenance`);
      await page.getByRole("button", { name: /Back$/ }).click(); await filters(); await button("Clear all filters").click();
      stale = true; await tick(4000); await fit(page, `${prefix}-stale-cache`);
      const beforeMove = writes.length; moving = true; await tick(1000);
      assert.equal(await page.getByRole("textbox", { name: "Student name" }).count(), 0); assert.equal(await page.locator(".roster-page").count(), 0);
      assert.equal(writes.length, beforeMove); moving = false; await tick(1000);
      locked = true; await tick(1000); assert.equal(await page.getByText(/Alex Example/).count(), 0);
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
  console.log(`PASS: ${checked} mounted roster workload states across both themes/fonts; current-stop, filters, search, undo, reviewed-record corrections, immutable retry across gate refusals and lock, refusal, expiry and motion/lock gates.`);
} finally { await browser.close(); await server.close(); }
