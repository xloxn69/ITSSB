import { studentRecordReference } from "@itssb/contracts";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Fictional school subscriptions exercise the actual approval form; no backend calls.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { EnrollmentPage, GuardianLinksPage } from '/src/staff/EnrollmentPages.tsx';
import { installStyles } from '/src/styles.ts';
installStyles();
const params = new URLSearchParams(location.search);
const legacy = params.has('legacy');
const links = params.has('links');
const link = (linkRequestId, guardianName, studentDisplayName, applicantAccount, submittedAtMs) => ({ linkRequestId, guardianName, studentId:'child-'+linkRequestId, studentDisplayName,
  ...(applicantAccount ? { applicantAccount } : {}), status:'pending', submittedAtMs, decidedAtMs:null, reviewerName:null, decisionReason:null });
const linkRequests = [
  link('linkA','Jordan Guardian','Sam Fictional',{displayName:'Jordan Guardian',verifiedEmail:'jordan.a@example.invalid'},3000),
  link('linkB','Jordan Guardian','Sam Fictional',{displayName:'Jordan Guardian',verifiedEmail:'jordan.b@example.invalid'},2000),
  link('linkLegacy','Casey Guardian','Riley Fictional',null,1000),
];
const request = { enrollmentRequestId:'requestA',routeId:'routeA',routeLabel:'Fictional morning route',direction:'to_school',studentName:'Alex Fictional',address:'12 Fictional Lane',note:null,requestedStopId:'stopA',requestedStopLabel:'Oak stop',eligibleStops:[{stopId:'stopA',label:'Oak stop',sequence:0},{stopId:'stopB',label:'Pine stop',sequence:1}],status:'pending',submittedAtMs:1000,decidedAtMs:null,reviewerName:null,decisionReason:null,assignmentId:null,
  ...(legacy ? {} : {relationship:'guardian',applicantName:'Jordan Guardian',applicantAccount:{displayName:'Jordan Account',verifiedEmail:'jordan@example.invalid'}})};
// With twins=1, two school records share a name and every detail but their record ID.
const twin=(studentId,assignmentId)=>({studentId,displayName:'Sam Fictional',hasOwnAccount:false,assignments:[{assignmentId,routeLabel:'Fictional morning route',direction:'to_school',stopLabel:'Oak stop',status:'approved'}],guardians:[]});
// With left=1, a child who left one route and whose one guardian link was removed.
const left={studentId:'left-route',displayName:'Casey Fictional',hasOwnAccount:false,assignments:[
  {assignmentId:'c1',routeLabel:'Fictional morning route',direction:'to_school',stopLabel:'Oak stop',status:'approved'},
  {assignmentId:'c2',routeLabel:'Fictional evening route',direction:'from_school',stopLabel:'Willow Lane',status:'revoked'}],
  guardians:[{guardianLinkId:'g1',guardianName:'Pat Fictional',status:'revoked'}]};
// With live=1, a child on two routes; the test removes them one at a time while the record is chosen.
const live={studentId:'live-record',displayName:'Drew Fictional',hasOwnAccount:false,assignments:[
  {assignmentId:'d1',routeLabel:'Fictional morning route',direction:'to_school',stopLabel:'Oak stop',status:'approved'},
  {assignmentId:'d2',routeLabel:'Fictional evening route',direction:'from_school',stopLabel:'Pine stop',status:'approved'}],
  guardians:[{guardianLinkId:'g2',guardianName:'Lee Fictional',status:'approved'}]};
const students=params.has('live')?[live]:params.has('left')?[left]:params.has('twins')?[twin('twin-first','t1'),twin('twin-second','t2')]:[{studentId:'beyond-cap',displayName:'Alex Fictional',hasOwnAccount:false,assignments:[{assignmentId:'a',routeLabel:'Fictional morning route',direction:'to_school',stopLabel:'Oak stop',status:'approved'}],guardians:[]},
  {studentId:'other-child',displayName:'Alex Other',hasOwnAccount:true,assignments:[],guardians:[]}];
