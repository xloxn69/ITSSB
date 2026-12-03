import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Mount the real shell and staff routes; all server answers below are fictional.
const harness = `
import React from 'react';import{createRoot}from'react-dom/client';
import{StaffApp}from'/src/staff/StaffApp.tsx';import{Shell}from'/src/Shell.tsx';
import{staffFixtureSource}from'/src/dev/staffFixtures.ts';import{installStyles}from'/src/styles.ts';installStyles();
const base=staffFixtureSource('staff');const callbacks=new Map();const calls=[];
const mode=new URLSearchParams(location.search).get('mode')??'ready';
const serverNowMs=Date.UTC(2026,11,1,1); // Still November 30 in the school's retained zone.
const env=body=>({schemaVersion:1,status:'ready',serverNowMs,...body});
const snapshots={
 'calendar:listDays':env({serviceTimezone:'America/Los_Angeles',days:[
 {serviceDate:'2026-11-30',timezone:'America/Los_Angeles',status:'late_start',lateStartMinutes:45,notice:'Fictional weather delay',setAtMs:serverNowMs,setByName:'Example Staff'},
 {serviceDate:'2026-12-01',timezone:'America/Los_Angeles',status:'no_service',lateStartMinutes:null,notice:'Future closure, not the snapshot day',setAtMs:serverNowMs,setByName:'Example Staff'}]}),
 'checkIns:tripPage':env({runs:Array.from({length:10},(_,i)=>({runId:'fictional-run/'+i,routeLabel:'Example route '+i,busLabel:'Example bus '+i,state:'active',startedAtMs:null,endedAtMs:null,assignedCount:0,boardedCount:0})),nextCursor:'more-trips'}),
 'enrollment:pageRequests':env({requests:Array.from({length:10},()=>({status:'pending'})),nextCursor:'more-enrollments'}),
 'guardianLinks:pageRequests':env({requests:[],nextCursor:null}),
 'routes:pageDrafts':env({drafts:Array.from({length:25},()=>({status:'submitted'})),nextCursor:'more-drafts'})
};
const source={...base,watch(name,args,value,error){calls.push({name,args});
 if(mode==='route-paging'&&name==='routes:page'){
 const id=args.cursor||args.text?'route-501':'route-001';
 value(env({routes:[{routeId:id,label:id==='route-501'?'Maple Late Route':'Oak First Route',direction:'to_school',
 currentVersion:{routeVersionId:id+'-v1',versionNumber:1,approvedAtMs:serverNowMs,approvedByName:'Example Staff',stopCount:1}}],
 nextCursor:args.cursor||args.text?null:'route-page-2'}));return()=>{};
 }
 if(mode==='route-paging'&&name==='students:assignmentOptions'){
 value(env({routeVersionId:args.routeId+'-v1',stops:[{stopId:'maple-corner',label:'Maple Corner',sequence:0}]}));return()=>{};
 }
 if(mode==='route-paging'&&name==='routes:pageDrafts'){
 const id=args.cursor?'waiting-old':args.status==='approved'?'approved-one':'waiting-new';
 value(env({drafts:[{draftId:id,label:id,direction:'to_school',status:args.status,routeId:null,submittedAtMs:serverNowMs,stopCount:1}],
 nextCursor:id==='waiting-new'?'draft-page-2':null}));return()=>{};
 }
 if(name in snapshots && (location.hash==='#/staff'||location.hash==='#/staff/overview')){
 callbacks.set(name,{value,error});
 if(mode==='failed')error(Error('Fictional connection failure'));
 else if(mode==='denied')value({schemaVersion:1,status:'access_unavailable',reason:'not_permitted'});
 else if(mode==='review-failed'&&name==='routes:pageDrafts'&&!window.reviewFailedOnce){window.reviewFailedOnce=true;error(Error('Fictional route review outage'));}
 else if(mode==='empty')value(env(name==='calendar:listDays'?{days:[],serviceTimezone:null}:name==='checkIns:tripPage'?{runs:[],nextCursor:null}:name==='routes:pageDrafts'?{drafts:[],nextCursor:null}:{requests:[],nextCursor:null}));
 else if(mode!=='loading')value(snapshots[name]);
 return()=>callbacks.delete(name);
 }return base.watch(name,args,value,error);
},mutate:async()=>{throw Error('Unexpected write');},act:async()=>{throw Error('Unexpected write');}};
window.staffNavigationTest={calls,deny(){for(const {value}of callbacks.values())value({schemaVersion:1,status:'access_unavailable',reason:'not_permitted'});}};
createRoot(document.getElementById('root')).render(<Shell right={<span>Fictional data</span>}><StaffApp source={source}/></Shell>);
`;

