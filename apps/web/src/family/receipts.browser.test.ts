import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

const harness = `
import React,{act} from 'react';import {createRoot} from 'react-dom/client';
import {WorkspaceRouter} from '/src/live/WorkspaceRouter.tsx';
import {FamilyApp} from '/src/family/FamilyApp.tsx';import {TrackPage} from '/src/family/TrackPage.tsx';
import {TrackStore} from '/src/tracking/store.ts';import {fixtureSource} from '/src/dev/fixtureSource.ts';
import {myRunReady,myRouteReady} from '@itssb/contracts/fixtures';import {installStyles} from '/src/styles.ts';
installStyles();const mode=new URLSearchParams(location.search).get('case');
if(mode==='workspace')window.history.replaceState(null,'','#/track');
const env=body=>({schemaVersion:1,serverNowMs:1795609100000,...body});const watches=[],mutations=[];
const assignments=['a','b'].map((id,i)=>({assignmentId:id,studentId:id,relationship:mode==='student'&&!i?'self':'guardian',direction:'to_school',
 studentDisplayName:i?'Riley Fictional':'Sam Fictional',routeLabel:'Current route '+id,stopLabel:'Current stop '+id}));
const record=(source='student_qr_claim',status='boarded')=>({checkInId:'record',source,status,recordedAtMs:1000,receivedAtMs:2000});
const current=(id,checkIn=record(),runId='run-'+id)=>env({status:'ready',assignmentId:id,runId,checkIn});
const history=(id,cursor)=>env({status:'ready',assignmentId:id,nextCursor:cursor?null:'older',
 receipts:Array.from({length:cursor?2:10},(_,i)=>({runId:id+'-run-'+(i+(cursor?10:0)),routeLabel:'Historical route '+id,
 studentDisplayName:id==='a'?'Sam Fictional':'Riley Fictional',stopLabel:'Former stop '+id,state:'completed',
 rosterCapturedAtMs:1795608000000,startedAtMs:1795608100000,endedAtMs:1795609000000,
 checkIn:i===3?null:record(i===0?'staff_correction':i===1?'staff_recorded':'student_qr_claim',i===0?'not_boarded':'boarded')}))});
const family={watch(name,args,onValue,onError){const w={name,args:{...args},onValue,onError,stopped:false};watches.push(w);
 if(name==='tracking:myAssignments')onValue(env({status:'ready',assignments}));
 else if(name==='checkIns:forAssignment')onValue(current(args.assignmentId));else if(name==='checkIns:receiptsForAssignment'){
 if(mode==='failure'&&watches.filter(x=>x.name===name).length===1)onError(Error('Offline'));
 else if(mode==='empty')onValue(env({status:'ready',assignmentId:args.assignmentId,receipts:[],nextCursor:null}));
 else onValue(history(args.assignmentId,args.cursor));}else onValue(env({status:'ready',requests:[]}));return()=>{w.stopped=true;};},
 async mutate(name,args){mutations.push({name,args});throw Error('Read-only records cannot send commands');}};
const emitRuns=new Map();let emitAssignments;const live={...fixtureSource('live'),assignments(emit){emitAssignments=emit;emit(env({status:'ready',assignments}));return()=>{};},
 route(id,emit){emit({...myRouteReady,assignmentId:id,serverNowMs:Date.now()});return()=>{};},
 run(id,emit){emitRuns.set(id,emit);emit({...myRunReady,assignmentId:id,serverNowMs:Date.now(),run:{...myRunReady.run,runId:'run-'+id}});return()=>{};}};
const update=async change=>{globalThis.IS_REACT_ACT_ENVIRONMENT=true;try{await act(async()=>change());}finally{globalThis.IS_REACT_ACT_ENVIRONMENT=false;}};
window.receiptTest={watches,mutations,current,history,emit(i,value){return update(()=>watches[i].onValue(value));},
 nextRun(){return update(()=>emitRuns.get('a')({...myRunReady,assignmentId:'a',serverNowMs:Date.now(),run:{...myRunReady.run,runId:'next-run'}}));},
 fail(i){return update(()=>watches[i].onError(Error('Offline')));},remove(){return update(()=>emitAssignments(env({status:'ready',assignments:[]})));}};
const store=new TrackStore(live);
const familyApp=<FamilyApp source={family} store={store} track={<TrackPage store={store} familySource={family} onSignIn={()=>{}}/>}/>;
const staff={watch(name,args,emit){emit(env({status:'ready',routes:[]}));return()=>{};}};
createRoot(document.getElementById('root')).render(<main className='shell'>{mode==='workspace'
 ?<WorkspaceRouter source={staff} family={familyApp} staff={<h1>Fictional staff workspace</h1>}/>:familyApp}</main>);
`;

