import { mkdirSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Family reads that fail must offer Retry on the same screen, keep what the
// family entered, and never let a late answer for an earlier code win.
// Fictional, manually driven subscriptions; no backend is contacted.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { installStyles } from '/src/styles.ts';
import { CheckInPage, JoinPage } from '/src/family/FamilyFlows.tsx';
installStyles();
async function update(change) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(async () => { change(); }); }
  finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
}
const watchers = [], calls = [];
const source = {
  watch(name, args, onValue, onError) {
    watchers.push({ name, args, onValue, onError, open: true });
    const mine = watchers[watchers.length - 1];
    return () => { mine.open = false; };
  },
  mutate(name, args) { calls.push({ name, args }); return new Promise(() => {}); },
};
const latest = (name) => [...watchers].reverse().find((w) => w.name === name);
window.readTest = {
  calls,
  subscriptions: (name) => watchers.filter((w) => w.name === name).map((w) => ({ args: w.args, open: w.open })),
  fail: (name) => update(() => latest(name).onError(new Error('Fictional outage'))),
  answer: (name, value) => update(() => latest(name).onValue(value)),
  // A callback from an earlier subscription that arrives after it was replaced.
  lateFail: (name, index) => update(() => watchers.filter((w) => w.name === name)[index].onError(new Error('Late outage'))),
};
const page = new URLSearchParams(location.search).get('page');
await update(() => createRoot(document.getElementById('root')).render(
  <main className="shell">{page === 'checkin' ? <CheckInPage source={source} initialCode="" /> : <JoinPage source={source} initialCode="" />}</main>));