declare global {
  interface Window {
    staffNavigationTest: { calls: { name: string; args: Record<string, string> }[]; deny(): void };
  }
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Staff sections", exact: true });
const trips = (page: Page) => page.getByRole("region", { name: "Active trips", exact: true });
const reviews = (page: Page) => page.getByRole("region", { name: "Pending reviews", exact: true });
async function capture(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.STAFF_NAV_SCREENSHOTS) {
    mkdirSync(process.env.STAFF_NAV_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: join(process.env.STAFF_NAV_SCREENSHOTS, `${name}.png`), fullPage: true, animations: "disabled", timeout: 15000 });
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("staff task navigation and overview", () => {
  let server: ViteDevServer, browser: Browser, url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-staff-navigation", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "staff-navigation-test", resolveId: id => id === "/staff-navigation-test.tsx" ? id : undefined,
        load: id => id === "/staff-navigation-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/staff-navigation-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/staff-navigation-test.tsx"></script>'));
        }); } }],
    });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) {
    const label = `${width}-${colorScheme}`;
    it(`keeps the task visible and every destination reachable at ${label}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme }); page.setDefaultTimeout(4000);
      try {
        await page.goto(`${url}staff-navigation-test?mode=ready#/staff`);
        await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
        const heading = await page.getByRole("heading", { name: "Overview", exact: true }).boundingBox();
        expect(heading!.y).toBeLessThan(200);
        expect(await nav(page).isVisible()).toBe(width >= 1024);
        expect(await trips(page).innerText()).toContain("10+ active trips");
        expect(await reviews(page).innerText()).toContain("10+ pending");
        expect(await reviews(page).innerText()).toContain("25+ waiting for review");
        expect(await page.getByText("Fictional weather delay", { exact: true }).count()).toBe(1);
        expect(await page.getByText("Future closure, not the snapshot day", { exact: true }).count()).toBe(0);
        expect(await trips(page).getByRole("link", { name: "Example route 0", exact: true }).getAttribute("href")).toBe("#/staff/attendance/fictional-run%2F0");
        const calls = await page.evaluate(() => window.staffNavigationTest.calls);
        expect(calls.find(c => c.name === "checkIns:tripPage")?.args).toEqual({ state: "active" });
        expect(calls.find(c => c.name === "enrollment:pageRequests")?.args).toEqual({ status: "pending" });
        await capture(page, `overview-${label}`);
        if (width < 1024) {
          await page.getByRole("button", { name: /^Sections/ }).focus();
          await page.keyboard.press("Enter");
          await page.locator(".staff-menu-toggle[aria-expanded=true]").waitFor();
          await capture(page, `menu-${label}`);
          await nav(page).getByRole("link", { name: "Overview", exact: true }).focus();
          await page.keyboard.press("Escape");
          await page.waitForFunction(() => document.activeElement?.classList.contains("staff-menu-toggle"));
          await page.keyboard.press("Enter");
        }
        expect(await nav(page).getByRole("link").count()).toBe(14);
        expect(await nav(page).getByRole("link", { name: "Overview", exact: true }).getAttribute("aria-current")).toBe("page");
        for (const group of ["Trips", "People", "Routes", "Administration"]) expect(await nav(page).getByRole("group", { name: group, exact: true }).count()).toBe(1);
        await nav(page).getByRole("link", { name: "Enrollment", exact: true }).focus();
        await page.keyboard.press("Enter");
        await page.getByRole("heading", { name: "Enrollment requests", level: 1, exact: true }).waitFor();
        expect(new URL(page.url()).hash).toBe("#/staff/enrollment");
        if (width < 1024) {
          await nav(page).waitFor({ state: "hidden" });
          await page.waitForFunction(() => document.activeElement?.classList.contains("staff-content"));
          await page.getByRole("button", { name: /^Sections/ }).click();
        }
        expect(await nav(page).getByRole("link", { name: "Enrollment", exact: true }).getAttribute("aria-current")).toBe("page");
        if (width < 1024) await page.getByRole("button", { name: /^Sections/ }).click();
        await capture(page, `enrollment-${label}`);
        await page.getByRole("link", { name: "ITSSB home", exact: true }).click();
        await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
        expect(new URL(page.url()).hash).toBe("#/staff/overview");
      } finally { await page.close(); }
    });
    it(`shows loading, empty, failure and denial without invented counts at ${label}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme }); page.setDefaultTimeout(4000);
      try {
        for (const mode of ["loading", "empty", "failed", "denied"]) {
          await page.goto(`${url}staff-navigation-test?mode=${mode}#/staff/overview`);
          // One shared problem is said once for the whole page, not per section.
          const shared = mode === "failed" ? "Couldn't load the overview" : mode === "denied" ? "Staff access needed" : null;
          await (shared === null
            ? trips(page).getByRole("heading", { name: mode === "loading" ? "Loading…" : "Active trips", exact: true })
            : page.getByRole("heading", { name: shared, exact: true })).waitFor();
          expect(shared === null ? 1 : await page.getByRole("heading", { name: shared, exact: true }).count()).toBe(1);
          expect(await trips(page).count()).toBe(shared === null ? 1 : 0);
          expect(await page.getByRole("button", { name: "Retry the overview", exact: true }).count()).toBe(mode === "failed" ? 1 : 0);
          expect(await page.getByRole("link", { name: "Example route 0", exact: true }).count()).toBe(0);
          const pageText = await page.locator("body").innerText();
          expect(pageText).not.toContain("10+ pending");
          expect(pageText.includes("0 active trips")).toBe(mode === "empty");
          expect(await page.getByText(/This does not confirm normal service/).count()).toBe(mode === "empty" ? 1 : 0);
          await capture(page, `${mode}-${label}`);
        }
      } finally { await page.close(); }
    });
  }
  for (const colorScheme of ["light", "dark"] as const) {
    it(`reaches an off-page route and pending draft, including in route pickers (${colorScheme})`, async () => {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme });
      page.setDefaultTimeout(4000);
      try {
        await page.goto(`${url}staff-navigation-test?mode=route-paging#/staff/routes`);
        await page.getByText("Oak First Route", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Next routes page", exact: true }).press("Enter");
        await page.getByText("Maple Late Route", { exact: true }).waitFor();
        await capture(page, `route-inventory-${colorScheme}`);
        await page.getByRole("button", { name: "Previous routes page", exact: true }).press("Enter");
        await page.getByText("Oak First Route", { exact: true }).waitFor();

        await page.goto(`${url}staff-navigation-test?mode=route-paging#/staff/review`);
        await page.getByRole("link", { name: "waiting-new", exact: true }).waitFor();
        await page.getByRole("button", { name: "Next drafts page", exact: true }).press("Enter");
        await page.getByRole("link", { name: "waiting-old", exact: true }).waitFor();
        await capture(page, `route-review-page-${colorScheme}`);
        await page.getByLabel("Draft status").selectOption("approved");
        await page.getByRole("link", { name: "approved-one", exact: true }).waitFor();
        expect(await page.getByRole("button", { name: "Previous drafts page", exact: true }).isDisabled()).toBe(true);

        await page.goto(`${url}staff-navigation-test?mode=route-paging#/staff/invitations`);
        const invite = page.getByRole("region", { name: "Route invitation", exact: true });
        const lookup = invite.getByRole("searchbox", { name: "Search routes by name" });
        await lookup.fill("Maple");
        await lookup.press("Enter");
        const route = invite.getByRole("combobox", { name: "Route", exact: true });
        await route.selectOption("route-501");
        expect(await invite.getByRole("button", { name: "Create invitation", exact: true }).isEnabled()).toBe(true);
        await capture(page, `route-picker-${colorScheme}`);
        await invite.getByRole("button", { name: "Clear search", exact: true }).press("Enter");
        expect(await route.inputValue()).toBe("route-501");

        await page.goto(`${url}staff-navigation-test?mode=route-paging#/staff/enrollment`);
        const enrollmentRoute = page.getByRole("combobox", { name: "Route", exact: true });
        await page.getByRole("button", { name: "Next routes page", exact: true }).press("Enter");
        await enrollmentRoute.selectOption("route-501");
        await page.getByRole("button", { name: "Apply filters", exact: true }).press("Enter");
        await page.getByText(/Selected route only/).waitFor();
        const calls = await page.evaluate(() => window.staffNavigationTest.calls);
        expect(calls).toContainEqual(expect.objectContaining({
          name: "enrollment:pageRequests", args: expect.objectContaining({ routeId: "route-501" }),
        }));
        await capture(page, `route-history-filter-${colorScheme}`);

        await page.goto(`${url}staff-navigation-test?mode=route-paging#/staff/students`);
        await page.getByRole("button", { name: "Add a student without an account", exact: true }).press("Enter");
        const studentRoute = page.getByRole("combobox", { name: "Approved route and direction", exact: true });
        await studentRoute.locator('option[value="route-001"]').waitFor({ state: "attached" });
        await page.locator('[aria-label="Routes pages"]').getByRole("button", { name: "Next routes page", exact: true }).press("Enter");
        await studentRoute.selectOption("route-501");
        await page.getByRole("combobox", { name: "Approved stop", exact: true }).selectOption("maple-corner");
        await capture(page, `student-route-picker-${colorScheme}`);
      } finally { await page.close(); }
    }, 45000);
  }
  it("keeps the other sections usable when only route review fails, and retries it there", async () => {
    const page = await browser.newPage(); page.setDefaultTimeout(4000);
    try {
      await page.goto(`${url}staff-navigation-test?mode=review-failed#/staff/overview`);
      await trips(page).getByRole("link", { name: "Example route 0", exact: true }).waitFor();
      await reviews(page).getByText(/^Couldn't load route review/).waitFor();
      expect(await reviews(page).innerText()).toContain("10+ pending");
      expect(await page.getByRole("heading", { name: "Something went wrong", exact: true }).count()).toBe(0);
      await capture(page, "review-failed-1280-light");
      await reviews(page).getByRole("button", { name: "Retry route review", exact: true }).click();
      await reviews(page).getByText("25+").waitFor();
      expect(await page.evaluate(() => window.staffNavigationTest.calls.filter((c) => c.name === "routes:pageDrafts").length)).toBe(2);
    } finally { await page.close(); }
  });
  it("ages a silent snapshot without inventing a current status", async () => {
    const page = await browser.newPage(); page.setDefaultTimeout(4000);
    try {
      await page.clock.install();
      await page.goto(`${url}staff-navigation-test?mode=ready#/staff/overview`);
      await trips(page).getByRole("link", { name: "Example route 0", exact: true }).waitFor();
      await page.clock.fastForward(61_000);
      await trips(page).getByText(/Reload to confirm the current state/).waitFor();
      expect(await trips(page).innerText()).toContain("Received 1m ago");
      expect(await trips(page).getByRole("link", { name: /^Example route/ }).count()).toBe(3);
      expect(await trips(page).innerText()).toContain("10+ active trips");
      await capture(page, "stale-1280-light");
    } finally { await page.close(); }
  });
  it("replaces protected snapshot rows with access denial and keeps scoped audit deep links", async () => {
    const page = await browser.newPage(); page.setDefaultTimeout(4000);
    try {
      await page.goto(`${url}staff-navigation-test?mode=ready#/staff/overview`);
      await trips(page).getByRole("link", { name: "Example route 0", exact: true }).waitFor();
      await page.evaluate(() => window.staffNavigationTest.deny());
      await page.getByRole("heading", { name: "Staff access needed", exact: true }).waitFor();
      expect(await page.getByRole("heading", { name: "Staff access needed", exact: true }).count()).toBe(1);
      expect(await page.getByRole("link", { name: "Example route 0", exact: true }).count()).toBe(0);
      await page.evaluate(() => { location.hash = "#/staff/audit/student/example-student"; });
      await page.getByRole("heading", { name: "Audit log", exact: true }).waitFor();
      expect(await nav(page).getByRole("link", { name: "Audit", exact: true }).getAttribute("aria-current")).toBe("page");
      expect(await page.evaluate(() => window.staffNavigationTest.calls.find(c => c.name === "audit:page")?.args)).toEqual(expect.objectContaining({ resourceType: "student", resourceId: "example-student" }));
    } finally { await page.close(); }
  });
});
