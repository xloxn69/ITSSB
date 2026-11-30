import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Fictional school subscriptions exercise the actual approval form; no backend calls.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { EnrollmentPage } from '/src/staff/EnrollmentPages.tsx';
import { installStyles } from '/src/styles.ts';
installStyles();
const legacy = new URLSearchParams(location.search).has('legacy');
const request = { enrollmentRequestId:'requestA',routeId:'routeA',routeLabel:'Fictional morning route',direction:'to_school',studentName:'Alex Fictional',address:'12 Fictional Lane',note:null,requestedStopId:'stopA',requestedStopLabel:'Oak stop',eligibleStops:[{stopId:'stopA',label:'Oak stop',sequence:0},{stopId:'stopB',label:'Pine stop',sequence:1}],status:'pending',submittedAtMs:1000,decidedAtMs:null,reviewerName:null,decisionReason:null,assignmentId:null,
  ...(legacy ? {} : {relationship:'guardian',applicantName:'Jordan Guardian',applicantAccount:{displayName:'Jordan Account',verifiedEmail:'jordan@example.invalid'}})};
const students=[{studentId:'beyond-cap',displayName:'Alex Fictional',hasOwnAccount:false,assignments:[{assignmentId:'a',routeLabel:'Fictional morning route',direction:'to_school',stopLabel:'Oak stop',status:'approved'}],guardians:[]},
  {studentId:'other-child',displayName:'Alex Other',hasOwnAccount:true,assignments:[],guardians:[]}];
const calls=[];
const source={
  watch(name,args,emit){
    if(name==='routes:list') emit({schemaVersion:1,status:'ready',serverNowMs:1000,routes:[]});
    else if(name==='enrollment:pageRequests') emit({schemaVersion:1,status:'ready',serverNowMs:1000,requests:[request],nextCursor:null});
    else if(name==='students:search') emit({schemaVersion:1,status:'ready',serverNowMs:1000,students:args.text.length>=2?students:[],hasMore:false});
    else throw Error('Unexpected query '+name);
    return()=>{};
  },
  async mutate(name,args){calls.push({name,args});return {schemaVersion:1,status:'approved',serverNowMs:2000,assignmentId:'a',guardianLinkId:'g'};},
  async act(){throw Error('Unexpected action');}
};
window.enrollmentIdentityTest={calls};
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
await act(async()=>createRoot(document.getElementById('root')).render(<main className="shell"><EnrollmentPage source={source}/></main>));
globalThis.IS_REACT_ACT_ENVIRONMENT=false;
`;

declare global { interface Window { enrollmentIdentityTest: { calls: { name: string; args: Record<string, string> }[] } } }

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("verified enrollment approval", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "enrollment-identity-test", resolveId: id => id === "/identity-test.tsx" ? id : undefined,
        load: id => id === "/identity-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/identity-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/identity-test.tsx"></script>'));
        }); } }] });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });
  async function open(legacy = false): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3000);
    page.on("dialog", dialog => void dialog.accept());
    await page.goto(`${url}identity-test?${legacy ? "legacy=1" : "guardian=1"}`);
    await page.getByRole("heading", { name: "Alex Fictional", exact: true }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    return page;
  }
  const verified = (page: Page) => page.getByLabel("I verified this sign-in, the child's school record, and this relationship against school records.", { exact: true });
  const approve = (page: Page) => page.getByRole("button", { name: "Approve", exact: true });

  it("requires deliberate record choice and identity verification for guardian approval", async () => {
    const page = await open();
    try {
      expect(await approve(page).isDisabled()).toBe(true);
      await verified(page).check();
      expect(await approve(page).isDisabled()).toBe(true);
      await page.getByLabel("School child record", { exact: true }).selectOption("new");
      expect(await verified(page).isChecked()).toBe(false);
      await verified(page).check();
      await approve(page).click();
      await page.waitForFunction(() => window.enrollmentIdentityTest.calls.length === 1);
      expect(await page.evaluate(() => window.enrollmentIdentityTest.calls[0])).toEqual({name:"enrollment:approve",args:{enrollmentRequestId:"requestA",stopId:"stopA",relationship:"guardian"}});
    } finally { await page.close(); }
  });

  it("older requests need a verified relationship and can select an existing no-account child", async () => {
    const page = await open(true);
    try {
      await page.getByLabel("School child record", { exact: true }).selectOption("existing");
      await page.getByLabel("Search school children by name", { exact: true }).fill("Alex");
      await page.getByRole("button", { name: /Alex Fictional · No student sign-in/ }).click();
      await verified(page).check();
      expect(await approve(page).isDisabled()).toBe(true);
      await page.getByLabel("Verified relationship", { exact: true }).selectOption("student");
      expect(await verified(page).isChecked()).toBe(false);
      await verified(page).check();
      await approve(page).click();
      await page.waitForFunction(() => window.enrollmentIdentityTest.calls.length === 1);
      expect(await page.evaluate(() => window.enrollmentIdentityTest.calls[0]?.args)).toEqual({enrollmentRequestId:"requestA",stopId:"stopA",relationship:"student",existingStudentId:"beyond-cap"});
    } finally { await page.close(); }
  });

  it("never automatically selects a name match and invalidates verification after record or stop changes", async () => {
    const page = await open();
    try {
      await page.getByLabel("School child record", { exact: true }).selectOption("existing");
      await page.getByLabel("Search school children by name", { exact: true }).fill("Alex");
      await verified(page).check();
      expect(await approve(page).isDisabled()).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.getByRole("button", { name: /Alex Fictional · No student sign-in/ }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await verified(page).isChecked()).toBe(false);
      await verified(page).check();
      await page.getByLabel("Approve at stop", { exact: true }).selectOption("stopB");
      expect(await verified(page).isChecked()).toBe(false);
      await verified(page).check();
      await page.getByRole("button", { name: "Choose a different child", exact: true }).click();
      expect(await approve(page).isDisabled()).toBe(true);
      expect(await verified(page).isChecked()).toBe(false);
      expect(await page.evaluate(() => window.enrollmentIdentityTest.calls)).toEqual([]);
    } finally { await page.close(); }
  });
});
