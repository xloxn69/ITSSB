import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Mounted staff pages, fictional invitations, and controlled browser clocks.
const harness = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { InvitationsPage } from '/src/staff/EnrollmentPages.tsx';
import { StaffTeamPage } from '/src/staff/StaffTeamPage.tsx';
import { installStyles } from '/src/styles.ts';
installStyles();
const base=Date.UTC(2030,0,1), start=performance.now();
const params=new URLSearchParams(location.search);
let fail=params.has('failed'), wait=params.has('waiting'), finish, skew=0;
const callbacks=[];
const envelope=value=>({schemaVersion:1,status:'ready',serverNowMs:base,...value});
const common={issuedAtMs:base-1000,expiresAtMs:base+60000,revoked:false,usedAtMs:null,issuedByName:'Riley Fictional'};
const invitations=[{...common,invitationId:'route-invitation',purpose:'route_enrollment',routeLabel:'Route 17',studentDisplayName:null},
 {...common,invitationId:'guardian-invitation',purpose:'guardian_link',routeLabel:null,studentDisplayName:'Sam Fictional'}];
const staffInvitations=[{...common,invitationId:'staff-invitation',displayName:'Jamie Fictional'}];
if(params.has('terminal')){
 invitations[0].usedAtMs=base-1000;invitations[1].revoked=true;
 staffInvitations[0].usedAtMs=base-1000;
 staffInvitations.push({...common,invitationId:'revoked-staff',displayName:'Casey Fictional',revoked:true});
}
const source={
 watch(name,args,emit){
  const send=()=>emit(envelope(name==='routes:list'?{routes:[]}:name==='staffAccess:list'?{members:[]}:
    name==='staffInvitations:list'?{invitations:staffInvitations}:{invitations}));
  callbacks.push(send);send();return()=>{};
 },
 async serverTime(){
  if(wait)await new Promise(resolve=>{finish=resolve;});
  if(fail)throw Error('Fictional clock disconnected');
  return base+performance.now()-start+skew;
 },
 async mutate(){return {schemaVersion:1,status:'revoked',serverNowMs:base};},async act(){throw Error('Unexpected action');}
};
window.invitationClockTest={replay(){callbacks.forEach(f=>f());},
 fail(value){fail=value;},release(){wait=false;finish?.();},skew(value){skew=value;},
 refresh(){window.dispatchEvent(new Event('online'));}};