const calls=[];
const confirms=[];
const studentReads=new Set();
window.confirm=(message)=>{confirms.push(message);return true;};
const source={
  watch(name,args,emit){
    if(name==='routes:page') emit({schemaVersion:1,status:'ready',serverNowMs:1000,routes:[],nextCursor:null});
    else if(name==='enrollment:pageRequests') emit({schemaVersion:1,status:'ready',serverNowMs:1000,requests:[request],nextCursor:null});
    else if(name==='guardianLinks:pageRequests') emit({schemaVersion:1,status:'ready',serverNowMs:1000,requests:linkRequests,nextCursor:null});
    else if(name==='students:search'||name==='students:get'){
      // Live, as on the server: a changed record reaches every search and record read.
      const send=()=>{const one=students.find(s=>s.studentId===args.studentId);
        emit(name==='students:search'?{schemaVersion:1,status:'ready',serverNowMs:1000,students:args.text.length>=2?structuredClone(students):[],hasMore:false}
          :one?{schemaVersion:1,status:'ready',serverNowMs:1000,student:structuredClone(one)}:{schemaVersion:1,status:'not_found',serverNowMs:1000});};
      studentReads.add(send);send();return()=>studentReads.delete(send);
    }
    else throw Error('Unexpected query '+name);
    return()=>{};
  },
  async mutate(name,args){calls.push({name,args});return {schemaVersion:1,status:'approved',serverNowMs:2000,assignmentId:'a',guardianLinkId:'g'};},
  async act(){throw Error('Unexpected action');}
};
window.enrollmentIdentityTest={calls,confirms,
  removeRoute(studentId,assignmentId){students.find(s=>s.studentId===studentId).assignments.find(a=>a.assignmentId===assignmentId).status='revoked';for(const send of studentReads)send();}};
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
await act(async()=>createRoot(document.getElementById('root')).render(<main className="shell">{links ? <GuardianLinksPage source={source}/> : <EnrollmentPage source={source}/>}</main>));
globalThis.IS_REACT_ACT_ENVIRONMENT=false;
`;

declare global { interface Window { enrollmentIdentityTest: { calls: { name: string; args: Record<string, unknown> }[]; confirms: string[]; removeRoute(studentId: string, assignmentId: string): void } } }

/** Every changed state at phone and desktop width, light and dark, with no sideways scroll. */
async function capture(page: Page, name: string) {
  const out = process.env.ENROLLMENT_IDENTITY_SCREENSHOTS;
  for (const [width, size] of [[390, "phone"], [1280, "desktop"]] as const) for (const colorScheme of ["light", "dark"] as const) {
    await page.setViewportSize({ width, height: 844 }); await page.emulateMedia({ colorScheme });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (out) {
      mkdirSync(out, { recursive: true });
      await page.screenshot({ path: join(out, `enrollment-${name}-${size}-${colorScheme}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

