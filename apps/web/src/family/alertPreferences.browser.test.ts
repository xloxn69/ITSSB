import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Shell} from '/src/Shell.tsx';
import {FamilyApp} from '/src/family/FamilyApp.tsx';
import {familyFlowSource} from '/src/dev/familyFlowFixtures.ts';
import {TrackPage} from '/src/family/TrackPage.tsx';
import {TrackStore,SessionExpiredError} from '/src/tracking/store.ts';
import {fixtureSource} from '/src/dev/fixtureSource.ts';
import {installStyles} from '/src/styles.ts';
installStyles();
const mode=new URLSearchParams(location.search).get('mode') || 'lost';
const preferences=new Map(), emits=new Map(), replies=[];
const commands=[];
let alertError, emitAlerts, emitConnection, trackingError, emitAssignments, assignmentSnapshot;
let holdAssignments=false;
const tracking=fixtureSource('two-students');
function current(id) {return preferences.get(id) || {assignmentId:id,approachingEnabled:false,approachingMinutes:5,updatedAtMs:null};}
function saved(preference) {return {schemaVersion:1,status:'saved',serverNowMs:Date.now(),preference};}
const source={...tracking,
  assignments(emit,error) {
    emitAssignments=emit;trackingError=error;
    if(holdAssignments)return ()=>{};
    return tracking.assignments(raw=>{assignmentSnapshot=raw;emit(raw);},error);
  },
  preference(id,emit) {emits.set(id,emit);emit({...saved(current(id)),status:'ready'});return ()=>emits.delete(id);},
  alerts(emit,error) {emitAlerts=emit;alertError=error;emit({schemaVersion:1,status:'ready',serverNowMs:Date.now(),alerts:[]});return ()=>{};},
  connection(emit) {emitConnection=emit;emit(true);return ()=>{};},
  async setPreference(command) {
    commands.push({...command});
    if(mode==='held')return await new Promise(resolve=>replies.push(resolve));
    if(commands.length===1) {
      if(mode==='lost')preferences.set(command.assignmentId,{...current(command.assignmentId),
        approachingEnabled:command.approachingEnabled,approachingMinutes:command.approachingMinutes,updatedAtMs:100});
      throw new Error('unanswered mutation');
    }
    return saved(current(command.assignmentId));
  },
};
const store=new TrackStore(source);
window.preferenceTest={commands,
 update(id,enabled,minutes,at=200) {
  const preference={assignmentId:id,approachingEnabled:enabled,approachingMinutes:minutes,updatedAtMs:at};
  preferences.set(id,preference);emits.get(id)?.({...saved(preference),status:'ready'});
 },
 denyInbox() {emitAlerts({schemaVersion:1,status:'access_unavailable',serverNowMs:Date.now(),reason:'not_permitted'});},
 deny(id) {emits.get(id)?.({schemaVersion:1,status:'access_unavailable',serverNowMs:Date.now(),reason:'not_permitted'});},
 answer(index,enabled,minutes,at=100) {replies[index](saved({assignmentId:commands[index].assignmentId,
  approachingEnabled:enabled,approachingMinutes:minutes,updatedAtMs:at}));},
 trackingFailure() {holdAssignments=true;trackingError(new Error('tracking terminated'));},
 resumeAssignments() {holdAssignments=false;emitAssignments(assignmentSnapshot);},
 removeAssignments() {emitAssignments({...assignmentSnapshot,assignments:[]});},
 expire() {trackingError(new SessionExpiredError());},
 fail() {alertError(new Error('subscription terminated'));},
 reconnect() {emitConnection(false);emitConnection(true);},
};
createRoot(document.getElementById('root')).render(<Shell right={<span>Fictional data</span>}><FamilyApp source={familyFlowSource('default')} track={<TrackPage store={store} onSignIn={()=>{}}/>}/></Shell>);
`;

declare global {
  interface Window {
    preferenceTest: {
      commands: {requestId: string; assignmentId: string; approachingEnabled: boolean; approachingMinutes: number}[];
      update(id: string, enabled: boolean, minutes: number, at?: number): void;
      denyInbox(): void;
      deny(id: string): void;
      answer(index: number, enabled: boolean, minutes: number, at?: number): void;
      trackingFailure(): void;
      resumeAssignments(): void;
      removeAssignments(): void;
      expire(): void;
      fail(): void;
      reconnect(): void;
    };
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("alert preference recovery", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-alert-preference-tests",
      optimizeDeps: {
        noDiscovery: true,
        include: ["react", "react-dom/client", "react/jsx-dev-runtime", "leaflet"],
      },
      server: {host:"127.0.0.1",port:0},
      plugins: [{name:"alert-preference-recovery-test",
        resolveId: id => id === "/preference-test.tsx" ? id : undefined,
        load: id => id === "/preference-test.tsx" ? harness : undefined,
        configureServer(vite) {
          vite.middlewares.use(async (req,res,next) => {
            if (!req.url?.startsWith("/preference-test?")) return next();
            res.setHeader("Content-Type","text/html");
            res.end(await vite.transformIndexHtml(req.url,
              '<div id="root"></div><script type="module" src="/preference-test.tsx"></script>'));
          });
        },
      }],
    });
    await server.listen();
    url=server.resolvedUrls!.local[0]!;
    browser=await chromium.launch(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {});
  },30_000);
  afterAll(async () => {await browser?.close();await server?.close();});

  async function open(mode = "lost"): Promise<Page> {
    const page=await browser.newPage();
    page.setDefaultTimeout(5_000);
    await page.goto(`${url}preference-test?mode=${mode}`);
    await page.getByRole("link",{name:"Alert settings",exact:true}).click();
    await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).waitFor();
    return page;
  }

  it.each([[390,"light"],[390,"dark"],[1280,"light"],[1280,"dark"]] as const)("retains an unanswered choice through settings, Track, another task and history at %s %s", async (width,colorScheme) => {
    const page=await open();
    await page.setViewportSize({width,height:844});await page.emulateMedia({colorScheme});
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      if(process.env.TRACK_PRIORITY_SCREENSHOTS)await page.screenshot({path:`${process.env.TRACK_PRIORITY_SCREENSHOTS}/settings-unconfirmed-${width}-${colorScheme}.png`,fullPage:true});
      await page.getByRole("link",{name:"Back to Track",exact:true}).click();
      await page.getByText("Save not confirmed. Open alert settings",{exact:false}).waitFor();
      if(process.env.TRACK_PRIORITY_SCREENSHOTS)await page.screenshot({path:`${process.env.TRACK_PRIORITY_SCREENSHOTS}/track-unconfirmed-${width}-${colorScheme}.png`,fullPage:true});
      expect(await page.getByRole("checkbox").count()).toBe(0);
      await page.getByRole("link",{name:"Join a route",exact:true}).click();
      await page.getByLabel("Route code",{exact:true}).fill("AAAA");
      await page.goBack();
      await page.getByRole("link",{name:"Alert settings",exact:true}).click();
      await page.getByRole("button",{name:"Retry save",exact:true}).click();
      await page.waitForFunction(()=>window.preferenceTest.commands.length===2);
      const commands=await page.evaluate(()=>window.preferenceTest.commands);
      expect(commands[1]).toEqual(commands[0]);
    } finally {await page.close();}
  });

  it("removes protected preferences and the unanswered save on session expiry",async()=>{
    const page=await open("held");
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.evaluate(()=>window.preferenceTest.expire());
      await page.getByRole("heading",{name:"Signed out",exact:true}).waitFor();
      await page.evaluate(()=>window.preferenceTest.answer(0,true,5));
      expect(await page.getByRole("checkbox").count()).toBe(0);
      expect(await page.getByRole("button",{name:"Retry save",exact:true}).count()).toBe(0);
      expect(await page.getByRole("heading",{name:"Sam Example",exact:true}).count()).toBe(0);
    } finally {await page.close();}
  });

  it("keeps a return path while removing settings after authoritative inbox denial",async()=>{
    const page=await open();
    try {
      await page.evaluate(()=>window.preferenceTest.denyInbox());
      await page.getByText("Alert settings are not available for this trip.",{exact:false}).waitFor();
      expect(await page.getByRole("checkbox").count()).toBe(0);
      await page.getByRole("link",{name:"Back to Track",exact:true}).click();
      await page.getByRole("region",{name:"Current trip",exact:true}).waitFor();
    } finally {await page.close();}
  });

  it("shows uncertainty with locked confirmed controls and resends the exact command", async () => {
    const page=await open();
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.getByText("Save not confirmed.",{exact:false}).waitFor();
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isChecked()).toBe(false);
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isDisabled()).toBe(true);
      await page.getByRole("button",{name:"Retry save",exact:true}).click();
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).waitFor({state:"visible"});
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).and(page.locator("input:enabled")).waitFor();
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isChecked()).toBe(true);
      const commands=await page.evaluate(() => window.preferenceTest.commands);
      expect(commands).toHaveLength(2);
      expect(commands[1]).toEqual(commands[0]);
    } finally {await page.close();}
  });

  it("reconciles a subscribed choice without silently replacing its unanswered command", async () => {
    const page=await open();
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      await page.evaluate(() => window.preferenceTest.update("demo_assignment_001",true,5,100));
      await page.getByText("Saved choice updated.",{exact:false}).waitFor();
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isChecked()).toBe(true);
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isDisabled()).toBe(true);
      await page.getByRole("button",{name:"Retry save",exact:true}).click();
      await page.waitForFunction(() => window.preferenceTest.commands.length===2);
      const commands=await page.evaluate(() => window.preferenceTest.commands);
      expect(commands[1]).toEqual(commands[0]);
    } finally {await page.close();}
  });

  it("keeps an unanswered choice through the real child-switching entry point", async () => {
    const page=await open();
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      await page.getByRole("button",{name:"Jordan Example",exact:true}).click();
      await page.getByRole("heading",{name:"Jordan Example",exact:true}).waitFor();
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).waitFor();
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isDisabled()).toBe(false);
      await page.getByRole("button",{name:"Sam Example",exact:true}).click();
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isDisabled()).toBe(true);
      await page.getByRole("button",{name:"Retry save",exact:true}).click();
      await page.waitForFunction(() => window.preferenceTest.commands.length===2);
      const commands=await page.evaluate(() => window.preferenceTest.commands);
      expect(commands[1]).toEqual(commands[0]);
    } finally {await page.close();}
  });

  it("retains an unanswered command while tracking restarts before assignments return", async () => {
    const page=await open();
    page.setDefaultTimeout(1500);
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      await page.evaluate(() => window.preferenceTest.trackingFailure());
      await page.getByRole("heading",{name:"Something went wrong",exact:true}).waitFor();
      await page.getByRole("button",{name:"Try again",exact:true}).click();
      await page.getByRole("heading",{name:"Finding your bus…",exact:true}).waitFor();
      await page.evaluate(() => window.preferenceTest.resumeAssignments());
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isDisabled()).toBe(true);
      await page.getByRole("button",{name:"Retry save",exact:true}).click();
      await page.waitForFunction(() => window.preferenceTest.commands.length===2);
      const commands=await page.evaluate(() => window.preferenceTest.commands);
      expect(commands[1]).toEqual(commands[0]);
    } finally {await page.close();}
  });

  it("discards protected commands after an authoritative removal", async () => {
    const page=await open();
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      await page.evaluate(() => window.preferenceTest.removeAssignments());
      await page.getByRole("heading",{name:"Trip no longer available",exact:true}).waitFor();
      await page.evaluate(() => window.preferenceTest.resumeAssignments());
      await page.getByRole("button",{name:"Show my current trips",exact:true}).click();
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).waitFor();
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isDisabled()).toBe(false);
      expect(await page.getByRole("button",{name:"Retry save",exact:true}).count()).toBe(0);
      expect(await page.evaluate(() => window.preferenceTest.commands.length)).toBe(1);
    } finally {await page.close();}
  });

  it("does not restore denied settings from a late receipt", async () => {
    const page=await open("held");
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.evaluate(() => window.preferenceTest.deny("demo_assignment_001"));
      await page.getByText("Alert preferences are not available for this trip.",{exact:false}).waitFor();
      await page.evaluate(() => window.preferenceTest.answer(0,true,5));
      expect(await page.getByRole("checkbox").count()).toBe(0);
      await page.evaluate(() => window.preferenceTest.update("demo_assignment_001",true,5));
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      expect(await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).isDisabled()).toBe(true);
    } finally {await page.close();}
  });

  it("keeps a newer live choice when an older save receipt arrives", async () => {
    const page=await open("held");
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.evaluate(() => window.preferenceTest.update("demo_assignment_001",true,15,200));
      await page.evaluate(() => window.preferenceTest.answer(0,true,5,100));
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).and(page.locator("input:enabled")).waitFor();
      expect(await page.getByRole("combobox").inputValue()).toBe("15");
    } finally {await page.close();}
  });

  it.each(["retry","reconnect","foreground"])("recovers a terminated inbox by %s, retaining the exact command", async action => {
    const page=await open();
    try {
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).click();
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      await page.evaluate(() => window.preferenceTest.fail());
      await page.getByText("Alerts couldn't be loaded.",{exact:true}).waitFor();
      if (action==="retry") await page.getByRole("button",{name:"Try again",exact:true}).click();
      else if (action==="reconnect") await page.evaluate(() => window.preferenceTest.reconnect());
      else await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.getByRole("button",{name:"Retry save",exact:true}).waitFor();
      await page.getByRole("button",{name:"Retry save",exact:true}).click();
      await page.waitForFunction(() => window.preferenceTest.commands.length===2);
      const commands=await page.evaluate(() => window.preferenceTest.commands);
      expect(commands[1]).toEqual(commands[0]);
    } finally {await page.close();}
  });
});