declare global { interface Window { receiptTest: {
  watches: { name: string; args: Record<string, string>; stopped: boolean }[]; mutations: unknown[];
  current(id: string, record?: unknown, runId?: string | null): unknown; history(id: string, cursor?: string): unknown;
  emit(index: number, value: unknown): Promise<void>; nextRun(): Promise<void>; fail(index: number): Promise<void>; remove(): Promise<void>;
} } }
let server: ViteDevServer; let browser: Browser; let url: string;
beforeAll(async () => {
  server = await createServer({ root: new URL("../../", import.meta.url).pathname, configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
    cacheDir: "node_modules/.vite-family-receipts", optimizeDeps: { noDiscovery: true,
      include: ["react", "react-dom/client", "react/jsx-dev-runtime", "convex/server"] },
    server: { host: "127.0.0.1", port: 0 }, plugins: [{ name: "family-receipts-test",
      resolveId: id => id === "/receipts-test.tsx" ? id : undefined, load: id => id === "/receipts-test.tsx" ? harness : undefined,
      configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/receipts-test?")) return next(); res.setHeader("Content-Type", "text/html");
        res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/receipts-test.tsx"></script>'));
      }); } }] });
  await server.listen(); url = server.resolvedUrls!.local[0]!;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
}, 30_000);
afterAll(async () => { await browser?.close(); await server?.close(); });
async function mounted(test: (page: Page) => Promise<void>, mode = "normal", width = 390, colorScheme: "light" | "dark" = "light") {
  const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme }); page.setDefaultTimeout(3000);
  try {
    await page.route("https://tile.openstreetmap.org/**", route => route.abort());
    await page.goto(`${url}receipts-test?case=${mode}`);
    await test(page);
  } finally { await page.close(); }
}
const records = (page: Page) => page.getByRole("region", { name: "Check-in records", exact: true });
const rows = (page: Page) => page.locator("[data-receipt]");
async function open(page: Page) {
  const link = page.getByRole("link", { name: "Trip records", exact: true });
  if (await link.getAttribute("aria-current") !== "page") await link.press("Enter");
  await page.getByRole("heading", { name: "Trip records", exact: true }).waitFor();
  await page.locator('.trip-record-history[aria-busy="false"]').waitFor();
}
async function index(page: Page, name: string, last = false) {
  return page.evaluate(({ name: queryName, last: latest }) => { const all = window.receiptTest.watches.map((w, i) => ({ w, i })).filter(({ w }) => w.name === queryName);
    return (latest ? all.at(-1) : all[0])!.i; }, { name, last });
}
async function capture(page: Page, name: string) {
  if (process.env.RECEIPTS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.RECEIPTS_SCREENSHOT_DIR}/${name}.png`, fullPage: true });
}
describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("family read-only trip receipts", () => {
  it("shows the current guardian scan, correction and next-run reset without submission", () => mounted(async page => {
    await records(page).getByText("Student scan recorded", { exact: true }).waitFor();
    const current = await index(page, "checkIns:forAssignment");
    await page.evaluate(i => window.receiptTest.emit(i, window.receiptTest.current("a", {
      checkInId: "fix", status: "not_boarded", source: "staff_correction", recordedAtMs: 1000, receivedAtMs: 2000,
    })), current);
    await records(page).getByText("Corrected to not boarded by staff", { exact: true }).waitFor();
    expect(await records(page).innerText()).toContain("Received by school");
    await page.evaluate(() => window.receiptTest.nextRun());
    await page.evaluate(i => window.receiptTest.emit(i, window.receiptTest.current("a", null, "next-run")), current);
    await records(page).getByText("No check-in recorded", { exact: true }).waitFor();
    expect(await records(page).getByText("Corrected to not boarded by staff", { exact: true }).count()).toBe(0);
    expect(await records(page).getByRole("button", { name: "Check in", exact: true }).count()).toBe(0);
    expect(await page.evaluate(() => window.receiptTest.mutations.length)).toBe(0);
  }));
  it("puts the current guardian record before the map and keeps history behind Trip records", () => mounted(async page => {
    await records(page).getByText("Student scan recorded", { exact: true }).waitFor();
    expect(await page.getByRole("link", { name: "Check in", exact: true }).count()).toBe(0);
    expect(await page.evaluate(() => window.receiptTest.watches.filter(w => w.name === "checkIns:receiptsForAssignment").length)).toBe(0);
    const receipt = await records(page).boundingBox();
    const map = await page.getByRole("region", { name: "Route map", exact: true }).boundingBox();
    expect(receipt!.y).toBeLessThan(map!.y);
    await open(page);
    expect(await page.getByRole("region", { name: "Route map", exact: true }).count()).toBe(0);
    expect(await rows(page).count()).toBe(10);
  }));
  it("keeps the approved student's check-in action separate from records", () => mounted(async page => {
    const checkIn = page.getByRole("link", { name: "Check in", exact: true });
    await checkIn.waitFor();
    await open(page);
    await checkIn.press("Enter");
    await page.getByRole("heading", { name: "Check in", exact: true }).waitFor();
    expect(await records(page).count()).toBe(0);
  }, "student"));
  it("hides the previous current record when tracking advances before the receipt subscription", () => mounted(async page => {
    await records(page).getByText("Student scan recorded", { exact: true }).waitFor();
    const current = await index(page, "checkIns:forAssignment");
    await page.evaluate(() => window.receiptTest.nextRun());
    expect(await records(page).getByText("Student scan recorded", { exact: true }).count()).toBe(0);
    await page.evaluate(i => window.receiptTest.emit(i, window.receiptTest.current("a", null, "next-run")), current);
    await records(page).getByText("No check-in recorded", { exact: true }).waitFor();
  }));
  it("pages bounded recorded facts with captured labels, sources and missing outcomes", () => mounted(async page => {
    await open(page); expect(await rows(page).count()).toBe(10);
    expect(await rows(page).first().innerText()).toContain("Corrected to not boarded by staff");
    expect(await rows(page).first().innerText()).not.toContain("Roster received");
    await capture(page, "history-compact");
    await rows(page).first().locator("summary").press("Enter");
    expect(await rows(page).first().innerText()).toContain("Former stop a");
    expect(await rows(page).first().innerText()).toContain("Roster received");
    expect(await rows(page).first().innerText()).toContain("Received by school");
    await capture(page, "history-detail");
    expect(await rows(page).nth(1).innerText()).toContain("Boarding recorded by staff");
    expect(await rows(page).nth(3).innerText()).toContain("No check-in recorded");
    const old = await index(page, "checkIns:receiptsForAssignment");
    await page.getByRole("button", { name: "Older trips", exact: true }).click();
    await page.locator('[data-receipt="a-run-10"]').waitFor(); expect(await rows(page).count()).toBe(2);
    await page.evaluate(i => window.receiptTest.emit(i, window.receiptTest.history("a")), old);
    expect(await rows(page).count()).toBe(2); expect(await page.locator('[data-receipt="a-run-0"]').count()).toBe(0);
    await capture(page, "history-older"); await page.getByRole("button", { name: "Newer trips", exact: true }).click();
    await page.locator('[data-receipt="a-run-0"]').waitFor(); expect(await rows(page).count()).toBe(10);
    expect(await page.locator('[data-receipt="a-run-10"]').count()).toBe(0);
  }));
  it("switches child without restoring previous records or cursors", () => mounted(async page => {
    await open(page); const oldCurrent = await index(page, "checkIns:forAssignment", true); const oldHistory = await index(page, "checkIns:receiptsForAssignment");
    await page.getByRole("button", { name: "Older trips", exact: true }).click(); await page.locator('[data-receipt="a-run-10"]').waitFor();
    await page.getByRole("button", { name: "Riley Fictional", exact: true }).click();
    await records(page).getByText("Student scan recorded", { exact: true }).waitFor(); await open(page);
    await page.locator('[data-receipt="b-run-0"]').waitFor();
    await page.evaluate(async ({ current, history }) => {
      await window.receiptTest.emit(current, window.receiptTest.current("a")); await window.receiptTest.emit(history, window.receiptTest.history("a"));
    }, { current: oldCurrent, history: oldHistory });
    expect(await records(page).innerText()).not.toContain("Sam Fictional");
    await rows(page).first().locator("summary").press("Enter");
    expect(await rows(page).first().innerText()).toContain("Riley Fictional");
    expect(await page.getByRole("button", { name: "Newer trips", exact: true }).isDisabled()).toBe(true);
  }));
  it("clears revoked records and distinguishes denial from empty history", () => mounted(async page => {
    await open(page); const history = await index(page, "checkIns:receiptsForAssignment");
    await page.evaluate(i => window.receiptTest.emit(i, {schemaVersion:1,serverNowMs:2000,status:"access_unavailable",reason:"not_permitted"}), history);
    await records(page).getByText("Trip records are no longer available for this assignment.", { exact: true }).waitFor();
    expect(await rows(page).count()).toBe(0); expect(await records(page).getByText("No recent trip records", { exact: true }).count()).toBe(0);
    await page.evaluate(() => window.receiptTest.remove()); expect(await records(page).count()).toBe(0);
  }));
  it("retries failed history without a command", () => mounted(async page => {
    await open(page); const retry = page.getByRole("button", { name: "Try records again", exact: true }); await retry.waitFor();
    expect(await records(page).getByText("No recent trip records", { exact: true }).count()).toBe(0);
    await capture(page, "history-failure"); await retry.click(); await page.locator('[data-receipt="a-run-0"]').waitFor();
    expect(await page.evaluate(() => window.receiptTest.mutations.length)).toBe(0);
  }, "failure"));
  it("stops hidden reads and rejects delayed callbacks after returning", () => mounted(async page => {
    await open(page); const old = await index(page, "checkIns:receiptsForAssignment");
    await page.getByRole("link", { name: "My requests", exact: true }).click();
    await page.getByRole("heading", { name: "My requests", exact: true }).waitFor();
    await page.waitForFunction(i => window.receiptTest.watches[i]!.stopped, old);
    expect(await page.evaluate(i => window.receiptTest.watches[i]!.stopped, old)).toBe(true);
    await page.getByRole("link", { name: "Track", exact: true }).click();
    await records(page).getByText("Student scan recorded", { exact: true }).waitFor();
    await page.evaluate(i => window.receiptTest.emit(i, window.receiptTest.history("a")), old);
    expect(await rows(page).count()).toBe(0); await open(page); await page.locator('[data-receipt="a-run-0"]').waitFor();
  }));
  it("drops visible records and their context when the browser backgrounds", () => mounted(async page => {
    await open(page);
    const old = await index(page, "checkIns:receiptsForAssignment");
    const current = await index(page, "checkIns:forAssignment", true);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForFunction(ids => ids.every(i => window.receiptTest.watches[i]!.stopped), [old, current]);
    expect(await page.getByRole("heading", { name: "Trip records", exact: true }).count()).toBe(0);
    expect(await rows(page).count()).toBe(0);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await open(page);
    expect(await index(page, "checkIns:receiptsForAssignment", true)).toBeGreaterThan(old);
  }));
  it("stops hidden workspace reads and rejects their callbacks after fresh family entry", () => mounted(async page => {
    await open(page);
    const current = await index(page, "checkIns:forAssignment", true);
    const history = await index(page, "checkIns:receiptsForAssignment");
    await page.getByRole("button", { name: "Older trips", exact: true }).click();
    await page.locator('[data-receipt="a-run-10"]').waitFor();
    const older = await index(page, "checkIns:receiptsForAssignment", true);
    await page.getByRole("link", { name: "Staff workspace", exact: true }).click();
    await page.getByRole("heading", { name: "Fictional staff workspace", exact: true }).waitFor();
    expect(await page.evaluate(ids => ids.every(i => window.receiptTest.watches[i]!.stopped), [current, history, older])).toBe(true);
    const late = async () => page.evaluate(async ({ current, older }) => {
      await window.receiptTest.emit(current, window.receiptTest.current("a", {
        checkInId: "late", source: "staff_correction", status: "not_boarded", recordedAtMs: 1000, receivedAtMs: 2000,
      }));
      await window.receiptTest.emit(older, window.receiptTest.history("a", "older"));
    }, { current, older });
    await late();
    expect(await records(page).count()).toBe(0);
    await page.getByRole("link", { name: "Family trips", exact: true }).click();
    await records(page).getByText("Student scan recorded", { exact: true }).waitFor();
    expect(await index(page, "checkIns:forAssignment", true)).toBeGreaterThan(current);
    await late();
    expect(await records(page).getByText("Corrected to not boarded by staff", { exact: true }).count()).toBe(0);
    expect(await rows(page).count()).toBe(0);
    await open(page);
    await page.locator('[data-receipt="a-run-0"]').waitFor();
    expect(await index(page, "checkIns:receiptsForAssignment", true)).toBeGreaterThan(older);
    await late();
    expect(await rows(page).count()).toBe(10);
    expect(await page.locator('[data-receipt="a-run-10"]').count()).toBe(0);
    expect(await page.getByRole("button", { name: "Newer trips", exact: true }).isDisabled()).toBe(true);
    expect(await page.evaluate(() => window.receiptTest.mutations.length)).toBe(0);
  }, "workspace"));
  for (const width of [390, 1280]) for (const theme of ["light", "dark"] as const) {
    it(`fits empty history at ${width} ${theme}`, () => mounted(async page => {
      await open(page); await records(page).getByText("No recent trip records", { exact: true }).waitFor();
      const explanation = await records(page).innerText();
      expect(explanation).toContain("A missing record leaves attendance unconfirmed");
      expect(explanation).toContain("Ask your school for records from an earlier approval");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await capture(page, `history-empty-${width}-${theme}`);
    }, "empty", width, theme));
  }
});