`;

declare global {
  interface Window {
    readTest: {
      calls: { name: string }[];
      subscriptions(name: string): { args: Record<string, unknown>; open: boolean }[];
      fail(name: string): Promise<void>;
      answer(name: string, value: unknown): Promise<void>;
      lateFail(name: string, index: number): Promise<void>;
    };
  }
}

const preview = (routeLabel: string) => ({ schemaVersion: 1, status: "ready", routeLabel, direction: "to_school", expiresAtMs: 1900000000000,
  serverNowMs: 1000, stops: [{ stopId: "stopA", label: "Fictional Oak stop", sequence: 0 }] });
const CODE_A = "AAAABBBBCCCCDDDDEEEE";
const CODE_B = "ABCDEFGHJKMNPQRSTVWX";

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("family read recovery", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-read-recovery", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "read-recovery", resolveId: (id) => id === "/read-recovery.tsx" ? id : undefined,
        load: (id) => id === "/read-recovery.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/read-recovery?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/read-recovery.tsx"></script>'));
        }); } }] });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function open(page: "join" | "checkin"): Promise<Page> {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    p.setDefaultTimeout(4000);
    await p.goto(`${url}read-recovery?page=${page}`, { timeout: 15_000 });
    return p;
  }
  const subscriptions = (p: Page, name: string) => p.evaluate((n) => window.readTest.subscriptions(n), name);
  async function capture(p: Page, name: string) {
    const out = process.env.READ_RECOVERY_SCREENSHOTS;
    if (!out) return;
    mkdirSync(out, { recursive: true });
    for (const colorScheme of ["light", "dark"] as const) {
      await p.emulateMedia({ colorScheme });
      await p.screenshot({ path: `${out}/family-${name}-390-${colorScheme}.png`, fullPage: true });
    }
  }

  it("never lets a late failure for an earlier code replace the current code's result", async () => {
    const p = await open("join");
    try {
      await p.getByLabel("I'm a student joining my route", { exact: true }).check();
      await p.getByLabel("Route code", { exact: true }).fill(CODE_A);
      await p.waitForFunction(() => window.readTest.subscriptions("enrollment:previewInvitation").length === 1);
      await p.getByLabel("Route code", { exact: true }).fill(CODE_B);
      await p.waitForFunction(() => window.readTest.subscriptions("enrollment:previewInvitation").length === 2);
      expect((await subscriptions(p, "enrollment:previewInvitation"))[0]?.open).toBe(false);
      await p.evaluate((v) => window.readTest.answer("enrollment:previewInvitation", v), preview("Fictional afternoon route"));
      await p.getByText("Fictional afternoon route").first().waitFor();
      await p.evaluate(() => window.readTest.lateFail("enrollment:previewInvitation", 0));
      expect(await p.getByRole("heading", { name: "Couldn't check the code", exact: true }).count()).toBe(0);
      expect(await p.getByText("Fictional afternoon route").count()).toBeGreaterThan(0);
    } finally { await p.close(); }
  });

  it("retries a failed code check with the same code, sending nothing", async () => {
    const p = await open("join");
    try {
      await p.getByLabel("I'm a student joining my route", { exact: true }).check();
      await p.getByLabel("Route code", { exact: true }).fill(CODE_A);
      await p.waitForFunction(() => window.readTest.subscriptions("enrollment:previewInvitation").length === 1);
      await p.evaluate(() => window.readTest.fail("enrollment:previewInvitation"));
      await p.getByRole("heading", { name: "Couldn't check the code", exact: true }).waitFor();
      await capture(p, "join-check-failed");
      await p.getByRole("button", { name: "Retry checking the code", exact: true }).click();
      await p.waitForFunction(() => window.readTest.subscriptions("enrollment:previewInvitation").length === 2);
      const [first, second] = await subscriptions(p, "enrollment:previewInvitation");
      expect(second?.args).toEqual(first?.args);
      await p.evaluate((v) => window.readTest.answer("enrollment:previewInvitation", v), preview("Fictional morning route"));
      await p.getByText("Fictional morning route").first().waitFor();
      expect(await p.getByLabel("Route code", { exact: true }).inputValue()).toBe(CODE_A);
      expect(await p.evaluate(() => window.readTest.calls.length)).toBe(0);
    } finally { await p.close(); }
  });

  it("offers Retry and the driver fallback when the check-in trip cannot be read", async () => {
    const p = await open("checkin");
    try {
      await p.waitForFunction(() => window.readTest.subscriptions("tracking:myAssignments").length === 1);
      await p.evaluate(() => window.readTest.fail("tracking:myAssignments"));
      await p.getByRole("heading", { name: "Couldn't find your trip", exact: true }).waitFor();
      await p.getByText(/ask the driver to record you/).waitFor();
      await capture(p, "checkin-trip-search-failed");
      await p.getByRole("button", { name: "Retry finding your trip", exact: true }).click();
      await p.waitForFunction(() => window.readTest.subscriptions("tracking:myAssignments").length === 2);
      await p.evaluate(() => window.readTest.answer("tracking:myAssignments", { schemaVersion: 1, status: "ready",
        assignments: [{ assignmentId: "a1", relationship: "self", routeLabel: "Fictional morning route" }] }));
      await p.waitForFunction(() => window.readTest.subscriptions("checkIns:forAssignment").length === 1);
      await p.evaluate(() => window.readTest.fail("checkIns:forAssignment"));
      await p.getByText(/Couldn't load this trip\. Check your connection, then retry\./).waitFor();
      await p.getByText(/ask the driver to record you/).waitFor();
      await capture(p, "checkin-trip-load-failed");
      await p.getByRole("button", { name: "Retry loading this trip", exact: true }).click();
      await p.waitForFunction(() => window.readTest.subscriptions("checkIns:forAssignment").length === 2);
      await p.evaluate(() => window.readTest.answer("checkIns:forAssignment",
        { schemaVersion: 1, status: "ready", assignmentId: "a1", runId: "runA", checkIn: null, serverNowMs: 3000 }));
      // The trip loaded: the check-in form is back (the camera button depends on the browser).
      await p.getByLabel("Check-in code", { exact: true }).waitFor();
      expect(await p.evaluate(() => window.readTest.calls.length)).toBe(0);
    } finally { await p.close(); }
  });
});
