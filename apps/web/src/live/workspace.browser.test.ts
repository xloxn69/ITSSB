import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// The signed-in production router and SDK adapters, with fictional responses.
const harness = `
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {getFunctionName} from 'convex/server';
import {SignedIn} from '/src/live/LiveApp.tsx';
import {Shell} from '/src/Shell.tsx';
import {fixtureSource} from '/src/dev/fixtureSource.ts';
import {staffFixtureSource} from '/src/dev/staffFixtures.ts';
import {familyFlowSource} from '/src/dev/familyFlowFixtures.ts';
import {installStyles} from '/src/styles.ts';
installStyles();
let mode=new URLSearchParams(location.search).get('role') ?? 'staff';
const staff=staffFixtureSource('staff'), family=familyFlowSource('guardian'), tracking=fixtureSource('two-students');
const notify=new Set(); const stats={active:0,trackingStarts:0,staffChanges:0,studentCalls:[]};
let lostStudentAnswer=true;
const client={
 watchQuery(ref,args){
  const name=getFunctionName(ref);let value,error,stop;
  const callbacks=new Set();
  const emit=()=>{for(const callback of callbacks) callback();};
  const receive=raw=>{value=raw;error=undefined;emit();};
  const fail=err=>{error=err;emit();};
  const access=()=>{if(mode==='failed')throw new Error('fictional connection failure');
   if(mode==='loading')return undefined;
   return mode==='parent'?{schemaVersion:1,status:'access_unavailable',reason:'not_permitted'}:value;};
  const isStaff=!name.startsWith('tracking:')&&!name.startsWith('notifications:')&&
   !['enrollment:previewInvitation','enrollment:myRequests','guardianLinks:myRequests','checkIns:forAssignment'].includes(name);
  return {
   localQueryResult(){if(error)throw error;return isStaff?access():value;},
   onUpdate(callback){
    stats.active++;callbacks.add(callback);if(isStaff)notify.add(emit);
    if(name==='tracking:myAssignments'){stats.trackingStarts++;stop=tracking.assignments(receive,fail);}
    else if(name==='tracking:myRun')stop=tracking.run(args.assignmentId,receive,fail);
    else if(name==='tracking:myRoute')stop=tracking.route(args.assignmentId,receive,fail);
    else if(name==='notifications:myAlerts')stop=tracking.alerts(receive,fail);
    else if(name==='notifications:myPreference')stop=tracking.preference(args.assignmentId,receive,fail);
    else if(isStaff)stop=staff.watch(name,args,receive,fail);
    else stop=family.watch(name,args,receive,fail);
    return ()=>{stats.active--;callbacks.delete(callback);notify.delete(emit);stop?.();};
   }
  };
 },
 async mutation(ref,args){const name=getFunctionName(ref);
  if(name==='tracking:serverTime')return {schemaVersion:1,serverNowMs:Date.now()};
  if(name==='notifications:setPreferences')return tracking.setPreference(args);
  if(name==='students:createAndAssign'||name==='students:assign'){
   stats.studentCalls.push(structuredClone(args));const answer=await staff.mutate(name,args);
   if(lostStudentAnswer){lostStudentAnswer=false;throw new Error('fictional lost creation answer');}
   return answer;
  }
  if(name.startsWith('staffAccess:')){stats.staffChanges++;return staff.mutate(name,args);}
  return family.mutate(name,args);
 },
 action(ref,args){return staff.act(getFunctionName(ref),args);}
};
window.staffEntryTest={stats,mode(next,broadcast=true){mode=next;if(broadcast)for(const emit of notify)emit();}};
function App(){const[signedIn,setSignedIn]=useState(new URLSearchParams(location.search).get('signedOut')!=='1');
 return <Shell right={<><span>Fictional data</span><button onClick={()=>setSignedIn(!signedIn)}>{signedIn?'Sign out':'Sign in'}</button></>}>
 {signedIn?<SignedIn client={client} onSignIn={()=>setSignedIn(false)}/>:<h1>Sign in to continue</h1>}
 </Shell>;}
createRoot(document.getElementById('root')).render(<App/>);
`;

