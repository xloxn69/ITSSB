import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Render the real family entry point with fictional, individually completed
// commands. Opt in where Chromium is installed; no backend is contacted.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { FamilyApp } from '/src/family/FamilyApp.tsx';
import { useEnrollmentCommand } from '/src/family/useEnrollmentCommand.ts';
import { installStyles } from '/src/styles.ts';
installStyles();
async function update(change) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(async () => { change(); }); }
  finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
}
const calls = [], pending = [], accepted = new Map();
let probe, savedReset;
let preview;
const source = {
  watch(name, args, emit) {
    if (name === 'enrollment:previewInvitation') {
      preview = emit;
      emit({schemaVersion: 1, status: 'ready', routeLabel: 'Fictional morning route', direction: params.has('homeward')?'from_school':'to_school',
        expiresAtMs: 1900000000000, serverNowMs: 1000, stops: [
          {stopId: 'stopA', label: 'Fictional Oak stop', sequence: 0},
          {stopId: 'stopB', label: 'Fictional Pine stop', sequence: 1}
        ]});
    } else emit({schemaVersion: 1, status: 'ready', requests: []});
    return () => {};
  },
  mutate(name, args) {
    calls.push({name, args: {...args}});
    return new Promise((resolve, reject) => pending.push({resolve, reject, name, args}));
  }
};
function commit(index) {
  const call = calls[index], id = call.args.requestId;
  if (accepted.has(id) && JSON.stringify(accepted.get(id)) !== JSON.stringify(call)) throw new Error('Changed replay');
  accepted.set(id, call);
}
window.enrollmentTest = {
  calls,
  count: () => accepted.size,
  probeSend() { return update(() => { void probe.send('guardianLinks:request', (requestId) => ({
    requestId, token: 'AAAABBBBCCCCDDDDEEEE', guardianName: 'Jordan Guardian'
  })); }); },
  probeRetry() { return update(() => { void probe.retry(); }); },
  async probeReset(saved = false) {
    let didReset;
    await update(() => { didReset = saved ? savedReset() : probe.startAnotherRequest(); });
    return didReset;
  },
  saveReset() { savedReset = probe.startAnotherRequest; },
  lose(index, committed) { return update(() => {
    if (committed) commit(index);
    pending[index].reject(new Error('Lost acknowledgement'));
  }); },
  accept(index) { return update(() => {
    commit(index);
    const {resolve, name} = pending[index];
    resolve({schemaVersion: 1, status: 'submitted', requestStatus: 'pending', serverNowMs: 1000,
      ...(name === 'enrollment:request' ? {enrollmentRequestId: 'fictional-request'} : {linkRequestId: 'fictional-link'})});
  }); },
  refuse(index) { return update(() => pending[index].resolve({schemaVersion: 1, status: 'refused',
    code: 'not_eligible', message: 'Ask the school to check these details.', serverNowMs: 1000})); },
  expire() { return update(() => preview({schemaVersion: 1, status: 'token_problem', problem: 'expired', serverNowMs: 1000})); }
};
function CommandProbe() { probe = useEnrollmentCommand(source); return null; }
const params = new URLSearchParams(location.search);
if (params.has('linked')) history.replaceState(null, '', '/' + params.get('flow') + '?token=AAAA-BBBB-CCCC-DDDD-EEEE');
await update(() => createRoot(document.getElementById('root')).render(<main className="shell"><CommandProbe /><FamilyApp source={source} track={<p>Tracking</p>} /></main>));
`;

type Call = { name: string; args: Record<string, string | null> };
declare global {
  interface Window {
    enrollmentTest: {
      calls: Call[];
      count(): number;
      probeSend(): Promise<void>;
      probeRetry(): Promise<void>;
      probeReset(saved?: boolean): Promise<boolean>;
      saveReset(): void;
      lose(index: number, committed: boolean): Promise<void>;
      accept(index: number): Promise<void>;
      refuse(index: number): Promise<void>;
      expire(): Promise<void>;
    };
  }
}

let server: ViteDevServer;
let browser: Browser;
let url: string;
beforeAll(async () => {
  server = await createServer({
    configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
    cacheDir: "node_modules/.vite-enrollment-recovery",
    optimizeDeps: { noDiscovery: true, include: ["react", "react-dom/client", "react/jsx-dev-runtime", "convex/server"] },
    server: { host: "127.0.0.1", port: 0 },
    plugins: [{ name: "enrollment-test", resolveId: (id) => id === "/enrollment-test.tsx" ? id : undefined,
      load: (id) => id === "/enrollment-test.tsx" ? harness : undefined,
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/enrollment-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/enrollment-test.tsx"></script>'));
        });
      } }],
  });
  await server.listen();
  url = server.resolvedUrls!.local[0]!;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
}, 30_000);
afterAll(async () => { await browser?.close(); await server?.close(); });

type Flow = "join" | "link";
const code = "AAAA-BBBB-CCCC-DDDD-EEEE";
async function withPage(flow: Flow, test: (page: Page) => Promise<void>, linked = false) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(3000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(`${url}enrollment-test?flow=${flow}${linked ? "&linked=1" : ""}#/${flow}`);
    await page.getByLabel(flow === "join" ? "Route code" : "Guardian code", { exact: true }).fill(code);
    if (flow === "join") await page.getByLabel("I'm a student joining my route", { exact: true }).check();
    await page.getByLabel(flow === "join" ? "Student's name" : "Your name", { exact: true }).fill("Alex Fictional");
    if (flow === "join") {
      await page.getByLabel("Home address", { exact: false }).fill("12 Fictional Lane");
      await page.getByRole("radio", { name: "Fictional Oak stop" }).check();
      await page.getByLabel("Note for the school (optional)").fill("Fictional note");
    }
    await test(page);
  } catch (error) {
    throw new Error(`${String(error)}; browser errors: ${errors.join("; ")}; page: ${await page.locator("body").innerText()}`, { cause: error });
  } finally { await page.close(); }
}
const send = (page: Page, flow: Flow) => page.getByRole("button", { name: flow === "join" ? "Send request" : "Send link request", exact: true });
async function capture(page: Page, name: string) {
  if (process.env.ENROLLMENT_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.ENROLLMENT_SCREENSHOT_DIR}/${name}.png`, fullPage: true });
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("immutable enrollment entry wiring", () => {
  for (const direction of ["to_school", "from_school"]) for (const colorScheme of ["light", "dark"] as const) it(`names the enrollment stop for ${direction} ${colorScheme}`, async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme });
    page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}enrollment-test?flow=join${direction === "from_school" ? "&homeward=1" : ""}#/join`);
      await page.getByLabel("Route code", { exact: true }).fill(code);
      await page.getByLabel("I'm a student joining my route", { exact: true }).press("Space");
      const legend = page.locator("legend").filter({ hasText: direction === "from_school" ? /^Drop-off stop$/ : /^Pickup stop$/ });
      await legend.waitFor();
      expect(await legend.textContent()).toBe(direction === "from_school" ? "Drop-off stop" : "Pickup stop");
      await capture(page, `stop-guidance-enrollment-${direction}-${colorScheme}`);
    } finally { await page.close(); }
  });
  it("rejects direct and stale reset actions while a command is unresolved", () => withPage("link", async (page) => {
    expect(await page.evaluate(() => window.enrollmentTest.probeReset())).toBe(false);
    await page.evaluate(() => window.enrollmentTest.probeSend());
    expect(await page.evaluate(() => window.enrollmentTest.probeReset())).toBe(false);
    await page.evaluate(() => window.enrollmentTest.lose(0, false));
    expect(await page.evaluate(() => window.enrollmentTest.probeReset())).toBe(false);
    await page.evaluate(() => window.enrollmentTest.probeRetry());
    await page.evaluate(() => window.enrollmentTest.accept(1));
    await page.evaluate(() => window.enrollmentTest.saveReset());
    expect(await page.evaluate(() => window.enrollmentTest.probeReset())).toBe(true);
    await page.evaluate(() => window.enrollmentTest.probeSend());
    expect(await page.evaluate(() => window.enrollmentTest.probeReset(true))).toBe(false);
    await page.evaluate(() => window.enrollmentTest.lose(2, true));
    expect(await page.evaluate(() => window.enrollmentTest.probeReset(true))).toBe(false);
    await page.evaluate(() => window.enrollmentTest.probeSend());
    expect(await page.evaluate(() => window.enrollmentTest.calls.length)).toBe(3);
    await page.evaluate(() => window.enrollmentTest.probeRetry());
    const calls = await page.evaluate(() => window.enrollmentTest.calls);
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[3]).toEqual(calls[2]);
    expect(calls[2]?.args.requestId).not.toBe(calls[0]?.args.requestId);
    await page.evaluate(() => window.enrollmentTest.accept(3));
    expect(await page.evaluate(() => window.enrollmentTest.count())).toBe(2);
  }), 15_000);

  it("guardian intent and own name survive an uncertain submission without becoming student access", () => withPage("join", async page => {
    await page.getByLabel("I'm a parent or guardian requesting my child's enrollment", { exact: true }).check();
    await page.getByLabel("Your name", { exact: true }).fill("Jordan Guardian");
    await send(page, "join").click();
    await page.waitForFunction(() => window.enrollmentTest.calls.length === 1);
    const first = await page.evaluate(() => window.enrollmentTest.calls[0]);
    expect(first?.args).toMatchObject({ relationship: "guardian", applicantName: "Jordan Guardian", studentName: "Alex Fictional" });
    await page.evaluate(() => window.enrollmentTest.lose(0, true));
    await page.getByRole("heading", { name: "Not confirmed yet" }).waitFor();
    expect(await page.getByLabel("I'm a student joining my route", { exact: true }).isDisabled()).toBe(true);
    expect(await page.getByLabel("Your name", { exact: true }).isDisabled()).toBe(true);
    await page.getByRole("button", { name: "Retry sending this request" }).click();
    await page.waitForFunction(() => window.enrollmentTest.calls.length === 2);
    expect(await page.evaluate(() => window.enrollmentTest.calls[1])).toEqual(first);
    await page.evaluate(() => window.enrollmentTest.accept(1));
    await page.getByRole("heading", { name: "Request sent", exact: true }).waitFor();
    expect(await page.getByText(/guardian request for Alex Fictional/).count()).toBe(1);
    await page.getByRole("button", { name: "Start another request" }).click();
    expect(await page.locator('input[name="relationship"]:checked').count()).toBe(0);
  }), 15_000);

  for (const flow of ["join", "link"] as const) {
    it(`${flow}: starts a second request only after an accepted receipt`, () => withPage(flow, async (page) => {
      expect(await page.getByRole("button", { name: "Start another request" }).count()).toBe(0);
      await send(page, flow).click();
      expect(await page.getByRole("button", { name: "Start another request" }).count()).toBe(0);
      await page.evaluate(() => window.enrollmentTest.accept(0));
      await page.getByRole("heading", { name: "Request sent", exact: true }).waitFor();
      await page.getByRole("button", { name: "Start another request" }).click();
      const codeField = page.getByLabel(flow === "join" ? "Route code" : "Guardian code", { exact: true });
      expect(await codeField.inputValue()).toBe("");
      expect(await codeField.isEnabled()).toBe(true);
      await codeField.fill("FFFF-GGGG-HHHH-JJJJ-KKKK");
      expect(await page.locator('input[name="relationship"]:checked').count()).toBe(0);
      if (flow === "join") {
        await page.getByLabel("I'm a student joining my route", { exact: true }).check();
      }
      const name = page.getByLabel(flow === "join" ? "Student's name" : "Your name", { exact: true });
      expect(await name.inputValue()).toBe("");
      await name.fill("Sam Example");
      const clearedDetails = flow === "join" ? {
        address: await page.getByLabel("Home address", { exact: false }).inputValue(),
        note: await page.getByLabel("Note for the school (optional)").inputValue(),
        selectedStops: await page.locator('input[name="stop"]:checked').count(),
      } : { address: "", note: "", selectedStops: 0 };
      expect(clearedDetails).toEqual({ address: "", note: "", selectedStops: 0 });
      if (flow === "join") {
        await page.getByLabel("Home address", { exact: false }).fill("99 Fictional Avenue");
        await page.getByRole("radio", { name: "Fictional Pine stop" }).check();
      }
      await send(page, flow).click();
      await page.waitForFunction(() => window.enrollmentTest.calls.length === 2);
      const calls = await page.evaluate(() => window.enrollmentTest.calls);
      expect(calls[1]?.args.requestId).not.toBe(calls[0]?.args.requestId);
      expect(calls[1]?.args.token).toBe("FFFFGGGGHHHHJJJJKKKK");
      expect(calls[1]?.args[flow === "join" ? "studentName" : "guardianName"]).toBe("Sam Example");
      await page.evaluate(() => window.enrollmentTest.accept(1));
      await page.getByRole("heading", { name: "Request sent", exact: true }).waitFor();
      expect(await page.evaluate(() => window.enrollmentTest.count())).toBe(2);
    }, true), 15_000);

    it(`${flow}: a lost acknowledgement cannot replay edited details under the same identity`, () => withPage(flow, async (page) => {
      await send(page, flow).click();
      await page.evaluate(() => window.enrollmentTest.lose(0, true));
      await page.getByRole("heading", { name: "Not confirmed yet" }).waitFor();
      expect(await page.getByRole("button", { name: "Start another request" }).count()).toBe(0);
      const name = page.getByLabel(flow === "join" ? "Student's name" : "Your name", { exact: true });
      if (await name.isEnabled()) await name.fill("Sam Example");
      if (flow === "join") {
        const address = page.getByLabel("Home address", { exact: false });
        if (await address.isEnabled()) {
          await address.fill("99 Fictional Avenue");
          await page.getByRole("radio", { name: "Fictional Pine stop" }).check();
          await page.getByLabel("Note for the school (optional)").fill("Edited fictional note");
        }
      } else {
        const codeField = page.getByLabel("Guardian code", { exact: true });
        if (await codeField.isEnabled()) await codeField.fill("FFFF-GGGG-HHHH-JJJJ-KKKK");
      }
      await page.getByRole("button", { name: /^(Try again|Retry sending this request)$/ }).click();
      await page.waitForFunction(() => window.enrollmentTest.calls.length === 2);
      const calls = await page.evaluate(() => window.enrollmentTest.calls);
      expect(calls[1]).toEqual(calls[0]);
      await page.evaluate(() => window.enrollmentTest.accept(1));
      await page.getByRole("heading", { name: "Request sent", exact: true }).waitFor();
      expect(await page.evaluate(() => window.enrollmentTest.count())).toBe(1);
    }), 15_000);

    it.each([false, true])(`${flow}: freezes all fields and replays exactly after response loss (committed=%s)`, (committed) => withPage(flow, async (page) => {
      await send(page, flow).click();
      await page.waitForFunction(() => window.enrollmentTest.calls.length === 1);
      await page.evaluate((afterCommit) => window.enrollmentTest.lose(0, afterCommit), committed);
      await page.getByRole("heading", { name: "Not confirmed yet" }).waitFor();
      // On the original implementation this edit changed the replay. On the
      // fixed screen every command field, including the outer code, is locked.
      for (const input of await page.locator("input:visible, textarea:visible").all()) {
        expect(await input.isDisabled()).toBe(true);
      }
      await page.getByText("Your submitted details are locked", { exact: false }).waitFor();
      await capture(page, `${flow}-unconfirmed`);
      await page.getByRole("link", { name: "My requests", exact: true }).click();
      await page.getByRole("heading", { name: "My requests", exact: true }).waitFor();
      await page.getByRole("link", { name: flow === "join" ? "Join a route" : "Link a student", exact: true }).click();
      if (flow === "join") await page.evaluate(() => window.enrollmentTest.expire());
      await page.getByRole("button", { name: "Retry sending this request" }).click();
      await page.waitForFunction(() => window.enrollmentTest.calls.length === 2);
      const calls = await page.evaluate(() => window.enrollmentTest.calls);
      expect(calls[1]).toEqual(calls[0]);
      await page.evaluate(() => window.enrollmentTest.accept(1));
      await page.getByRole("heading", { name: "Request sent", exact: true }).waitFor();
      expect(await page.evaluate(() => window.enrollmentTest.count())).toBe(1);
      expect(await page.getByRole("button", { name: "Retry sending this request" }).count()).toBe(0);
      await capture(page, `${flow}-sent`);
    }), 15_000);

    it(`${flow}: a refused command can be deliberately edited and sent with a new identity`, () => withPage(flow, async (page) => {
      await send(page, flow).click();
      await page.evaluate(() => window.enrollmentTest.refuse(0));
      await page.getByRole("heading", { name: "Not accepted", exact: true }).waitFor();
      if (flow === "join") await page.getByLabel("I'm a student joining my route", { exact: true }).check();
      await page.getByLabel(flow === "join" ? "Student's name" : "Your name", { exact: true }).fill("Sam Example");
      await page.getByLabel(flow === "join" ? "Route code" : "Guardian code", { exact: true }).fill("FFFF-GGGG-HHHH-JJJJ-KKKK");
      await send(page, flow).click();
      await page.waitForFunction(() => window.enrollmentTest.calls.length === 2);
      const calls = await page.evaluate(() => window.enrollmentTest.calls);
      expect(calls[1]?.args.requestId).not.toBe(calls[0]?.args.requestId);
      expect(calls[1]?.args[flow === "join" ? "studentName" : "guardianName"]).toBe("Sam Example");
      expect(calls[1]?.args.token).toBe("FFFFGGGGHHHHJJJJKKKK");
      await page.evaluate(() => window.enrollmentTest.accept(1));
      await page.getByRole("heading", { name: "Request sent", exact: true }).waitFor();
    }), 15_000);

    it(`${flow}: synchronous double submits produce one command`, () => withPage(flow, async (page) => {
      await send(page, flow).evaluate((button) => {
        const form = (button as HTMLButtonElement).form!;
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(await page.evaluate(() => window.enrollmentTest.calls.length)).toBe(1);
      await page.evaluate(() => window.enrollmentTest.lose(0, false));
      await page.getByRole("button", { name: "Retry sending this request" }).evaluate((button) => {
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(await page.evaluate(() => window.enrollmentTest.calls.length)).toBe(2);
      await page.evaluate(() => window.enrollmentTest.accept(1));
      await page.getByRole("heading", { name: "Request sent", exact: true }).waitFor();
    }), 15_000);
  }
});