createRoot(document.getElementById('root')).render(<main className="shell">{params.has('staff')?<StaffTeamPage source={source}/>:<InvitationsPage source={source}/>}</main>);
`;

declare global {
  interface Window {
    invitationClockTest: { replay(): void; fail(value: boolean): void; release(): void; skew(value: number): void; refresh(): void };
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("invitation expiry on mounted pages", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "invitation-clock-test", resolveId: id => id === "/invitation-clock-test.tsx" ? id : undefined,
        load: id => id === "/invitation-clock-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/invitation-clock-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/invitation-clock-test.tsx"></script>'));
        }); } }] });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function open(staff: boolean, mode = ""): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3000);
    page.on("pageerror", error => console.error(error.message));
    await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T00:00:00Z"));
    await page.goto(`${url}invitation-clock-test?${staff ? "staff=1&" : ""}${mode}`);
    try {
      await page.getByText(staff ? "Jamie Fictional" : "Sam Fictional", { exact: true }).waitFor();
    } catch (error) {
      console.error(await page.locator("body").innerText());
      await page.close();
      throw error;
    }
    return page;
  }

  for (const staff of [false, true]) {
    const count = staff ? 1 : 2;
    it(`${staff ? "staff" : "route and guardian"} invitations expire without a subscription update or a correct laptop clock`, async () => {
      const page = await open(staff);
      try {
        await page.locator("td[data-label=State]").filter({ hasText: /valid until/i }).first().waitFor();
        // Roll the wall clock back: elapsed monotonic time must still expire them.
        await page.clock.setSystemTime(new Date("2020-01-01T00:00:00Z"));
        await page.clock.runFor(60_000);
        expect(await page.locator("td[data-label=State]").filter({ hasText: /^Expired/ }).count()).toBe(count);
        await page.evaluate(() => window.invitationClockTest.replay());
        expect(await page.locator("td[data-label=State]").filter({ hasText: /^Expired/ }).count()).toBe(count);
      } finally { await page.close(); }
    });

    it(`${staff ? "staff" : "route and guardian"} validity waits for uncached time and recovers after a failed check`, async () => {
      const page = await open(staff, "failed=1");
      try {
        await page.getByText("Expiry unconfirmed", { exact: true }).first().waitFor();
        expect(await page.locator("td[data-label=State]").filter({ hasText: /valid until/i }).count()).toBe(0);
        await page.evaluate(() => { window.invitationClockTest.fail(false); window.invitationClockTest.skew(120_000); });
        await page.getByRole("button", { name: "Refresh expiry", exact: true }).click();
        await page.locator("td[data-label=State]").filter({ hasText: /^Expired/ }).first().waitFor();
        expect(await page.locator("td[data-label=State]").filter({ hasText: /^Expired/ }).count()).toBe(count);
      } finally { await page.close(); }
    });

    it(`${staff ? "staff" : "route and guardian"} rechecks on return and never renews an expired invitation from an older time sample`, async () => {
      const page = await open(staff, "waiting=1");
      try {
        await page.getByText("Checking expiry…", { exact: true }).first().waitFor();
        expect(await page.locator("td[data-label=State]").filter({ hasText: /valid until/i }).count()).toBe(0);
        await page.evaluate(() => window.invitationClockTest.release());
        await page.locator("td[data-label=State]").filter({ hasText: /valid until/i }).first().waitFor();
        await page.clock.runFor(60_000);
        await page.evaluate(() => { window.invitationClockTest.skew(-60_000); window.invitationClockTest.refresh(); });
        await page.locator("td[data-label=State]").filter({ hasText: /^Expired/ }).first().waitFor();
        expect(await page.locator("td[data-label=State]").filter({ hasText: /^Expired/ }).count()).toBe(count);
      } finally { await page.close(); }
    });

    it(`${staff ? "staff" : "route and guardian"} ignores a time answer received after timeout and offers a working refresh`, async () => {
      const page = await open(staff, "waiting=1");
      try {
        await page.getByText("Checking expiry…", { exact: true }).first().waitFor();
        await page.clock.runFor(5000);
        await page.getByText("Expiry unconfirmed", { exact: true }).first().waitFor();
        await page.evaluate(() => window.invitationClockTest.release());
        expect(await page.locator("td[data-label=State]").filter({ hasText: /valid until/i }).count()).toBe(0);
        await page.evaluate(() => window.invitationClockTest.skew(120_000));
        await page.getByRole("button", { name: "Refresh expiry", exact: true }).click();
        await page.locator("td[data-label=State]").filter({ hasText: /^Expired/ }).first().waitFor();
        expect(await page.locator("td[data-label=State]").filter({ hasText: /^Expired/ }).count()).toBe(count);
      } finally { await page.close(); }
    });

    it(`${staff ? "staff" : "route and guardian"} keeps advancing when a pre-expiry refresh answers with older time`, async () => {
      const page = await open(staff);
      try {
        await page.locator("td[data-label=State]").filter({ hasText: /valid until/i }).first().waitFor();
        await page.clock.runFor(30_000);
        await page.evaluate(() => { window.invitationClockTest.skew(-30_000); window.invitationClockTest.refresh(); });
        await page.locator("td[data-label=State]").filter({ hasText: /valid until/i }).first().waitFor();
        await page.clock.runFor(30_000);
        expect(await page.locator("td[data-label=State]").filter({ hasText: /^Expired/ }).count()).toBe(count);
      } finally { await page.close(); }
    });
  }
});
