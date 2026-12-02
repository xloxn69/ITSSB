import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Mounted components with fictional subscriptions; no backend is contacted.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { RunAttendancePage } from '/src/staff/EnrollmentPages.tsx';
import { installStyles } from '/src/styles.ts';
installStyles();
async function update(change) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(async () => { change(); }); }
  finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
}
const record = (id) => ({checkInId:id,status:'boarded',source:'staff_recorded',recordedAtMs:1000,receivedAtMs:1000});
const trip = (id) => ({schemaVersion:1,status:'ready',serverNowMs:1000,runId:id,routeLabel:'Fictional '+id,runState:'active',startedAtMs:1000,expectedRosterAvailable:true,students:[{
  assignmentId:'same-assignment',studentDisplayName:'Alex Example',stopLabel:'Fictional stop',seatLabel:null,driverNote:null,
  current:record(id+'-original'),history:[{...record(id+'-original'),recordedByName:'Riley Example',reason:null}]
}]});
const values={A:trip('A'),B:trip('B')};
const listeners=new Set();
const calls=[];
const pending=[];
const source={
  watch(name,args,onValue){const emit=()=>onValue(values[args.runId]);listeners.add(emit);emit();return()=>listeners.delete(emit);},
  mutate(name,args){calls.push({...args});return new Promise((resolve,reject)=>pending.push({resolve,reject,args}));},
  act:async()=>{throw Error('Unexpected action');}
};
const root=createRoot(document.getElementById('root'));
window.attendanceTest={
  calls,
  render(id){return update(()=>root.render(<main className="shell"><RunAttendancePage source={source} runId={id}/></main>));},
  complete(){return update(()=>{values.A.runState='completed'; values.A.students[0].amendmentAssignmentId='recorded-approval';for(const emit of listeners)emit();});},
  reapprove(){return update(()=>{values.A.students[0].assignmentId='replacement-approval';for(const emit of listeners)emit();});},
  correct(){return update(()=>{const s=values.A.students[0];const row={...record('newer'),source:'staff_correction',status:'not_boarded',reason:'Earlier correction',recordedByName:'Riley Example'};s.current=row;s.history.push(row);for(const emit of listeners)emit();});},
  lose(index){return update(()=>pending[index].reject(Error('Lost acknowledgement')));},
  accept(index){return update(()=>pending[index].resolve({schemaVersion:1,status:'accepted',serverNowMs:2000,requestId:pending[index].args.requestId,checkIn:{...record('accepted'),source:'staff_correction',status:pending[index].args.status,
    ...(pending[index].args.historicalAmendment ? {recordedAtMs:2000,receivedAtMs:2000,originalRecordedAtMs:1000} : {})}}));}
};
await window.attendanceTest.render('A');
`;

declare global {
  interface Window {
    attendanceTest: {
      calls: { requestId: string; runId: string; assignmentId: string; correctsCheckInId: string; status: string; reason: string }[];
      render(id: string): Promise<void>;
      complete(): Promise<void>;
      reapprove(): Promise<void>;
      correct(): Promise<void>;
      lose(index: number): Promise<void>;
      accept(index: number): Promise<void>;
    };
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("mounted office correction identity", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "attendance-test", resolveId: (id) => id === "/attendance-test.tsx" ? id : undefined,
        load: (id) => id === "/attendance-test.tsx" ? harness : undefined,
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== "/attendance-test") return next();
            res.setHeader("Content-Type", "text/html");
            res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/attendance-test.tsx"></script>'));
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
    page.setDefaultTimeout(4000);
    try {
      await page.goto(`${url}attendance-test`);
      await page.getByRole("button", { name: "Correct attendance", exact: true }).waitFor();
      await test(page);
    } finally { await page.close(); }
  }
  async function draft(page: Page) {
    await page.getByRole("button", { name: "Correct attendance", exact: true }).click();
    await page.getByLabel("Reason for correction").fill("Wrong student on trip A.");
  }
  async function send(page: Page) {
    await draft(page);
    await page.getByRole("button", { name: "Preview correction", exact: true }).click();
    await page.getByRole("button", { name: "Confirm correction", exact: true }).click();
    await page.waitForFunction(() => window.attendanceTest.calls.length === 1);
  }
  async function switchTrip(page: Page) {
    await page.evaluate(() => window.attendanceTest.render("B"));
    await page.getByRole("heading", { name: "Fictional B", exact: true }).waitFor();
  }

  it("requires a fresh historical confirmation after completion and retries the exact amendment", () => withPage(async (page) => {
    await page.getByRole("button", { name: "Correct attendance", exact: true }).press("Enter");
    await page.getByLabel("Reason for correction").fill("Wrong student on trip A.");
    await page.getByRole("button", { name: "Preview correction", exact: true }).press("Enter");
    await page.evaluate(() => window.attendanceTest.complete());
    expect(await page.getByRole("button", { name: "Confirm correction", exact: true }).isDisabled()).toBe(true);
    await page.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await page.getByRole("button", { name: "Amend past attendance", exact: true }).press("Enter");
    await page.getByRole("button", { name: "Preview amendment", exact: true }).press("Enter");
    await page.getByText(/Families will see:.*Historical amendment by staff/).waitFor();
    await page.getByRole("button", { name: "Confirm amendment", exact: true }).press("Enter");
    await page.waitForFunction(() => window.attendanceTest.calls.length === 1);
    await page.evaluate(() => window.attendanceTest.lose(0));
    await page.getByRole("button", { name: "Retry this correction", exact: true }).press("Enter");
    await page.waitForFunction(() => window.attendanceTest.calls.length === 2);
    const [first, replay] = await page.evaluate(() => window.attendanceTest.calls);
    expect(first).toMatchObject({
      historicalAmendment: true, assignmentId: "recorded-approval", correctsCheckInId: "A-original", runId: "A",
    });
    expect(replay).toEqual(first);
    await page.evaluate(() => window.attendanceTest.accept(1));
    await page.getByRole("status").filter({ hasText: "Historical amendment recorded" }).waitFor();
  }));

  it("discards the previous trip's unsent draft when a cached trip replaces it", () => withPage(async (page) => {
    await draft(page);
    await switchTrip(page);
    expect(await page.locator("textarea").count()).toBe(0);
    await page.getByRole("button", { name: "Correct attendance", exact: true }).click();
    expect(await page.getByLabel("Reason for correction").inputValue()).toBe("");
    expect(await page.evaluate(() => window.attendanceTest.calls)).toEqual([]);
  }));

  it("keeps a late old-trip receipt out of the new trip's correction form", () => withPage(async (page) => {
    await send(page);
    await switchTrip(page);
    await page.evaluate(() => window.attendanceTest.accept(0));
    expect(await page.getByText("Correction recorded. The original remains in history.").count()).toBe(0);
    expect(await page.getByRole("button", { name: "Retry this correction", exact: true }).count()).toBe(0);
    expect(await page.locator("textarea").count()).toBe(0);
    expect((await page.evaluate(() => window.attendanceTest.calls))[0]?.runId).toBe("A");
  }));

  it("preserves an uncertain command across same-student reapproval", () => withPage(async (page) => {
    await send(page);
    await page.evaluate(() => window.attendanceTest.lose(0));
    await page.getByRole("button", { name: "Retry this correction", exact: true }).waitFor();
    await page.evaluate(() => window.attendanceTest.reapprove());
    expect(await page.getByLabel("Reason for correction").isDisabled()).toBe(true);
    expect(await page.getByLabel("Reason for correction").inputValue()).toBe("Wrong student on trip A.");
    await page.getByRole("button", { name: "Retry this correction", exact: true }).click();
    await page.waitForFunction(() => window.attendanceTest.calls.length === 2);
    const calls = await page.evaluate(() => window.attendanceTest.calls);
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[1]?.assignmentId).toBe("same-assignment");
  }));

  it("keeps the exact target when a newer correction arrives during uncertainty", () => withPage(async (page) => {
    await send(page);
    await page.evaluate(() => window.attendanceTest.lose(0));
    await page.getByRole("button", { name: "Retry this correction", exact: true }).waitFor();
    await page.evaluate(() => window.attendanceTest.correct());
    await page.getByRole("button", { name: "Retry this correction", exact: true }).click();
    await page.waitForFunction(() => window.attendanceTest.calls.length === 2);
    const calls = await page.evaluate(() => window.attendanceTest.calls);
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[1]?.correctsCheckInId).toBe("A-original");
  }));
});
