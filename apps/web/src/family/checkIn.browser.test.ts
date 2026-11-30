import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Exercise the rendered scanner callback and retry button with a fictional,
// manually driven subscription. No backend or real camera is contacted.
// Run with ITSSB_BROWSER_TESTS=1 and an installed Playwright Chromium browser.
// The default unit-test CI does not install browsers.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { installStyles } from '/src/styles.ts';
installStyles();
import { CheckInPage } from '/src/family/FamilyFlows.tsx';
async function update(change) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(async () => { change(); }); }
  finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
}
let emit;
let pending = [];
const calls = [];
let scan = 'AAAA-BBBB-CCCC-DDDD-EEEE';
window.BarcodeDetector = class { async detect() { return [{ rawValue: scan }]; } };
Object.defineProperty(navigator, 'mediaDevices', { value: {
  getUserMedia: async () => new MediaStream()
} });
HTMLMediaElement.prototype.play = async function () {};
const trip = (runId, checkIn = null) => ({schemaVersion: 1, status: 'ready', assignmentId: 'a1', runId, checkIn, serverNowMs: 3000});
const source = {
  watch(name, args, onValue) {
    if (name === 'tracking:myAssignments') onValue({schemaVersion: 1, status: 'ready', assignments: [
      {assignmentId: 'a1', relationship: 'self', routeLabel: 'Fictional morning route'}
    ]});
    else { emit = onValue; onValue(trip('runA')); }
    return () => {};
  },
  mutate(name, args) {
    calls.push({...args});
    return new Promise((resolve, reject) => pending.push({resolve, reject, args}));
  }
};
window.checkInTest = {
  calls,
  scan(text) { scan = text; },
  trip(runId, record = null) { return update(() => emit(trip(runId, record))); },
  lose(index) { return update(() => pending[index].reject(new Error('Lost acknowledgement'))); },
  accept(index, checkIn, already = false) {
    const {resolve, args} = pending[index];
    return update(() => resolve({schemaVersion: 1, status: already ? 'already_recorded' : 'accepted', requestId: args.requestId,
      runId: args.runId, checkIn, serverNowMs: 3000}));
  }
};
await update(() => createRoot(document.getElementById('root')).render(<main className="shell"><CheckInPage source={source} initialCode="" /></main>));
`;

type RecordValue = { checkInId: string; status: "boarded" | "not_boarded"; source: "student_qr_claim" | "staff_correction"; recordedAtMs: number; receivedAtMs: number };
declare global {
  interface Window {
    cameraProbe: { resolve(): void; state(): string; pending: boolean };
    checkInTest: {
      calls: { requestId: string; runId: string; token: string }[];
      scan(text: string): void;
      trip(runId: string | null, record?: RecordValue): Promise<void>;
      lose(index: number): Promise<void>;
      accept(index: number, record: RecordValue, already?: boolean): Promise<void>;
    };
  }
}
const receipt: RecordValue = { checkInId: "scanA", status: "boarded", source: "student_qr_claim", recordedAtMs: 2000, receivedAtMs: 2000 };
const correction: RecordValue = { checkInId: "correctionA", status: "not_boarded", source: "staff_correction", recordedAtMs: 1000, receivedAtMs: 3000 };

let server: ViteDevServer;
let browser: Browser;
let url: string;
beforeAll(async () => {
  server = await createServer({
    configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
    server: { host: "127.0.0.1", port: 0 },
    plugins: [{ name: "check-in-test", resolveId: (id) => id === "/check-in-test.tsx" ? id : undefined,
      load: (id) => id === "/check-in-test.tsx" ? harness : undefined,
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (req.url !== "/check-in-test") return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/check-in-test.tsx"></script>'));
        });
      } }],
  });
  await server.listen();
  url = server.resolvedUrls!.local[0]!;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
}, 30_000);
afterAll(async () => { await browser?.close(); await server?.close(); });

async function withPage(test: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(3000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(`${url}check-in-test`);
    await page.getByRole("button", { name: "Scan with camera" }).waitFor();
    await test(page);
  } catch (error) {
    throw new Error(`${String(error)}; browser errors: ${errors.join("; ")}; page: ${await page.locator("body").innerText()}`, { cause: error });
  } finally { await page.close(); }
}
async function scan(page: Page) {
  await page.getByRole("button", { name: "Scan with camera" }).click();
  await page.waitForFunction(() => window.checkInTest.calls.length > 0);
}
async function capture(page: Page, name: string) {
  if (process.env.CHECK_IN_SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.CHECK_IN_SCREENSHOT_DIR}/${name}.png`, fullPage: true });
  }
}
async function recordVisible(page: Page, text: string) {
  await (text === "your scan" ? page.locator(".status span").filter({ hasText: text }) : page.getByText(text, { exact: false })).waitFor();
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("check-in retry, correction and run transitions", () => {
  it("retries the camera command with an empty manual field", () => withPage(async (page) => {
    await scan(page);
    await page.evaluate(() => window.checkInTest.lose(0));
    await capture(page, "camera-unconfirmed");
    await page.getByRole("button", { name: "Try again" }).click();
    await page.waitForFunction(() => window.checkInTest.calls.length === 2);
    const calls = await page.evaluate(() => window.checkInTest.calls);
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[1]?.token).toBe("AAAABBBBCCCCDDDDEEEE");
    await page.evaluate((record) => window.checkInTest.accept(1, record, true), receipt);
    await recordVisible(page, "A check-in record already existed for this trip");
  }), 15_000);

  it("keeps an unconfirmed manual command immutable", () => withPage(async (page) => {
    await page.getByLabel("Check-in code", { exact: true }).fill("AAAA-BBBB-CCCC-DDDD-EEEE");
    await page.getByRole("button", { name: "Check in", exact: true }).click();
    await page.evaluate(() => window.checkInTest.lose(0));
    await page.getByRole("button", { name: "Try again" }).waitFor();
    expect(await page.getByLabel("Check-in code", { exact: true }).isDisabled()).toBe(true);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.waitForFunction(() => window.checkInTest.calls.length === 2);
    const calls = await page.evaluate(() => window.checkInTest.calls);
    expect(calls[1]).toEqual(calls[0]);
  }), 15_000);

  it("shows a later correction, then starts the next run without the old receipt or token", () => withPage(async (page) => {
    await scan(page);
    await page.evaluate((record) => window.checkInTest.accept(0, record, true), receipt);
    await recordVisible(page, "your scan");
    await page.evaluate((record) => window.checkInTest.trip("runA", record), correction);
    await recordVisible(page, "corrected by staff");
    await capture(page, "staff-correction");
    expect(await page.getByText("A check-in record already existed for this trip", { exact: false }).count()).toBe(0);
    await page.evaluate(() => window.checkInTest.trip(null));
    await recordVisible(page, "Your bus isn't running a trip now");
    await page.evaluate(() => window.checkInTest.trip("runB"));
    await page.getByRole("button", { name: "Scan with camera" }).waitFor();
    expect(await page.getByLabel("Check-in code", { exact: true }).inputValue()).toBe("");
    await capture(page, "next-trip");
    await scan(page);
    await page.waitForFunction(() => window.checkInTest.calls.length === 2);
    const calls = await page.evaluate(() => window.checkInTest.calls);
    expect(calls[1]?.runId).toBe("runB");
    expect(calls[1]?.requestId).not.toBe(calls[0]?.requestId);
  }), 15_000);

  it("discards an accepted receipt and typed token on a direct run change", () => withPage(async (page) => {
    await page.getByLabel("Check-in code", { exact: true }).fill("AAAA-BBBB-CCCC-DDDD-EEEE");
    await page.getByRole("button", { name: "Check in", exact: true }).click();
    await page.evaluate((record) => window.checkInTest.accept(0, record), receipt);
    await recordVisible(page, "your scan");
    await page.evaluate(() => window.checkInTest.trip("runB"));
    await page.getByRole("button", { name: "Scan with camera" }).waitFor();
    expect(await page.locator(".status").count()).toBe(0);
    expect(await page.getByLabel("Check-in code", { exact: true }).inputValue()).toBe("");
    await page.getByRole("button", { name: "Scan with camera" }).click();
    await page.waitForFunction(() => window.checkInTest.calls.length === 2);
    const calls = await page.evaluate(() => window.checkInTest.calls);
    expect(calls[1]?.runId).toBe("runB");
    expect(calls[1]?.requestId).not.toBe(calls[0]?.requestId);
  }), 15_000);

  it("ignores an old run response while the next run submits", () => withPage(async (page) => {
    await scan(page);
    await page.evaluate(() => window.checkInTest.trip("runB"));
    await page.getByRole("button", { name: "Scan with camera" }).click();
    await page.waitForFunction(() => window.checkInTest.calls.length === 2);
    await page.evaluate((record) => window.checkInTest.accept(0, record), receipt);
    expect(await page.locator(".status span").filter({ hasText: "your scan" }).count()).toBe(0);
    expect(await page.getByRole("button", { name: "Checking in…" }).isDisabled()).toBe(true);
    await page.evaluate((record) => window.checkInTest.accept(1, record), { ...receipt, checkInId: "scanB" });
    await recordVisible(page, "your scan");
  }), 15_000);

  it("a correction beats a delayed receipt and wins equal receipt times", () => withPage(async (page) => {
    await scan(page);
    await page.evaluate((record) => window.checkInTest.trip("runA", record), correction);
    await recordVisible(page, "corrected by staff");
    await page.evaluate((record) => window.checkInTest.accept(0, record), { ...receipt, receivedAtMs: correction.receivedAtMs });
    await recordVisible(page, "corrected by staff");
    expect(await page.locator(".status span").filter({ hasText: "your scan" }).count()).toBe(0);
  }), 15_000);

  it("explains a wrong-purpose camera scan and offers another scan", () => withPage(async (page) => {
    await page.evaluate(() => window.checkInTest.scan(`https://${location.host}/join?token=AAAA-BBBB-CCCC-DDDD-EEEE`));
    await page.getByRole("button", { name: "Scan with camera" }).click();
    await recordVisible(page, "Use the check-in code on the bus");
    await capture(page, "wrong-purpose-scan");
    expect(await page.evaluate(() => window.checkInTest.calls.length)).toBe(0);
    expect(await page.getByRole("button", { name: "Scan with camera" }).isEnabled()).toBe(true);
  }), 15_000);

  it.each(["stop", "new trip", "unconfirmed submission"])("stops a late camera stream after %s", (transition) => withPage(async (page) => {
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const stream = canvas.captureStream();
      const track = stream.getTracks()[0]!;
      let resolve: (value: MediaStream) => void;
      window.cameraProbe = { resolve: () => resolve(stream), state: () => track.readyState, pending: false };
      navigator.mediaDevices.getUserMedia = () => new Promise<MediaStream>((accept) => {
        resolve = accept;
        window.cameraProbe.pending = true;
      });
    });
    await page.getByRole("button", { name: "Scan with camera" }).click();
    await page.waitForFunction(() => window.cameraProbe.pending);
    if (transition === "stop") {
      await page.getByRole("button", { name: "Stop camera" }).click();
    } else if (transition === "new trip") {
      await page.evaluate(() => window.checkInTest.trip("runB"));
    } else {
      await page.getByLabel("Check-in code", { exact: true }).fill("AAAA-BBBB-CCCC-DDDD-EEEE");
      await page.getByRole("button", { name: "Check in", exact: true }).click();
      await page.waitForFunction(() => window.checkInTest.calls.length === 1);
      await page.evaluate(() => window.checkInTest.lose(0));
      await recordVisible(page, "Not confirmed yet");
    }
    await page.evaluate(() => window.cameraProbe.resolve());
    await page.waitForFunction(() => window.cameraProbe.state() === "ended");
    expect(await page.evaluate(() => window.checkInTest.calls.length)).toBe(transition === "unconfirmed submission" ? 1 : 0);
  }), 15_000);

});
