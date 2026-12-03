import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Mounted review pages with fictional requests; the test pushes live updates. No backend is contacted.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { EnrollmentPage, GuardianLinksPage } from '/src/staff/EnrollmentPages.tsx';
import { installStyles } from '/src/styles.ts';
installStyles();
const links = new URLSearchParams(location.search).has('links');
const NAMES = ['Alex Fictional', 'Blake Fictional', 'Casey Fictional', 'Drew Fictional', 'Emery Fictional', 'Frankie Newcomer'];
const stops = [{ stopId: 'stop-oak', label: 'Oak stop', sequence: 0, instructions: null }, { stopId: 'stop-pine', label: 'Pine stop', sequence: 1, instructions: null }];
const account = n => ({ displayName: 'Guardian ' + n, verifiedEmail: 'guardian.' + n + '@example.invalid' });
const enrollment = n => ({ enrollmentRequestId: 'request-' + n, routeId: 'route-a', routeLabel: 'Fictional morning route', direction: 'to_school',
  studentName: NAMES[n], address: (10 + n) + ' Fictional Lane', note: null, requestedStopId: null, requestedStopLabel: null, eligibleStops: stops,
  status: 'pending', submittedAtMs: Date.UTC(2026, 10, 30, 12) - n * 60000, decidedAtMs: null, reviewerName: null, decisionReason: null, assignmentId: null,
  relationship: 'guardian', applicantName: 'Guardian ' + n, applicantAccount: account(n) });
const link = n => ({ linkRequestId: 'link-' + n, guardianName: 'Guardian ' + n, applicantAccount: account(n), studentId: 'child-' + n,
  studentDisplayName: NAMES[n], status: 'pending', submittedAtMs: Date.UTC(2026, 10, 30, 12) - n * 60000, decidedAtMs: null, reviewerName: null, decisionReason: null });