type Mode = "staff" | "parent" | "loading" | "failed";
const staffNav = (page: Page) => page.getByRole("navigation", { name: "Staff sections", exact: true });
const switcher = (page: Page) => page.getByRole("navigation", { name: "Workspaces", exact: true });
function pageOptions() {
  return { viewport: { width: Number(process.env.WORKSPACE_WIDTH ?? 1280), height: 844 },
    colorScheme: process.env.WORKSPACE_THEME === "dark" ? "dark" as const : "light" as const };
}
async function capture(page: Page, name: string) {
  if (!process.env.WORKSPACE_SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `${process.env.WORKSPACE_SHOTS}/${name}-${process.env.WORKSPACE_WIDTH}-${process.env.WORKSPACE_THEME}.png`, fullPage: true });
}
declare global {
  interface Window {
    staffEntryTest: { stats: { active: number; trackingStarts: number; staffChanges: number; studentCalls: Record<string, string>[] }; mode(next: Mode, broadcast?: boolean): void };
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("signed-in workspace entry", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: new URL("../../node_modules/.vite-workspace-tests", import.meta.url).pathname,
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "workspace-entry-test", resolveId: id => id === "/workspace-test.tsx" ? id : undefined,
        load: id => id === "/workspace-test.tsx" ? harness : undefined,
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/workspace-test?") && !req.url?.startsWith("/link?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(await vite.transformIndexHtml(req.url,
              '<div id="root"></div><script type="module" src="/workspace-test.tsx"></script>'));
          });
        } }],
    });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function open(role: Mode, hash = "", signedOut = false) {
    const page = await browser.newPage(pageOptions()); page.setDefaultTimeout(4000);
    await page.goto(`${url}workspace-test?role=${role}${signedOut ? "&signedOut=1" : ""}${hash}`);
    return page;
  }

  it("opens existing staff at their workspace from the default URL", async () => {
    const page = await open("staff");
    try {
      await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
      expect(new URL(page.url()).hash).toBe("#/staff/overview");
      expect(await page.evaluate(() => window.staffEntryTest.stats.trackingStarts)).toBe(0);
      await capture(page, "staff-default");
    } catch (error) {
      throw new Error(`Workspace entry failed at ${page.url()}: ${await page.locator("body").innerText()}; ${String(error)}`);
    } finally { await page.close(); }
  });

  it("preserves the explicit staff destination through sign-in", async () => {
    const page = await open("staff", "#/staff/devices", true);
    try {
      await page.getByRole("heading", { name: "Sign in to continue" }).waitFor();
      expect(await page.evaluate(() => window.staffEntryTest.stats.active)).toBe(0);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("heading", { name: "Buses & devices", exact: true }).waitFor();
      expect(new URL(page.url()).hash).toBe("#/staff/devices");
      await capture(page, "staff-deep-link");
    } finally { await page.close(); }
  });

  it("keeps parents on family tracking and refuses staff forms after a changed hash", async () => {
    const page = await open("parent");
    try {
      await page.getByRole("button", { name: "Jordan Example", exact: true }).waitFor();
      expect(await switcher(page).count()).toBe(0);
      await capture(page, "parent-default");
      await page.evaluate(() => { location.hash = "#/staff/team"; });
      await page.getByRole("heading", { name: "Staff access needed", exact: true }).waitFor();
      expect(await page.getByLabel("Their name", { exact: true }).count()).toBe(0);
      expect(await staffNav(page).count()).toBe(0);
      await capture(page, "parent-staff-denied");
      await page.getByRole("link", { name: "Family trips", exact: true }).click();
      await page.getByRole("button", { name: "Jordan Example", exact: true }).waitFor();
    } finally { await page.close(); }
  });

  it("keeps a dual-role user's selected child and link draft across workspace changes", async () => {
    const page = await open("staff");
    try {
      await switcher(page).getByRole("link", { name: "Family trips", exact: true }).click();
      await page.getByRole("button", { name: "Jordan Example", exact: true }).click();
      await page.getByRole("link", { name: "Link a student", exact: true }).click();
      await page.getByLabel("Your name", { exact: true }).fill("Pat Fictional");
      await switcher(page).getByRole("link", { name: "Staff workspace", exact: true }).click();
      await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
      await switcher(page).getByRole("link", { name: "Family trips", exact: true }).click();
      expect(await page.getByRole("button", { name: "Jordan Example", exact: true }).getAttribute("aria-pressed")).toBe("true");
      await page.getByRole("link", { name: "Link a student", exact: true }).click();
      expect(await page.getByLabel("Your name", { exact: true }).inputValue()).toBe("Pat Fictional");
      await capture(page, "dual-role-retained-link");
      await page.getByRole("link", { name: "Track", exact: true }).click();
      expect(await page.getByRole("button", { name: "Jordan Example", exact: true }).getAttribute("aria-pressed")).toBe("true");
    } finally { await page.close(); }
  });

  it("keeps an explicit family task even when staff access arrives later", async () => {
    const page = await open("loading", "#/link");
    try {
      await page.getByLabel("Your name", { exact: true }).fill("Pat Fictional");
      await page.evaluate(() => window.staffEntryTest.mode("staff"));
      await switcher(page).waitFor();
      expect(await page.getByLabel("Your name", { exact: true }).inputValue()).toBe("Pat Fictional");
      expect(new URL(page.url()).hash).toBe("#/link");
      expect(await page.evaluate(() => window.staffEntryTest.stats.trackingStarts)).toBe(0);
      await capture(page, "staff-explicit-family-task");
    } finally { await page.close(); }
  });

  it("does not show staff forms while access is loading or failed, and recovers on retry", async () => {
    const page = await open("loading", "#/staff/team");
    try {
      await page.getByRole("heading", { name: "Checking your workspaces…", exact: true }).waitFor();
      expect(await page.locator("input").count()).toBe(0);
      await capture(page, "staff-access-checking");
      await page.evaluate(() => window.staffEntryTest.mode("failed"));
      await page.getByRole("heading", { name: "Couldn't check your workspaces", exact: true }).waitFor();
      expect(await page.locator("input").count()).toBe(0);
      await capture(page, "staff-access-failed");
      await page.evaluate(() => window.staffEntryTest.mode("staff", false));
      await page.getByRole("button", { name: "Try again", exact: true }).click();
      await page.getByLabel("Their name", { exact: true }).waitFor();
      await capture(page, "staff-access-recovered");
    } finally { await page.close(); }
  });

  it("lets an explicit family choice win over a pending default-workspace check", async () => {
    const page = await open("loading");
    try {
      await page.getByRole("heading", { name: "Checking your workspaces…", exact: true }).waitFor();
      await page.evaluate(() => { location.hash = "#/link"; });
      await page.getByLabel("Your name", { exact: true }).fill("Pat Fictional");
      await page.evaluate(() => window.staffEntryTest.mode("staff"));
      await switcher(page).waitFor();
      expect(new URL(page.url()).hash).toBe("#/link");
      expect(await page.getByLabel("Your name", { exact: true }).inputValue()).toBe("Pat Fictional");
    } finally { await page.close(); }
  });

  it("removes staff editors when access is revoked without affecting permitted family trips", async () => {
    const page = await open("staff", "#/staff/team");
    try {
      await page.getByLabel("Their name", { exact: true }).fill("Unsent Fictional");
      await page.evaluate(() => window.staffEntryTest.mode("parent"));
      await page.getByRole("heading", { name: "Staff access needed", exact: true }).waitFor();
      expect(await page.locator("input").count()).toBe(0);
      expect(await switcher(page).count()).toBe(0);
      await capture(page, "staff-access-revoked");
      await page.getByRole("link", { name: "Family trips", exact: true }).click();
      await page.getByRole("button", { name: "Jordan Example", exact: true }).waitFor();
      expect(await page.evaluate(() => window.staffEntryTest.stats.staffChanges)).toBe(0);
    } finally { await page.close(); }
  });

  it("drops protected state and subscriptions on sign-out and keeps a later explicit task", async () => {
    const page = await open("staff", "#/link");
    try {
      await page.getByLabel("Your name", { exact: true }).fill("Previous account");
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await page.waitForFunction(() => window.staffEntryTest.stats.active === 0);
      await capture(page, "signed-out");
      await page.evaluate(() => window.staffEntryTest.mode("parent"));
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      expect(await page.getByLabel("Your name", { exact: true }).inputValue()).toBe("");
      expect(await switcher(page).count()).toBe(0);
      expect(new URL(page.url()).hash).toBe("#/link");
      await capture(page, "next-account-empty-link");
    } finally { await page.close(); }
  });

  it("retains a purpose-specific invitation instead of sending a staff account to its default", async () => {
    const page = await browser.newPage(pageOptions()); page.setDefaultTimeout(4000);
    try {
      await page.goto(`${url}link?role=staff&token=AAAABBBBCCCCDDDDEEEE`);
      await page.getByLabel("Guardian code", { exact: true }).waitFor();
      expect(await page.getByLabel("Guardian code", { exact: true }).inputValue()).toContain("AAAA");
      expect(page.url()).not.toContain("token=");
      expect(new URL(page.url()).hash).toBe("#/link");
      expect(await staffNav(page).count()).toBe(0);
      await capture(page, "staff-invitation-handoff");
    } finally { await page.close(); }
  });

  for (const interruption of ["failed", "parent"] as const) {
    it(`retains an unanswered student creation across workspace access ${interruption}`, async () => {
      const page = await open("staff", "#/staff/students");
      try {
        await page.getByRole("button", { name: "Add a student without an account", exact: true }).click();
        await page.getByLabel("Student's name", { exact: true }).fill("Alex Workspace Recovery");
        await page.getByLabel("Approved route and direction").selectOption("demo_route_017");
        await page.getByLabel("Approved stop").selectOption("student-stop-demo_route_017");
        await page.getByRole("button", { name: "Save student and route", exact: true }).click();
        await page.getByText("Waiting for confirmation.", { exact: false }).waitFor();
        await capture(page, `creation-unconfirmed-before-${interruption}`);
        await page.evaluate(mode => window.staffEntryTest.mode(mode), interruption);
        await page.getByRole("heading", { name: interruption === "failed" ? "Couldn't check your workspaces" : "Staff access needed", exact: true }).waitFor();
        expect(await page.getByRole("button", { name: "Retry same request", exact: true }).count()).toBe(0);
        await capture(page, `creation-workspace-${interruption}`);
        await page.evaluate(broadcast => window.staffEntryTest.mode("staff", broadcast), interruption !== "failed");
        if (interruption === "failed") await page.getByRole("button", { name: "Try again", exact: true }).click();
        await page.getByRole("button", { name: "Retry same request", exact: true }).click();
        await page.getByText("Saved by the school.", { exact: false }).waitFor();
        const calls = await page.evaluate(() => window.staffEntryTest.stats.studentCalls);
        expect(calls).toHaveLength(2);
        expect(calls[1]).toEqual(calls[0]);
        expect(await page.getByRole("heading", { name: "Alex Workspace Recovery", exact: true }).count()).toBe(1);
        await capture(page, `creation-recovered-after-${interruption}`);
        await page.getByRole("button", { name: "Sign out", exact: true }).click();
        await page.waitForFunction(() => window.staffEntryTest.stats.active === 0);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await page.getByRole("button", { name: "Add a student without an account", exact: true }).click();
        expect(await page.getByLabel("Student's name", { exact: true }).inputValue()).toBe("");
      } finally { await page.close(); }
    });
  }
});