// One guardian request's review detail shows at a time; the list selects which.
const select = (page: Page, text: string) => page.getByRole("list", { name: "Guardian link requests on this page" }).getByRole("button", { name: new RegExp(text) }).click();
const card = (page: Page) => page.locator(".staff-inventory-panel:not([hidden]) article");
const linkVerified = (page: Page) => card(page).getByLabel("I verified this sign-in, the child's school record, and this relationship against school records.", { exact: true });
const approveLink = (page: Page) => card(page).getByRole("button", { name: "Approve link", exact: true });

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

  it("tells same-name school records apart by reference and approves exactly the one chosen", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}identity-test?guardian=1&twins=1`);
      await page.getByRole("heading", { name: "Alex Fictional", exact: true }).waitFor();
      await page.getByLabel("School child record", { exact: true }).selectOption("existing");
      await page.getByLabel("Search school children by name", { exact: true }).fill("Sam");
      const [first, second] = [studentRecordReference("twin-first"), studentRecordReference("twin-second")];
      const matches = page.getByRole("button", { name: /^Sam Fictional ·/ });
      await matches.first().waitFor();
      // Everything else on screen is the same: the record reference tells them apart, and each says so.
      const alike = "Sam Fictional · No student sign-in · Fictional morning route, Oak stop · no linked guardians";
      expect(await matches.allInnerTexts()).toEqual([
        `${alike} · Record ${first} · 1 other record looks alike: same routes, stops and guardians.`,
        `${alike} · Record ${second} · 1 other record looks alike: same routes, stops and guardians.`,
      ]);
      await page.getByText("2 records are named Sam Fictional. Check the record reference before choosing; the full record ID shows once you choose.", { exact: true }).waitFor();
      await capture(page, "same-name-matches");
      await matches.nth(1).click();
      await page.getByText("Selected school child: Sam Fictional", { exact: true }).waitFor();
      await page.getByText(`Record ${second} (full ID twin-second)`, { exact: true }).waitFor();
      // Nothing of the other record shows once one is chosen.
      expect(await page.getByText(new RegExp(`${first}|twin-first`)).count()).toBe(0);
      // What staff verify names the exact record chosen.
      const describedBy = await verified(page).getAttribute("aria-describedby");
      expect(await page.locator(`[id="${describedBy}"]`).innerText()).toBe(`Record ${second} (full ID twin-second)`);
      await capture(page, "same-name-chosen");
      // Advice never blocks: the approval goes ahead, for that record only.
      await verified(page).check();
      await approve(page).click();
      await page.waitForFunction(() => window.enrollmentIdentityTest.calls.length === 1);
      expect(await page.evaluate(() => window.enrollmentIdentityTest.calls[0]))
        .toEqual({ name: "enrollment:approve", args: { enrollmentRequestId: "requestA", stopId: "stopA", relationship: "guardian", existingStudentId: "twin-second" } });
      // The last step before staff commit names the exact record, never only the child's name.
      expect(await page.evaluate(() => window.enrollmentIdentityTest.confirms)).toEqual([
        `Approve guardian access for Sam Fictional on Fictional morning route at Oak stop? This uses the school record you selected: Record ${second} (full ID twin-second).`,
      ]);
    } finally { await page.close(); }
  });

  it("marks a route the child has left as removed, and counts only current routes and guardians", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}identity-test?guardian=1&left=1`);
      await page.getByRole("heading", { name: "Alex Fictional", exact: true }).waitFor();
      await page.getByLabel("School child record", { exact: true }).selectOption("existing");
      await page.getByLabel("Search school children by name", { exact: true }).fill("Casey");
      const match = page.getByRole("button", { name: /^Casey Fictional ·/ });
      await match.waitFor();
      expect(await match.innerText()).toContain("Fictional evening route, Willow Lane (Removed)");
      expect(await match.innerText()).toBe(
        `Casey Fictional · No student sign-in · Fictional morning route, Oak stop; Fictional evening route, Willow Lane (Removed) · no linked guardians · Record ${studentRecordReference("left-route")}`,
      );
      await capture(page, "removed-route");
      await match.click();
      await page.getByText("No student sign-in · 1 current route assignment (1 removed) · 0 current guardian relationships (1 removed)", { exact: true }).waitFor();
    } finally { await page.close(); }
  });

  it("keeps the chosen record current, and asks staff to verify again when its routes change", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3000);
    try {
      await page.goto(`${url}identity-test?guardian=1&live=1`);
      await page.getByRole("heading", { name: "Alex Fictional", exact: true }).waitFor();
      await page.getByLabel("School child record", { exact: true }).selectOption("existing");
      await page.getByLabel("Search school children by name", { exact: true }).fill("Drew");
      await page.getByRole("button", { name: /^Drew Fictional ·/ }).click();
      const shows = (text: string) => page.getByText(text, { exact: true }).waitFor();
      await shows("No student sign-in · 2 current route assignments · 1 current guardian relationship");
      // A route is removed after the choice: the chosen record shows it.
      await page.evaluate(() => window.enrollmentIdentityTest.removeRoute("live-record", "d1"));
      await shows("No student sign-in · 1 current route assignment (1 removed) · 1 current guardian relationship");
      await verified(page).check();
      expect(await approve(page).isDisabled()).toBe(false);
      // Another is removed after verification: the details change, so verification must be given again.
      await page.evaluate(() => window.enrollmentIdentityTest.removeRoute("live-record", "d2"));
      await shows("No student sign-in · 0 current route assignments (2 removed) · 1 current guardian relationship");
      expect(await verified(page).isChecked()).toBe(false);
      expect(await approve(page).isDisabled()).toBe(true);
      await capture(page, "chosen-record-changed");
      expect(await page.evaluate(() => window.enrollmentIdentityTest.calls)).toEqual([]);
    } finally { await page.close(); }
  });

  async function openLinks(): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3000);
    await page.goto(`${url}identity-test?links=1`);
    await page.getByRole("heading", { name: "Guardian link requests", exact: true }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    return page;
  }
  it("guardian links show the verified sign-in beside the typed name and approve only the reviewed account", async () => {
    const page = await openLinks();
    try {
      // Two accounts typed the same name; their verified sign-ins tell them apart.
      expect(await card(page).getByText("Guardian's stated name: Jordan Guardian", { exact: true }).count()).toBe(1);
      expect(await card(page).getByText("Verified email: jordan.a@example.invalid", { exact: true }).count()).toBe(1);
      await linkVerified(page).check();
      // Rows show only what is needed to choose; the sign-in is checked in the selected detail.
      await page.getByRole("list", { name: "Guardian link requests on this page" }).getByRole("button").nth(1).click();
      expect(await card(page).getByText("Guardian's stated name: Jordan Guardian", { exact: true }).count()).toBe(1);
      expect(await card(page).getByText("Verified email: jordan.b@example.invalid", { exact: true }).count()).toBe(1);
      expect(await card(page).getByRole("link", { name: "Review this child's school record" }).getAttribute("href")).toBe("#/staff/students/child-linkB");

      // The first account's verification does not carry to the second.
      expect(await linkVerified(page).isChecked()).toBe(false);
      expect(await approveLink(page).isDisabled()).toBe(true);
      await linkVerified(page).check();
      await approveLink(page).click();
      await page.waitForFunction(() => window.enrollmentIdentityTest.calls.length === 1);
      expect(await page.evaluate(() => window.enrollmentIdentityTest.calls)).toEqual([{ name: "guardianLinks:approve", args: { linkRequestId: "linkB", identityVerified: true } }]);
      expect(await page.evaluate(() => window.enrollmentIdentityTest.confirms)).toEqual([
        "Give Jordan Guardian (jordan.b@example.invalid) guardian access to Sam Fictional? This sign-in will see this student's bus.",
      ]);
    } finally { await page.close(); }
  });

  it("an older guardian request without a verified sign-in cannot be approved, only rejected", async () => {
    const page = await openLinks();
    try {
      await select(page, "^Riley Fictional ");
      const legacy = card(page);
      expect(await legacy.getByText("Guardian's stated name: Casey Guardian", { exact: true }).count()).toBe(1);
      expect(await legacy.getByText("Sign-in name: Unavailable", { exact: true }).count()).toBe(1);
      expect(await legacy.getByText("Verified email: Unavailable — verify the sign-in through school records", { exact: true }).count()).toBe(1);
      await legacy.getByText(/^No verified sign-in email was recorded for this request/).waitFor();
      expect(await linkVerified(page).count()).toBe(0);
      expect(await approveLink(page).isDisabled()).toBe(true);
      await legacy.getByLabel("Reason for rejecting").fill("Please redeem a new guardian code");
      await legacy.getByRole("button", { name: "Reject with this reason", exact: true }).click();
      await page.waitForFunction(() => window.enrollmentIdentityTest.calls.length === 1);
      expect(await page.evaluate(() => window.enrollmentIdentityTest.calls[0])).toEqual({ name: "guardianLinks:reject",
        args: { linkRequestId: "linkLegacy", reason: "Please redeem a new guardian code" } });
    } finally { await page.close(); }
  });
});
