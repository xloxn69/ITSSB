import { MAX_REASON_LENGTH } from "@itssb/contracts";
import { mkdirSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Fictional routes and children exercise the real route review page; no backend calls.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { StaffApp } from '/src/staff/StaffApp.tsx';
import { installStyles } from '/src/styles.ts';
installStyles();
const params = new URLSearchParams(location.search);
const trip = params.has('trip'), plain = params.has('plain');
const draft = { draftId:'draft_rev', routeId:'route_17', label:'Fictional Route 17', direction:'to_school', status:'submitted', submittedAtMs:1000,
  pointCount:2, stopCount:2, reviewedAtMs:null, reviewerName:null, decisionReason:null, approvedVersionId:null, gapBeforeIndexes:[], checks:params.has("warning") ? [{code:"gps_gap",severity:"warning",message:"GPS gap"}] : [],
  path:[{latitude:34.1,longitude:-83.98},{latitude:34.11,longitude:-83.98}],
  stops:[{sequence:0,label:'Oak & Pine',latitude:34.1,longitude:-83.98,instructions:null},{sequence:1,label:'Maple Court',latitude:34.11,longitude:-83.98,instructions:null}] };
const plan = plain ? { schemaVersion:1, status:'not_applicable', serverNowMs:1000, reason:'no_assignments' } : { schemaVersion:1, status:'ready', serverNowMs:1000,
  draftId:'draft_rev', routeId:'route_17', routeLabel:'Fictional Route 17', currentVersionId:'version_1', currentVersionNumber:1,
  stops:[{ stopId:'oak', label:'Oak & Pine', sequence:0, suggestedSequence:0, students:[{ assignmentId:'a1', studentDisplayName:'Sam Fictional' }] },
    { stopId:'elm', label:'Elm Court', sequence:1, suggestedSequence:null, students:[{ assignmentId:'a2', studentDisplayName:'Alex Fictional' }, { assignmentId:'a3', studentDisplayName:'Robin Fictional' }] }],
  newStops:[{ sequence:0, label:'Oak & Pine' }, { sequence:1, label:'Maple Court' }], activeRunId: trip ? 'run_1' : null, shiftsNamingCurrentVersion:2 };
const calls = [], confirms = [];
let emitPlan = null;
let emitSchedule = null;
let schedule = null;
const serviceTimezone = params.has('schedule') ? 'America/New_York' : null;
const scheduleAnswer = (status = 'ready') => ({ schemaVersion:1, status, serverNowMs:Date.parse('2026-12-02T19:00:00Z'), serviceTimezone, schedule });
let loseReply = null;
window.confirm = (message) => { confirms.push(message); return true; };
const source = { serverTime: async () => 1000,
  watch(name, args, emit) {
    if (name === 'routes:getDraft') emit({ schemaVersion:1, status:'ready', serverNowMs:1000, draft });
    else if (name === 'routeMigrations:plan') { emitPlan = emit; emit(plan); }
    else if (name === 'routeMigrations:scheduledRevision') { emitSchedule = emit; emit(scheduleAnswer()); }
    else emit({ schemaVersion:1, status:'ready', serverNowMs:1000, drafts:[], routes:[], devices:[], drivers:[] });
    return () => {};
  },
  async mutate(name, args) {
    calls.push({ name, args });
    if (params.has('lost') && calls.length === 1) await new Promise((_, reject) => { loseReply = reject; });
    if (params.has('stale-membership')) return { schemaVersion:1, status:'refused', serverNowMs:2000,
      code:'assignment_mapping_required', message:'The reviewed children at each stop could not be confirmed. Reload the review and choose again.' };
    if (name === 'routeMigrations:scheduleRevision') {
      schedule = { scheduleId:'schedule_1', draftId:args.draftId, effectiveServiceDate:args.effectiveServiceDate,
        serviceTimezone:args.serviceTimezone, effectiveAtMs:Date.parse('2026-12-03T05:00:00Z'), state:'scheduled' };
      emitSchedule(scheduleAnswer());
      return scheduleAnswer('ok');
    }
    if (name === 'routeMigrations:cancelScheduledRevision') {
      schedule = { ...schedule, state:'cancelled' };
      emitSchedule(scheduleAnswer());
      return scheduleAnswer('ok');
    }
    return { schemaVersion:1, status:'approved', serverNowMs:2000, routeId:'route_17', routeVersionId:'version_2', versionNumber:2, moved:1, removed:2 }; },
  async act() { throw Error('Unexpected action'); } };
window.migrationTest = { calls, confirms, loseReply() { loseReply(Error("Lost answer")); }, async enroll() {
  // A live update: another child enrolls at Elm Court while staff review.
  const next = { ...plan, stops: plan.stops.map((s) => s.stopId === 'elm' ? { ...s, students: [...s.students, { assignmentId:'a4', studentDisplayName:'Casey Fictional' }] } : s) };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(async () => emitPlan(next)); } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
} };
location.hash = '#/staff/review/draft_rev';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
await act(async () => createRoot(document.getElementById('root')).render(<main className="shell"><StaffApp source={source}/></main>));
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
`;

declare global { interface Window { migrationTest: { calls: { name: string; args: Record<string, unknown> }[]; confirms: string[]; loseReply(): void; enroll(): Promise<void> } } }

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("route revision with enrolled children", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-migration-test", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "route-migration-test", resolveId: id => id === "/migration-test.tsx" ? id : undefined,
        load: id => id === "/migration-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/migration-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/migration-test.tsx"></script>'));
        }); } }] });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function open(variant: string): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(4000);
    await page.goto(`${url}migration-test?${variant}`);
    await page.getByRole("heading", { name: "Fictional Route 17", level: 1 }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    return page;
  }
  async function capture(page: Page, state: string): Promise<void> {
    const out = process.env.MIGRATION_CAPTURES;
    if (!out) return;
    mkdirSync(out, { recursive: true });
    for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 844 }); await page.emulateMedia({ colorScheme });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `${out}/route-migration-${state}-${width}-${colorScheme}.png`, fullPage: true });
    }
  }
  const approve = (page: Page) => page.getByRole("button", { name: "Approve with these stop changes", exact: true });
  const choice = (page: Page, stop: string) => page.getByLabel(`Where children at ${stop} go`, { exact: true });
  const reviewedAssignmentStops = [
    { assignmentId: "a1", stopId: "oak" }, { assignmentId: "a2", stopId: "elm" }, { assignmentId: "a3", stopId: "elm" },
  ];

  it("requires a warning explanation in addition to enrolled stop decisions", async () => {
    const page = await open("warning");
    try {
      await choice(page, "Elm Court").selectOption("1");
      expect(await approve(page).isDisabled()).toBe(true);
      await page.getByLabel("Reason for approving (required for warnings)").fill("Checked the gap against the school route");
      await approve(page).press("Enter");
      await page.waitForFunction(() => window.migrationTest.calls.length === 1);
      expect((await page.evaluate(() => window.migrationTest.calls))[0]?.args).toMatchObject({
        reviewReason: "Checked the gap against the school route", reviewedAssignmentIds: ["a1", "a2", "a3"], reviewedAssignmentStops,
        stopMapping: [{ stopId: "oak", toSequence: 0 }, { stopId: "elm", toSequence: 1 }],
      });
    } finally { await page.close(); }
  });

  it("locks competing decisions and retries the reviewed migration after a lost reply", async () => {
    const page = await open("warning&lost");
    try {
      const reject = page.getByRole("button", { name: "Reject with this reason" });
      const approvalReason = page.getByLabel("Reason for approving (required for warnings)");
      const removalReason = page.getByLabel("Reason for removing children (kept on their records)");
      await page.getByLabel("Reason for rejecting").fill("Possible competing decision");
      await choice(page, "Elm Court").selectOption("remove");
      await removalReason.fill("Elm Court stop closed");
      await approvalReason.fill("Checked the GPS gap");
      await approve(page).press("Enter");
      await page.waitForFunction(() => window.migrationTest.calls.length === 1);
      expect(await reject.isDisabled()).toBe(true);
      expect(await removalReason.isDisabled()).toBe(true);

      await page.evaluate(() => window.migrationTest.loseReply());
      const retry = page.getByRole("button", { name: "Retry the same decision" });
      await retry.waitFor();
      expect(await reject.isDisabled()).toBe(true);
      expect(await approve(page).isDisabled()).toBe(true);
      expect(await approvalReason.isDisabled()).toBe(true);
      expect(await choice(page, "Elm Court").isDisabled()).toBe(true);
      await capture(page, "unanswered");
      // The live plan changed after send: the server, not a re-created client
      // payload, must decide whether the original reviewed set is still valid.
      await page.evaluate(() => window.migrationTest.enroll());
      await retry.press("Enter");
      await page.waitForFunction(() => window.migrationTest.calls.length === 2);
      const [original, retryCall] = await page.evaluate(() => window.migrationTest.calls);
      expect(retryCall).toEqual(original);
      expect(original?.args).toMatchObject({
        reviewedAssignmentIds: ["a1", "a2", "a3"], reviewedAssignmentStops, reviewReason: "Checked the GPS gap",
        removalReason: "Elm Court stop closed",
      });
      expect(await page.evaluate(() => window.migrationTest.confirms.length)).toBe(1);
    } finally { await page.close(); }
  });

  it("needs a decision for every enrolled stop and a reason for removals, then sends exactly that plan", async () => {
    const page = await open("ordinary");
    try {
      await page.getByRole("heading", { name: "Enrolled children" }).waitFor();
      expect(await choice(page, "Oak & Pine").inputValue()).toBe("0"); // suggested by name; staff can still change it
      expect(await choice(page, "Elm Court").inputValue()).toBe("");
      expect(await approve(page).isDisabled()).toBe(true);
      await page.getByText("Choose where the children at Elm Court go.", { exact: true }).waitFor();
      await page.getByText(/^2 current driver shifts name version 1\./).waitFor();
      await capture(page, "choose");
      await choice(page, "Elm Court").selectOption("remove");
      await page.getByText("Give a reason for removing children from this route.", { exact: true }).waitFor();
      expect(await approve(page).isDisabled()).toBe(true);
      await page.getByLabel("Reason for removing children (kept on their records)").fill("Elm Court stop closed");
      await page.getByText("1 child moves · 2 removed from the route", { exact: true }).waitFor();
      await capture(page, "remove");
      await approve(page).press("Enter");
      await page.waitForFunction(() => window.migrationTest.calls.length === 1);
      expect(await page.evaluate(() => window.migrationTest.calls)).toEqual([{ name: "routeMigrations:approveRevision",
        args: { draftId: "draft_rev", stopMapping: [{ stopId: "oak", toSequence: 0 }, { stopId: "elm", toSequence: null }],
          reviewedAssignmentIds: ["a1", "a2", "a3"], reviewedAssignmentStops, removalReason: "Elm Court stop closed" } }]);
      expect(await page.evaluate(() => window.migrationTest.confirms)).toEqual([
        "Approve \"Fictional Route 17\" as version 2? 1 child moves to the chosen stops and 2 are removed from this route. New trips use this version. Drivers need new shifts for it.",
      ]);
      await page.getByText(/^Approved\. Enrolled children now use the new version/).waitFor();
    } finally { await page.close(); }
  });

  it("shows when the server requires a fresh stop review", async () => {
    const page = await open("stale-membership");
    try {
      await choice(page, "Elm Court").selectOption("1");
      await approve(page).press("Enter");
      const refusal = page.getByText(/The reviewed children at each stop could not be confirmed/);
      await refusal.waitFor();
      expect(await refusal.isVisible()).toBe(true);
      expect(await page.getByText(/^Approved\. Enrolled children/).count()).toBe(0);
      await capture(page, "stale-membership");
    } finally { await page.close(); }
  });

  it("schedules the reviewed mapping in school time during an active trip and can cancel it", async () => {
    const page = await open("trip&schedule");
    try {
      await choice(page, "Elm Court").selectOption("1");
      const date = page.getByLabel(/Effective service date/);
      await date.fill("2026-12-02");
      const button = page.getByRole("button", { name: "Schedule with these stop changes" });
      expect(await button.isDisabled()).toBe(true);
      await date.fill("2026-12-03");
      expect(await button.isEnabled()).toBe(true);
      await capture(page, "schedule-date");
      await button.press("Enter");
      await page.getByText("Revision scheduled", { exact: true }).last().waitFor();
      const cancel = page.getByRole("button", { name: "Cancel scheduled revision" });
      expect(await cancel.isVisible()).toBe(true);
      expect(await page.getByRole("button", { name: "Reject with this reason" }).count()).toBe(0);
      expect(await page.evaluate(() => window.migrationTest.calls)).toEqual([{
        name: "routeMigrations:scheduleRevision",
        args: {
          draftId: "draft_rev", currentVersionId: "version_1", requestId: expect.any(String),
          effectiveServiceDate: "2026-12-03", serviceTimezone: "America/New_York",
          reviewedAssignmentStops, stopMapping: [{ stopId: "oak", toSequence: 0 }, { stopId: "elm", toSequence: 1 }],
        },
      }]);
      await capture(page, "scheduled");
      await cancel.press("Enter");
      await page.getByText("This schedule was cancelled. It will not change the route.").waitFor();
      expect(await page.evaluate(() => window.migrationTest.calls[1])).toEqual({
        name: "routeMigrations:cancelScheduledRevision", args: { scheduleId: "schedule_1" },
      });
    } finally { await page.close(); }
  });

  it("moving every stop sends no removal reason", async () => {
    const page = await open("ordinary");
    try {
      await choice(page, "Elm Court").selectOption("1");
      await approve(page).press("Enter");
      await page.waitForFunction(() => window.migrationTest.calls.length === 1);
      expect(await page.evaluate(() => window.migrationTest.calls[0]?.args)).toEqual({ draftId: "draft_rev",
        reviewedAssignmentIds: ["a1", "a2", "a3"], reviewedAssignmentStops, stopMapping: [{ stopId: "oak", toSequence: 0 }, { stopId: "elm", toSequence: 1 }] });
    } finally { await page.close(); }
  });

  it("waits while a trip runs on the current version", async () => {
    const page = await open("trip");
    try {
      await choice(page, "Elm Court").selectOption("1");
      await page.getByText("The current trip keeps this version. Schedule for a future date or approve after it ends.", { exact: true }).waitFor();
      expect(await approve(page).isDisabled()).toBe(true);
      await capture(page, "trip-running");
      expect(await page.evaluate(() => window.migrationTest.calls)).toEqual([]);
    } finally { await page.close(); }
  });

  it("a revision without enrolled children keeps the plain approval", async () => {
    const page = await open("plain");
    try {
      await page.getByRole("button", { name: "Approve this route", exact: true }).waitFor();
      expect(await page.getByRole("heading", { name: "Enrolled children" }).count()).toBe(0);
      const reason = page.getByRole("textbox", { name: /^Reason for approving/ });
      await reason.fill("x".repeat(MAX_REASON_LENGTH + 1));
      expect((await reason.inputValue()).length).toBe(MAX_REASON_LENGTH);
    } finally { await page.close(); }
  });
  it("clears a stop's choice when its children change, so nobody is moved or removed unseen", async () => {
    const page = await open("ordinary");
    try {
      await choice(page, "Elm Court").selectOption("remove");
      await page.getByLabel("Reason for removing children (kept on their records)").fill("Elm Court stop closed");
      expect(await approve(page).isDisabled()).toBe(false);
      await page.evaluate(() => window.migrationTest.enroll());
      await page.getByText("Alex Fictional, Robin Fictional, Casey Fictional", { exact: true }).waitFor();
      expect(await choice(page, "Elm Court").inputValue()).toBe("");
      await page.getByText("The children at this stop changed. Choose again.", { exact: true }).waitFor();
      expect(await approve(page).isDisabled()).toBe(true);
      expect(await choice(page, "Oak & Pine").inputValue()).toBe("0"); // its children did not change
      await capture(page, "children-changed");
      await choice(page, "Elm Court").selectOption("remove");
      await approve(page).press("Enter");
      await page.waitForFunction(() => window.migrationTest.calls.length === 1);
      expect(await page.evaluate(() => window.migrationTest.calls[0]?.args.reviewedAssignmentIds)).toEqual(["a1", "a2", "a3", "a4"]);
      expect(await page.evaluate(() => window.migrationTest.calls[0]?.args.reviewedAssignmentStops))
        .toEqual([...reviewedAssignmentStops, { assignmentId: "a4", stopId: "elm" }]);
    } finally { await page.close(); }
  });
});
