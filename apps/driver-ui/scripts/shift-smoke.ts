/** Fictional API responses exercise actual driver setup, PIN controls, motion and screen fit. */
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";
import type { ShiftStatus } from "../src/shifts";
import type { EndedRun } from "../src/snapshot";

const out = process.env.SHIFT_CAPTURES;
if (out) mkdirSync(out, { recursive: true });
const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
const browser = await chromium.launch();
let checks = 0;
async function fit(page: Page, name: string): Promise<void> {
  const problems = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".page, button, h1, h2, p, .pin")]
    .filter(el => el.getBoundingClientRect().height && getComputedStyle(el).visibility !== "hidden")
    .filter(el => { const r = el.getBoundingClientRect(); return r.bottom > innerHeight + 1 || r.right > innerWidth + 1 || r.top < 0 || r.left < 0 || el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1; })
    .map(el => ({ text: el.textContent?.slice(0, 100), rect: el.getBoundingClientRect().toJSON(), size: [el.scrollWidth, el.scrollHeight, el.clientWidth, el.clientHeight] })));
  if (problems.length) throw Error(`Clipped ${name}: ${JSON.stringify(problems)}`);
  const small = await page.locator("[data-screen=D26] button").evaluateAll(buttons => buttons.filter(button => { const r = button.getBoundingClientRect(); return r.width < (button.classList.contains("key") ? 72 : 96) || r.height < (button.classList.contains("key") ? 72 : 96); }).map(button => button.textContent));
  if (small.length) throw Error(`Small shift touch targets ${name}: ${small}`);
  if (out) await page.screenshot({ path: `${out}/${name}.png` });
  checks++;
}
try {
  for (const theme of ["light", "dark"] as const) for (const wide of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: theme });
    page.setDefaultTimeout(4000);
    const prefix = `${theme}-${wide ? "wide" : "normal"}`;
    let moving = false, active = false, locked = true;
    let status: ShiftStatus = { status: "none", available: true };
    const writes: { requestId: string; pin: string; recordingToSave: string | null }[] = [];
    let shiftReads = 0;
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const driver = { driverId: "fictional_driver", displayName: "Dana Example" };
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {};
      if (path === "/api/status") body = snapshot({ generatedAtMs: Date.now(), session: { unlocked: !locked, driverName: locked ? null : driver.displayName }, run: active ? { runId: "fictional_run", state: "active" } : null,
        motion: { state: moving ? "moving" : "stopped", parked: !moving }, capabilities: { manageShift: { available: !active } } });
      else if (path === "/api/session") body = { csrfToken: "fictional_csrf", driver: locked ? null : driver, drivers: status.status === "installed" ? [driver] : [], routes: [], lockoutRemainingS: 0 };
      else if (path === "/api/shift" && route.request().method() === "POST") {
        const payload = route.request().postDataJSON(); writes.push(payload);
        status = { status: "saved", available: true, requestId: payload.requestId, pairingCode: "ABCD234567", offline: true };
        body = status;
      } else if (path === "/api/shift") { shiftReads++; body = status; }
      else if (path === "/api/session/unlock") { locked = false; body = { driver }; }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    try {
      await page.goto(server.resolvedUrls!.local[0]!);
      if (wide) await page.addStyleTag({ content: ':root { --font-family: "DejaVu Sans", Verdana, sans-serif; }' });
      // With no driver shift on this bus, Home leads with setting one up (A2-DRV-05).
      await page.getByRole("button", { name: "Set up shift", exact: true }).click();
      await page.locator("[data-screen=D26]").waitFor();
      await page.getByRole("heading", { name: "No managed shift", exact: true }).waitFor();
      await fit(page, `${prefix}-none`);
      await page.getByRole("button", { name: "Set up shift", exact: true }).click();
      for (const digit of ["4", "8", "2", "9", "1", "6"]) await page.getByRole("button", { name: digit, exact: true }).click();
      await fit(page, `${prefix}-pin`);
      await page.getByRole("button", { name: "Confirm PIN", exact: true }).click();
      for (const digit of ["4", "8", "2", "9", "1", "6"]) await page.getByRole("button", { name: digit, exact: true }).click();
      await fit(page, `${prefix}-confirm`);
      await page.getByRole("button", { name: "Save pairing request", exact: true }).click();
      await page.getByRole("heading", { name: "Saved; waiting to contact school" }).waitFor();
      if (writes.length !== 1 || writes[0]?.pin !== "482916") throw Error("Wrong saved PIN command");
      await fit(page, `${prefix}-saved`);
      const grant = { grantId: "fictional_grant", driverUserId: driver.driverId, driverName: driver.displayName, deviceId: "fictional_bus", issuedAtMs: Date.now(), expiresAtMs: Date.now() + 3600_000,
        routeVersions: Array.from({ length: 20 }, (_, index) => ({ routeVersionId: `route_${index}`, label: `Fictional morning route ${index + 1}` })) };
      for (const state of ["pending", "approved", "downloaded", "installed", "expired", "revoked", "superseded", "refused", "clock_check_required"] as const) {
        status = { status: state, available: true, requestId: writes[0]!.requestId, offline: state === "pending", lastCheckedAgeMs: 12000, remainingMs: 3600_000,
          ...(state === "refused" ? { problem: "Finish the current trip before changing shifts." } : {}),
          ...(state === "pending" ? { pairingCode: "ABCD234567" } : {}), ...(["approved", "downloaded", "installed"].includes(state) ? { grant } : {}) };
        await page.getByRole("button", { name: "Check shift", exact: true }).click();
        await page.waitForFunction(expected => document.querySelector("[data-screen=D26]")?.textContent?.includes(expected), state === "pending" ? "ABCD2 34567" : state === "installed" ? "Shift installed" : state === "downloaded" ? "Downloaded; installation pending" : state === "approved" ? "Approved; waiting for download" : state === "expired" ? "Shift expired" : state === "revoked" ? "Access withdrawn" : state === "superseded" ? "A newer request replaced" : state === "refused" ? "Finish the current trip before changing shifts." : "Clock check needed");
        await fit(page, `${prefix}-${state}`);
        if (state === "installed") {
          for (let index = 0; index < 6; index++) await page.getByRole("button", { name: "Next routes", exact: true }).click();
          if (!await page.getByText("Fictional morning route 20", { exact: true }).isVisible()) throw Error("Last authorized route unreachable");
          await fit(page, `${prefix}-last-routes`);
        }
      }
      status = { status: "expired", available: true, recordingToSave: "fictional_recording_A" };
      await page.getByRole("button", { name: "Check shift", exact: true }).click();
      await page.getByRole("heading", { name: "Shift expired", exact: true }).waitFor();
      await page.getByRole("button", { name: "New shift / PIN", exact: true }).click();
      await page.getByText(/Office approval will save the current recording/).waitFor();
      await fit(page, `${prefix}-recovery-pin`);
      const previousReads = shiftReads;
      status = { ...status, recordingToSave: "fictional_recording_B" };
      // The real shell polls while PIN entry remains open. Wait for its response,
      // then prove the chosen recording did not silently change with that poll.
      await page.waitForResponse(response => new URL(response.url()).pathname === "/api/shift" && shiftReads > previousReads);
      for (const digit of "482916482916") await page.getByRole("button", { name: digit, exact: true }).click();
      await page.getByRole("button", { name: "Confirm PIN", exact: true }).click();
      for (const digit of "482916482916") await page.getByRole("button", { name: digit, exact: true }).click();
      await fit(page, `${prefix}-recovery-confirm`);
      await page.getByRole("button", { name: "Save recording and pair", exact: true }).click();
      await page.getByRole("heading", { name: "Saved; waiting to contact school", exact: true }).waitFor();
      if (writes.length !== 2 || writes[1]?.recordingToSave !== "fictional_recording_A" || writes[1]?.pin !== "482916482916") throw Error("Recording recovery retargeted after PIN entry");
      await fit(page, `${prefix}-recovery-saved`);
      status = { ...status, status: "saved", offline: false, problem: "Finish the current trip before changing shifts." };
      await page.getByRole("button", { name: "Check shift", exact: true }).click();
      await page.getByRole("heading", { name: "Saved request needs attention", exact: true }).waitFor();
      await page.getByText("Finish the current trip before changing shifts.", { exact: true }).waitFor();
      await fit(page, `${prefix}-saved-refusal`);
      await page.route("**/api/shift", route => route.abort("timedout"));
      await page.getByRole("button", { name: "Check shift", exact: true }).click();
      await page.getByText(/Cannot check the saved shift/).waitFor();
      await fit(page, `${prefix}-service-error`);
      moving = true; active = true;
      await page.locator("[data-screen=D13]").waitFor();
      if (await page.getByRole("button", { name: "Save pairing request", exact: true }).count()) throw Error("Shift entry retained while moving");
      if (errors.length) throw Error(errors.join("\n"));
    } finally { await page.close(); }
  }
  // A trip that outlived its shift: only ending that trip, with the shift PIN, while stopped (docs/08 §6).
  // The school answers first; the screen reads that answer from the polled trip state.
  const findings: string[] = [];
  async function finding(label: string, check: () => Promise<void>): Promise<void> {
    try { await check(); } catch (error) { findings.push(`${label}: ${(error as Error).message.split("\n")[0]}`); }
  }
  const fix = () => ({ status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 100, lastValidFixAgeMs: 100, lastValidFixCapturedAtMs: Date.now() - 100 }) as const;
  for (const theme of ["light", "dark"] as const) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: theme });
    page.setDefaultTimeout(4000);
    let active = true, behaviour: "silent" | "device-timeout" | "ended-lost" = "silent";
    let end: { status: "pending" | "rejected"; message: string; sent?: boolean; attempts?: number } | undefined;
    let notSent: { count: number; latest: boolean; message: string } | undefined;
    let lastEnded: EndedRun | null = null;
    const ends: { path: string; requestId: string; pin: string }[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {}, status = 200;
      if (path === "/api/status") body = snapshot({ generatedAtMs: Date.now(), session: { unlocked: false, driverName: null }, gps: fix(),
        run: active ? { runId: "fictional_run", state: "active" } : null, motion: { state: "stopped", parked: true }, lastEndedRun: lastEnded,
        capabilities: { manageShift: { available: false }, ...(active ? { endAfterShift: { available: true, runId: "fictional_run", driverName: "Dana Example",
          shiftEndedAtMs: Date.now() - 600_000, ...(end ? { end } : {}), ...(notSent ? { notSent } : {}) } } : {}) } });
      else if (path === "/api/session") body = { csrfToken: "fictional_csrf", driver: null, drivers: [], routes: [], lockoutRemainingS: 0 };
      else if (path.endsWith("/end-after-shift")) {
        const payload = route.request().postDataJSON(); ends.push({ path, ...payload });
        if (payload.pin !== "482916") { status = 403; body = { error: "WRONG_PIN", message: "That PIN is not right." }; }
        else if (behaviour === "silent") {
          // The school did not answer: the trip stays active and the same end is resent next time.
          end = { status: "pending", sent: true, attempts: 1, message: "No answer from the school. The trip is still active on this bus and keeps reporting. Stop safely and try again." };
          status = 202; body = { completedLocally: false, runId: "fictional_run", endSync: "unknown", message: end.message };
        } else if (behaviour === "device-timeout") {
          // The device is still waiting on the school when this screen gives up.
          await route.abort("timedout"); return;
        } else {
          // The school accepted and the bus ended the trip, but this answer never reaches the screen.
          active = false; end = undefined;
          lastEnded = { runId: "fictional_run", endedBy: "driver", endedAtMs: Date.now(), endSync: "accepted", endError: null, endAttempts: 1,
            positionsRecorded: 40, positionsWaiting: 0, positionsAccepted: 40, positionsRejected: 0 };
          await route.abort("timedout"); return;
        }
      }
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    try {
      await page.goto(server.resolvedUrls!.local[0]!);
      // Home for a locked trip whose shift ended never offers an unlock that cannot work.
      await page.getByRole("heading", { name: "Driver access ended", exact: true }).waitFor();
      if (await page.getByText(/Unlock to see|Your driver PIN opens/).count()) throw Error("A trip whose shift ended must not offer the map behind an unlock");
      await page.getByRole("button", { name: "Shift ended · End trip", exact: true }).click();
      await page.getByRole("heading", { name: "This trip is still active", exact: true }).waitFor();
      await fit(page, `${theme}-trip-after-shift`);
      for (const digit of "111111") await page.getByRole("button", { name: digit, exact: true }).click();
      await page.getByRole("button", { name: "End this trip", exact: true }).click();
      await page.getByText("That PIN is not right.", { exact: true }).waitFor();
      if (await page.getByRole("button", { name: "End this trip", exact: true }).isEnabled()) throw Error("A refused PIN must be entered again");
      for (const digit of "482916") await page.getByRole("button", { name: digit, exact: true }).click();
      await page.getByRole("button", { name: "End this trip", exact: true }).click();
      await finding("server-first: no school answer keeps the trip active", async () => {
        await page.getByText(/^No answer from the school\. The trip is still active/).waitFor();
        await page.getByRole("heading", { name: "This trip is still active", exact: true }).waitFor();
      });
      await fit(page, `${theme}-trip-after-shift-unanswered`);
      await finding("4b: a later school answer for this trip replaces the shown one", async () => {
        end = { status: "rejected", sent: true, attempts: 2, message: "The school asked for an updated end because the bus kept reporting. The trip is still active; stop safely and end again." };
        await page.getByText(/^The school asked for an updated end/).waitFor();
      });
      await fit(page, `${theme}-trip-after-shift-refused`);
      // This screen times out while the device still waits on the school; the school's later
      // refusal for that attempt must replace the timeout, never hide behind it.
      behaviour = "device-timeout";
      for (const digit of "482916") await page.getByRole("button", { name: digit, exact: true }).click();
      await page.getByRole("button", { name: "End this trip", exact: true }).click();
      await page.getByText(/^No answer from the device/).waitFor();
      await finding("P2: the school's answer replaces this screen's timeout", async () => {
        end = { status: "rejected", sent: true, attempts: 3, message: "This device's clock does not match the school server. The trip is still active on this bus; ask the office to end it." };
        await page.getByText(/^This device's clock does not match the school server/).waitFor();
        if (await page.getByText(/^No answer from the device/).count()) throw Error("The timeout still shows beside the school's answer");
      });
      await fit(page, `${theme}-trip-after-shift-timeout-answered`);
      // Again the screen times out, but this time the bus refused the end before sending it
      // (it moved during a slow reconnect): the send count stays, and the reason must show.
      for (const digit of "482916") await page.getByRole("button", { name: digit, exact: true }).click();
      await page.getByRole("button", { name: "End this trip", exact: true }).click();
      await page.getByText(/^No answer from the device/).waitFor();
      await finding("P2b: a refusal before sending replaces this screen's timeout", async () => {
        notSent = { count: 1, latest: true, message: "Not sent: the bus moved or GPS went stale before this attempt could leave. Stop safely and end again." };
        await page.getByText(/^Not sent: the bus moved or GPS went stale/).waitFor();
        if (await page.getByText(/^No answer from the device/).count()) throw Error("The timeout still shows beside the refusal");
      });
      await fit(page, `${theme}-trip-after-shift-not-sent`);
      behaviour = "ended-lost";
      for (const digit of "482916") await page.getByRole("button", { name: digit, exact: true }).click();
      await page.getByRole("button", { name: "End this trip", exact: true }).click();
      await finding("4a: the trip ended but its answer was lost; the receipt comes from polling", async () => {
        await page.getByText("Trip ended and confirmed by the school. Ask the office to approve your next shift.", { exact: true }).waitFor();
        await page.getByRole("heading", { name: "Trip ended", exact: true }).waitFor();
      });
      await fit(page, `${theme}-trip-after-shift-ended`);
      // A definite refusal starts a new command; an unanswered one is retried with the same requestId.
      if (ends.length !== 5 || ends[0]!.requestId === ends[1]!.requestId || ends.slice(2).some(end => end.requestId !== ends[1]!.requestId)
        || ends.some(end => end.path !== "/api/runs/fictional_run/end-after-shift"))
        findings.push(`End after shift request identity: ${JSON.stringify(ends)}`);
      if (await page.getByRole("button", { name: "Unlock", exact: true }).count()) throw Error("No driver session may appear after ending");
      if (errors.length) throw Error(errors.join("\n"));
    } finally { await page.close(); }
  }
  // The office withdrew the shift after the end was sent with no answer: only that saved end may go.
  for (const theme of ["light", "dark"] as const) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: theme });
    page.setDefaultTimeout(4000);
    let active = true;
    let lastEnded: EndedRun | null = null;
    const sends: { requestId: string; pin: string }[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {};
      if (path === "/api/status") body = snapshot({ generatedAtMs: Date.now(), session: { unlocked: false, driverName: null }, gps: fix(),
        run: active ? { runId: "fictional_run", state: "active" } : null, motion: { state: "stopped", parked: true }, lastEndedRun: lastEnded,
        capabilities: { manageShift: { available: false }, ...(active ? { endAfterShift: { available: true, resendOnly: true, runId: "fictional_run",
          driverName: "Dana Example", shiftEndedAtMs: Date.now() - 600_000,
          reason: "The office withdrew this shift. Only the end already saved on this bus can be sent again, to learn whether the school accepted it.",
          end: { status: "pending", sent: true, attempts: 1, message: "No answer from the school. The trip is still active on this bus and keeps reporting. Stop safely and try again." } } } : {}) } });
      else if (path === "/api/session") body = { csrfToken: "fictional_csrf", driver: null, drivers: [], routes: [], lockoutRemainingS: 0 };
      else if (path.endsWith("/end-after-shift")) {
        sends.push(route.request().postDataJSON());
        // The school had accepted it before the withdrawal: its saved answer ends the trip here.
        active = false;
        lastEnded = { runId: "fictional_run", endedBy: "driver", endedAtMs: Date.now(), endSync: "accepted", endError: null, endAttempts: 2,
          positionsRecorded: 40, positionsWaiting: 0, positionsAccepted: 40, positionsRejected: 0 };
        body = { completedLocally: true, runId: "fictional_run", endSync: "accepted" };
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    try {
      await page.goto(server.resolvedUrls!.local[0]!);
      await page.getByRole("button", { name: "Shift ended · End trip", exact: true }).click();
      await finding("2: a withdrawn shift offers only the saved end, with its PIN", async () => {
        await page.getByText(/^The office withdrew this shift\. Only the end already saved on this bus can be sent again/).waitFor();
        if (await page.getByRole("button", { name: "End this trip", exact: true }).count()) throw Error("A new end must not be offered");
        if (await page.getByRole("button", { name: "Send saved end", exact: true }).isEnabled()) throw Error("The saved end needs the shift PIN");
        await fit(page, `${theme}-trip-after-shift-resend`);
        for (const digit of "482916") await page.getByRole("button", { name: digit, exact: true }).click();
        await page.getByRole("button", { name: "Send saved end", exact: true }).click();
        await page.getByText("Trip ended and confirmed by the school. Ask the office to approve your next shift.", { exact: true }).waitFor();
        if (sends.length !== 1 || sends[0]!.pin !== "482916") throw Error(`Saved end sends: ${JSON.stringify(sends)}`);
      });
      if (await page.getByRole("button", { name: "Unlock", exact: true }).count()) throw Error("No driver session may appear");
      if (errors.length) throw Error(errors.join("\n"));
    } finally { await page.close(); }
  }
  // On the road, the last half hour of the shift is read-only text in the driving view (D13).
  for (const theme of ["light", "dark"] as const) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: theme });
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      const body = path === "/api/status" ? snapshot({ generatedAtMs: Date.now(), gps: fix(), run: { runId: "fictional_run", state: "active" }, motion: { state: "moving", parked: false },
        session: { unlocked: true, driverName: "Dana Example", shiftEndsAtMs: Date.now() + 20 * 60_000, shiftRemainingMs: 20 * 60_000 }, capabilities: { manageShift: { available: false } } })
        : path === "/api/session" ? { csrfToken: "fictional_csrf", driver: { driverId: "fictional_driver", displayName: "Dana Example" }, drivers: [], routes: [], lockoutRemainingS: 0 }
        : path === "/api/map" ? { runId: "fictional_run", generatedAtMs: Date.now(), routeMap: null, stops: [], routeAgeMs: null, serverNowMs: null, routeStale: false, position: null }
        : {};
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    try {
      await page.goto(server.resolvedUrls!.local[0]!);
      await page.locator("[data-screen=D13]").waitFor();
      await finding("5: the shift-ending notice reaches a driver on the road", async () => {
        await page.locator("[data-screen=D13] .banner").filter({ hasText: /^Your shift ends at .* \(\d+ min left\)\. You can still end this trip afterward/ }).waitFor();
        if (await page.locator("[data-screen=D13] .banner button, [data-screen=D13] .banner input").count()) throw Error("The notice must be read-only");
      });
      await fit(page, `${theme}-driving-shift-ending`);
      if (errors.length) throw Error(errors.join("\n"));
    } finally { await page.close(); }
  }
  if (findings.length) throw Error(`End after shift checks failed:\n${findings.join("\n")}`);
  console.log(`${checks} mounted shift states passed; fictional browser responses only.`);
} finally { await browser.close(); await server.close(); }