let requests = [0, 1, 2, 3, 4].map(n => links ? link(n) : enrollment(n));
const idOf = r => r.enrollmentRequestId ?? r.linkRequestId;
const child = (studentId, displayName) => ({ studentId, displayName, hasOwnAccount: false, assignments: [], guardians: [] });
let found = [child('student-riley', 'Riley Example'), child('student-robin', 'Robin Example')];
const searches = new Set();
const listeners = new Set();
const pageFailers = new Set();
const calls = [];
window.confirm = () => true;
async function update(change) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(async () => { change(); for (const emit of listeners) emit(); }); }
  finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
}
const source = {
  watch(name, args, emit, fail) {
    if (name === 'routes:page') emit({ schemaVersion: 1, status: 'ready', serverNowMs: 1, routes: [], nextCursor: null });
    else if (name === 'students:search') {
      const matching = () => found.filter(c => c.displayName.toLowerCase().includes(args.text.toLowerCase()));
      const send = () => emit({ schemaVersion: 1, status: 'ready', serverNowMs: 1, students: args.text.length >= 2 ? structuredClone(matching()) : [], hasMore: false });
      searches.add(send); send(); return () => searches.delete(send);
    }
    else if (name === 'students:get') {
      // The chosen child's record by ID, live like the search.
      const send = () => { const one = found.find(c => c.studentId === args.studentId);
        emit(one ? { schemaVersion: 1, status: 'ready', serverNowMs: 1, student: structuredClone(one) } : { schemaVersion: 1, status: 'not_found', serverNowMs: 1 }); };
      searches.add(send); send(); return () => searches.delete(send);
    }
    else if (name.endsWith(':pageRequests')) {
      const send = () => emit({ schemaVersion: 1, status: 'ready', serverNowMs: 1, requests: structuredClone(requests), nextCursor: null });
      listeners.add(send); pageFailers.add(fail); send(); return () => { listeners.delete(send); pageFailers.delete(fail); };
    } else throw Error('Unexpected query ' + name);
    return () => {};
  },
  async mutate(name, args) {
    calls.push({ name, args });
    const id = args.enrollmentRequestId ?? args.linkRequestId;
    // As on the server: the decided request leaves the waiting list before the answer arrives.
    await update(() => { requests = requests.filter(r => idOf(r) !== id); });
    return { schemaVersion: 1, status: name.endsWith(':reject') ? 'rejected' : 'approved', serverNowMs: 2, assignmentId: 'a', guardianLinkId: 'g' };
  },
  act: async () => { throw Error('Unexpected action'); },
};
window.queueTest = {
  calls,
  /** Another reviewer decides a request. */
  decideElsewhere(id) { return update(() => { requests = requests.filter(r => idOf(r) !== id); }); },
  /** A newer request arrives at the top of the waiting list. */
  arrive() { return update(() => { requests = [{ ...(links ? link(5) : enrollment(5)), submittedAtMs: Date.UTC(2026, 10, 30, 13) }, ...requests]; }); },
  /** The request read fails, as when the connection drops. */
  async failPage() {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    try { await act(async () => { for (const onError of pageFailers) onError(Error('Fictional outage')); }); }
    finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
  },
  /** The request read recovers. */
  recoverPage() { return update(() => {}); },
  /** A newly saved school record starts matching the child-record search. */
  async searchArrives() {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    try { await act(async () => { found = [child('student-rowan', 'Rowan Example'), ...found]; for (const send of searches) send(); }); }
    finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
  },
  /** Moves the page content down without a data change, as a late layout shift would; scroll anchoring would hide it. */
  shiftLayout(px) {
    document.documentElement.style.overflowAnchor = 'none';
    const spacer = document.createElement('div'); spacer.style.height = px + 'px'; document.getElementById('root').before(spacer);
  },
};
await update(() => createRoot(document.getElementById('root')).render(<main className="shell">{links ? <GuardianLinksPage source={source} /> : <EnrollmentPage source={source} />}</main>));
`;

declare global {
  interface Window {
    queueTest: {
      calls: { name: string; args: Record<string, unknown> }[];
      decideElsewhere(id: string): Promise<void>;
      arrive(): Promise<void>;
      searchArrives(): Promise<void>;
      failPage(): Promise<void>;
      recoverPage(): Promise<void>;
      shiftLayout(px: number): void;
    };
  }
}

const VERIFY = "I verified this sign-in, the child's school record, and this relationship against school records.";
const list = (page: Page) => page.getByRole("list", { name: /requests on this page$/ });
const choose = (page: Page, name: string) => list(page).getByRole("button", { name: new RegExp(`^${name} `) });
/** Only the selected request's panel is shown; hidden panels keep their drafts. */
const detail = (page: Page) => page.locator(".staff-inventory-panel:not([hidden])");

async function capture(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.STAFF_QUEUE_CAPTURES) {
    mkdirSync(process.env.STAFF_QUEUE_CAPTURES, { recursive: true });
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: join(process.env.STAFF_QUEUE_CAPTURES, `staff-queue-${name}.png`), fullPage: true });
  }
}
// After a full-page capture, Chromium can scroll on the next focus by pointer, so tests continue by keyboard.

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("compact review queues", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-review-queues", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "review-queue-test", resolveId: id => id === "/queue-test.tsx" ? id : undefined,
        load: id => id === "/queue-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/queue-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/queue-test.tsx"></script>'));
        }); } }],
    });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function withPage(kind: "enrollment" | "links", width: number, test: (page: Page) => Promise<void>, options: { clock?: boolean } = {}) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true });
    page.setDefaultTimeout(4000);
    try {
      if (options.clock) await page.clock.install();
      // The first load compiles the page; the shorter limit is for interactions.
      await page.goto(`${url}queue-test?${kind}=1`, { timeout: 15_000 });
      await choose(page, "Alex Fictional").waitFor({ timeout: 15_000 });
      await test(page);
    } finally { await page.close(); }
  }

  it("keeps each enrollment draft across selection and never carries verification to another child", () => withPage("enrollment", 390, async (page) => {
    await page.getByText("5 requests waiting for review on this page.", { exact: true }).waitFor();
    // List rows hold only what is needed to choose; the address and sign-in stay in the selected detail.
    expect(await list(page).innerText()).not.toMatch(/Fictional Lane|@/);
    await detail(page).getByText("10 Fictional Lane", { exact: true }).waitFor();
    expect(await choose(page, "Alex Fictional").getAttribute("aria-pressed")).toBe("true");
    await detail(page).getByLabel("School child record", { exact: true }).selectOption("new");
    await detail(page).getByLabel("Approve at stop", { exact: true }).selectOption("stop-pine");
    await detail(page).getByLabel(VERIFY, { exact: true }).check();
    expect(await detail(page).getByRole("button", { name: "Approve", exact: true }).isEnabled()).toBe(true);

    await choose(page, "Blake Fictional").click();
    await detail(page).getByRole("heading", { name: "Blake Fictional", exact: true }).waitFor();
    expect(await detail(page).getByLabel(VERIFY, { exact: true }).isChecked()).toBe(false);
    expect(await detail(page).getByRole("button", { name: "Approve", exact: true }).isDisabled()).toBe(true);
    expect(await detail(page).getByLabel("School child record", { exact: true }).inputValue()).toBe("");
    await detail(page).getByLabel("Reason for rejecting (shown to the family)").fill("This address is inside the walking zone.");
    await capture(page, "enrollment-draft");

    await choose(page, "Alex Fictional").press("Enter");
    await detail(page).getByRole("heading", { name: "Alex Fictional", exact: true }).waitFor();
    expect(await detail(page).getByLabel("School child record", { exact: true }).inputValue()).toBe("new");
    expect(await detail(page).getByLabel("Approve at stop", { exact: true }).inputValue()).toBe("stop-pine");
    // Leaving a request clears its verification too: returning means checking again.
    expect(await detail(page).getByLabel(VERIFY, { exact: true }).isChecked()).toBe(false);
    expect(await detail(page).getByRole("button", { name: "Approve", exact: true }).isDisabled()).toBe(true);

    await page.getByRole("button", { name: "Next waiting request", exact: true }).press("Enter");
    await detail(page).getByRole("heading", { name: "Blake Fictional", exact: true }).waitFor();
    expect(await detail(page).getByLabel("Reason for rejecting (shown to the family)").inputValue()).toBe("This address is inside the walking zone.");
    await detail(page).getByRole("button", { name: "Reject with this reason", exact: true }).press("Enter");
    await page.waitForFunction(() => window.queueTest.calls.length === 1);
    expect(await page.evaluate(() => window.queueTest.calls)).toEqual([
      { name: "enrollment:reject", args: { enrollmentRequestId: "request-1", reason: "This address is inside the walking zone." } },
    ]);
    // The decided request leaves the list: its own outcome stays, and nothing else is selected.
    await detail(page).getByText("Blake Fictional's request left this list after your decision.", { exact: true }).waitFor();
    await detail(page).getByText("Rejected. The family sees your reason.", { exact: true }).waitFor();
    expect(await list(page).locator("[aria-pressed=true]").count()).toBe(0);
    await page.getByText("4 requests waiting for review on this page.", { exact: true }).waitFor();

    await page.getByRole("button", { name: "Next waiting request", exact: true }).press("Enter");
    await detail(page).getByRole("heading", { name: "Casey Fictional", exact: true }).waitFor();
    await choose(page, "Alex Fictional").press("Enter");
    await detail(page).getByLabel(VERIFY, { exact: true }).press("Space");
    await detail(page).getByRole("button", { name: "Approve", exact: true }).press("Enter");
    await page.waitForFunction(() => window.queueTest.calls.length === 2);
    expect(await page.evaluate(() => window.queueTest.calls[1])).toEqual(
      { name: "enrollment:approve", args: { enrollmentRequestId: "request-0", stopId: "stop-pine", relationship: "guardian" } });
  }), 20_000);

  it("keeps guardian link verification with one request and their rejection drafts with each", () => withPage("links", 1280, async (page) => {
    await detail(page).getByText("Verified email: guardian.0@example.invalid", { exact: true }).waitFor();
    // List rows hold only what is needed to choose; the verified email stays in the selected detail.
    expect(await list(page).innerText()).not.toMatch(/@/);
    await detail(page).getByLabel(VERIFY, { exact: true }).check();
    await detail(page).getByLabel("Reason for rejecting").fill("Please redeem a new guardian code.");
    await choose(page, "Blake Fictional").click();
    await detail(page).getByText("Verified email: guardian.1@example.invalid", { exact: true }).waitFor();
    expect(await detail(page).getByLabel(VERIFY, { exact: true }).isChecked()).toBe(false);
    expect(await detail(page).getByRole("button", { name: "Approve link", exact: true }).isDisabled()).toBe(true);
    expect(await detail(page).getByLabel("Reason for rejecting").inputValue()).toBe("");
    await capture(page, "guardian-second");
    await choose(page, "Alex Fictional").press("Enter");
    expect(await detail(page).getByLabel(VERIFY, { exact: true }).isChecked()).toBe(false);
    expect(await detail(page).getByLabel("Reason for rejecting").inputValue()).toBe("Please redeem a new guardian code.");
    await detail(page).getByLabel(VERIFY, { exact: true }).press("Space");
    await detail(page).getByRole("button", { name: "Approve link", exact: true }).press("Enter");
    await page.waitForFunction(() => window.queueTest.calls.length === 1);
    expect(await page.evaluate(() => window.queueTest.calls)).toEqual([{ name: "guardianLinks:approve", args: { linkRequestId: "link-0", identityVerified: true } }]);
  }), 20_000);

  for (const kind of ["enrollment", "links"] as const) {
    it(`says plainly when another reviewer's decision removes the selected ${kind} request, and selects nothing`, () => withPage(kind, 390, async (page) => {
      await choose(page, "Casey Fictional").click();
      await detail(page).getByLabel(kind === "links" ? "Reason for rejecting" : "Reason for rejecting (shown to the family)").fill("Draft for Casey.");
      await page.evaluate(() => window.queueTest.decideElsewhere(new URLSearchParams(location.search).has("links") ? "link-2" : "request-2"));
      await detail(page).getByText("Casey Fictional's request is no longer on this page. Another reviewer may have decided it, or newer requests moved it to an older page.", { exact: true }).waitFor();
      expect(await list(page).locator("[aria-pressed=true]").count()).toBe(0);
      expect(await detail(page).getByRole("button").count()).toBe(0);
      expect(await detail(page).locator("textarea, input, select").count()).toBe(0);
      expect(await choose(page, "Casey Fictional").count()).toBe(0);
      await capture(page, `${kind}-left-elsewhere`);
      // Moving on is a deliberate choice: the request after the one that left.
      await page.getByRole("button", { name: "Next waiting request", exact: true }).press("Enter");
      await detail(page).getByText(kind === "links" ? "Verified email: guardian.3@example.invalid" : "13 Fictional Lane", { exact: true }).waitFor();
      expect(await choose(page, "Drew Fictional").getAttribute("aria-pressed")).toBe("true");
      expect(await page.evaluate(() => window.queueTest.calls)).toEqual([]);
    }), 20_000);
  }

  for (const input of ["mouse", "touch"] as const) {
    it(`keeps a pressed request in place while a newer request arrives (${input})`, () => withPage("enrollment", 1280, async (page) => {
      const target = choose(page, "Casey Fictional");
      await target.scrollIntoViewIfNeeded();
      const before = await target.boundingBox();
      expect(before).not.toBeNull();
      // The list itself is not scrolled, so nothing but the hold can keep the pressed request still.
      expect(await list(page).evaluate(el => el.scrollTop)).toBe(0);
      expect(before!.y + before!.height).toBeLessThan(844);
      const x = before!.x + before!.width / 2, y = before!.y + before!.height / 2;
      const touch = await page.context().newCDPSession(page);
      if (input === "touch") await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      else { await page.mouse.move(x, y); await page.mouse.down(); }
      await page.evaluate(() => window.queueTest.arrive());
      expect(await target.boundingBox()).toEqual(before);
      // Still pressed: the count describes the list as shown, with what is waiting.
      expect(await page.getByRole("status").filter({ hasText: /waiting for review on this page/ }).innerText())
        .toBe("5 requests waiting for review on this page when this list was shown. 1 new request is waiting.");
      if (input === "touch") await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      else await page.mouse.up();
      await touch.detach();
      await detail(page).getByRole("heading", { name: "Casey Fictional", exact: true }).waitFor();
      // The held update shows once the press ends, and the selection stays on the same request.
      await choose(page, "Frankie Newcomer").waitFor();
      expect(await choose(page, "Casey Fictional").getAttribute("aria-pressed")).toBe("true");
      await page.getByText("6 requests waiting for review on this page.", { exact: true }).waitFor();
    }), 20_000);
  }
  for (const input of ["mouse", "touch"] as const) {
    it(`keeps a pressed child-record match still while the search updates (${input})`, () => withPage("enrollment", 390, async (page) => {
      await detail(page).getByLabel("School child record", { exact: true }).selectOption("existing");
      await detail(page).getByLabel("Search school children by name", { exact: true }).fill("Example");
      const target = detail(page).getByRole("button", { name: /^Robin Example ·/ });
      await target.scrollIntoViewIfNeeded();
      const before = await target.boundingBox();
      const x = before!.x + before!.width / 2, y = before!.y + before!.height / 2;
      const touch = await page.context().newCDPSession(page);
      if (input === "touch") await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      else { await page.mouse.move(x, y); await page.mouse.down(); }
      await page.evaluate(() => window.queueTest.searchArrives());
      expect(await target.boundingBox()).toEqual(before);
      if (input === "touch") await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      else await page.mouse.up();
      await touch.detach();
      await detail(page).getByText("Selected school child: Robin Example", { exact: true }).waitFor();
    }), 20_000);
  }

  it("says so on screen when a tap lands on a different match than the one pressed", () => withPage("enrollment", 390, async (page) => {
    await detail(page).getByLabel("School child record", { exact: true }).selectOption("existing");
    await detail(page).getByLabel("Search school children by name", { exact: true }).fill("Example");
    const pressed = detail(page).getByRole("button", { name: /^Robin Example ·/ });
    const above = detail(page).getByRole("button", { name: /^Riley Example ·/ });
    await pressed.scrollIntoViewIfNeeded();
    const [from, box] = [await above.boundingBox(), await pressed.boundingBox()];
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }] });
    // A shift the hold cannot prevent puts another child's match under the finger.
    await page.evaluate(px => window.queueTest.shiftLayout(px), box!.y - from!.y);
    expect(await above.boundingBox()).toEqual(box);
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touch.detach();
    await detail(page).getByRole("alert").filter({ hasText: "That tap did nothing because the screen changed under it. Check your choice and tap again." }).waitFor();
    expect(await detail(page).getByText(/^Selected school child/).count()).toBe(0);
    await capture(page, "child-search-tap-dropped");
  }), 20_000);

  it("says so and selects nothing when a read failure interrupts a press on the list", () => withPage("enrollment", 1280, async (page) => {
    const target = choose(page, "Casey Fictional");
    await target.scrollIntoViewIfNeeded();
    const box = (await target.boundingBox())!;
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    expect(await target.evaluate((button, { x, y }) => button.contains(document.elementFromPoint(x, y)), center)).toBe(true);
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.evaluate(() => window.queueTest.failPage());
    await page.evaluate(() => window.queueTest.recoverPage());
    await page.mouse.up();
    await page.getByRole("alert").filter({ hasText: "That tap did nothing because the screen changed under it. Check your choice and tap again." }).first().waitFor();
    expect(await choose(page, "Casey Fictional").getAttribute("aria-pressed")).toBe("false");
    expect(await page.evaluate(() => window.queueTest.calls)).toEqual([]);
  }), 20_000);

  it("describes empty child-record matches as shown while a newer match waits during a press", () => withPage("enrollment", 1280, async (page) => {
    await detail(page).getByLabel("School child record", { exact: true }).selectOption("existing");
    await detail(page).getByLabel("Search school children by name", { exact: true }).fill("Rowan");
    await detail(page).getByText("No matching children. Check spelling before creating a separate record.", { exact: true }).waitFor();
    const box = (await page.getByRole("button", { name: "Back to request list", exact: true }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate(() => window.queueTest.searchArrives());
    // Still pressed: the held matches never claim there is no such child.
    expect(await detail(page).getByText(/^No matching children\. Check spelling/).count()).toBe(0);
    await detail(page).getByText("No matching children when this list was shown. 1 new match is waiting.", { exact: true }).waitFor();
    await page.mouse.up();
    await detail(page).getByRole("button", { name: /^Rowan Example ·/ }).waitFor();
  }), 20_000);

  // A press is dropped when anything deciding its effect changes: its target, its destination or whether it is enabled.
  for (const change of ["destination", "enabled state"] as const) {
    it(`says so and does nothing when Next waiting request changes its ${change} after the hold ends`, () => withPage("enrollment", 1280, async (page) => {
      const box = (await page.getByRole("button", { name: "Next waiting request", exact: true }).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.clock.runFor(6_000);
      // Another reviewer resolves the request the button would open (or every other waiting one).
      for (const id of change === "destination" ? ["request-1"] : ["request-1", "request-2", "request-3", "request-4"]) {
        await page.evaluate(requestId => window.queueTest.decideElsewhere(requestId), id);
      }
      await page.mouse.up();
      await page.getByRole("alert").filter({ hasText: "That tap did nothing because the screen changed under it. Check your choice and tap again." }).first().waitFor();
      expect(await choose(page, "Alex Fictional").getAttribute("aria-pressed")).toBe("true");
      expect(await page.evaluate(() => window.queueTest.calls)).toEqual([]);
    }, { clock: true }), 20_000);
  }

  it("reports a dropped press at the page when the pressed request's panel is hidden", () => withPage("enrollment", 1280, async (page) => {
    await detail(page).getByLabel("Reason for rejecting (shown to the family)").fill("Outside the walking zone.");
    const box = (await detail(page).getByRole("button", { name: "Reject with this reason", exact: true }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    // While the pointer is down, the keyboard selects another request, hiding the pressed one's panel.
    await choose(page, "Blake Fictional").focus();
    await page.keyboard.press("Enter");
    await detail(page).getByRole("heading", { name: "Blake Fictional", exact: true }).waitFor();
    await page.mouse.move(2, box.y);
    await page.mouse.up();
    const notice = page.getByRole("alert").filter({ hasText: "That tap did nothing because the screen changed under it. Check your choice and tap again." });
    await notice.first().waitFor();
    expect(await notice.first().isVisible()).toBe(true);
    expect(await page.evaluate(() => window.queueTest.calls)).toEqual([]);
  }), 20_000);
});
