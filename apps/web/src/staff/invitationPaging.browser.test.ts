import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// The real Invitations and Staff pages over a fictional server: 160 route, 123 guardian and 121 staff
// invitations, the server's newest-first order and name search, and controls for loading, failure,
// denial and refusal. Every cursor names the listing it belongs to; one sent to another listing is
// recorded as a mismatch, so a page that fails to start over on a new choice is caught.
const harness = `
import React from'react';import{createRoot}from'react-dom/client';
import{InvitationsPage}from'/src/staff/EnrollmentPages.tsx';import{StaffTeamPage}from'/src/staff/StaffTeamPage.tsx';
import{installStyles}from'/src/styles.ts';installStyles();
const params=new URLSearchParams(location.search),now=Date.now(),DAY=86400000,PAGE=25,pad=i=>String(i).padStart(3,'0');
const empty=params.has('empty');
const routes=[{routeId:'fictional-route-busy',label:'Example route',direction:'to_school'},{routeId:'fictional-route-harbor',label:'Harbor Loop',direction:'from_school'},
 ...Array.from({length:11},(_,i)=>({routeId:'fictional-route-loop-'+i,label:'Example loop '+pad(i),direction:'to_school'}))];
// Three records named Sam Example: the 2nd and 3rd look alike, and the 3rd falls on the second page of matches.
// Two Kai Example records look alike and even share a short reference; only their full record IDs differ.
const ident=(studentId,reference,routes,guardians,hasOwnAccount,namesakes=0,lookalikes=0)=>({studentId,reference,routes,guardians,hasOwnAccount,more:false,namesakes,namesakesComplete:true,lookalikes});
const harbor=()=>[{routeLabel:'Harbor Loop',stopLabel:'Maple Court'}],birch=()=>[{routeLabel:'Example route',stopLabel:'Birch Lane'}];
const students=[
 {studentId:'fictional-student-sam',displayName:'Sam Example',student:ident('fictional-student-sam','7K2-QX9',[{routeLabel:'Example route',stopLabel:'Oak & Pine'}],['Pat Example'],false,2)},
 {studentId:'fictional-student-sam-2',displayName:'Sam Example',student:ident('fictional-student-sam-2','4M8-ZT1',harbor(),[],false,2,1)},
 // The last one's stop label was past the server's read budget.
 ...Array.from({length:8},(_,i)=>({studentId:'fictional-student-filler-'+i,displayName:'Sam Filler '+pad(i),student:ident('fictional-student-filler-'+i,'F0'+i+'-ABC',[{routeLabel:'Example route',stopLabel:i===7?null:'Stop '+pad(i)}],[],false)})),
 {studentId:'fictional-student-sam-3',displayName:'Sam Example',student:ident('fictional-student-sam-3','9HB-2RC',harbor(),[],false,2,1)},
 {studentId:'fictional-student-zuri',displayName:'Zuri Example',student:ident('fictional-student-zuri','P3D-6WN',[{routeLabel:'Example route',stopLabel:'Cedar Park'}],['Jordan Example'],true)},
 {studentId:'fictional-student-kai-1',displayName:'Kai Example',student:ident('fictional-student-kai-1','5TJ-8YE',birch(),['Lee Example'],false,1,1)},
 {studentId:'fictional-student-kai-2',displayName:'Kai Example',student:ident('fictional-student-kai-2','5TJ-8YE',birch(),['Lee Example'],false,1,1)}];
let seq=0,staffCodes=0,createGate=null,failCreate=false;
const row=(purpose,scopeId,label,minute)=>({invitationId:'fictional-invitation-'+pad(seq),purpose,scopeId,routeLabel:purpose==='route_enrollment'?label:null,
 studentDisplayName:purpose==='guardian_link'?label:null,issuedAtMs:now-DAY+minute*60000,issuedByName:'Fictional issuer '+pad(seq++),expiresAtMs:now+30*DAY,revoked:false,usedAtMs:null,
 ...(purpose==='guardian_link'?{student:students.find(s=>s.studentId===scopeId).student}:{routeDirection:routes.find(r=>r.routeId===scopeId).direction})});
let invitations=empty?[]:[...Array.from({length:30},(_,i)=>row('route_enrollment','fictional-route-harbor','Harbor Loop',i)),
 ...Array.from({length:130},(_,i)=>row('route_enrollment','fictional-route-busy','Example route',100+i)),
 ...Array.from({length:3},(_,i)=>row('guardian_link','fictional-student-zuri','Zuri Example',i)),
 ...Array.from({length:4},(_,i)=>row('guardian_link','fictional-student-sam-2','Sam Example',50+i)),
 ...Array.from({length:2},(_,i)=>row('guardian_link','fictional-student-kai-1','Kai Example',60+i)),
 ...Array.from({length:120},(_,i)=>row('guardian_link','fictional-student-sam','Sam Example',100+i))];
let staffInvitations=empty?[]:Array.from({length:121},(_,i)=>({invitationId:'fictional-staff-invitation-'+pad(i),displayName:i===0?'Quinn Harbor':'Staff Example '+pad(i),
 issuedAtMs:now-DAY+i*60000,issuedByName:'Riley Staff',expiresAtMs:now+3*DAY,revoked:false,usedAtMs:null}));
const held=new Set(params.getAll('hold')),failing=new Set(),listeners=new Set(),calls=[],searched=[],mismatches=[];let denied=false,refuseSearches=false;
const env=body=>({schemaVersion:1,status:'ready',serverNowMs:Date.now(),...body});
const refusal={schemaVersion:1,status:'refused',code:'invalid_search',message:'Use at most 16 words and 80 characters, with letters or numbers.'};
const matches=(text,name)=>{const terms=(text??'').trim().toLowerCase().split(/\\s+/).filter(Boolean);if(!terms.length)return true;const words=name.toLowerCase().split(/\\s+/);return terms.some(t=>words.some(w=>w.startsWith(t)));};
const newest=list=>list.toSorted((a,b)=>b.issuedAtMs-a.issuedAtMs);
function offsetFor(cursor,listing){if(!cursor)return 0;const at=cursor.lastIndexOf('|');if(cursor.slice(0,at)!==listing)throw Error('Cursor '+cursor+' sent to '+listing);return Number(cursor.slice(at+1));}
function pageOf(list,cursor,listing){const offset=offsetFor(cursor,listing);return{invitations:list.slice(offset,offset+PAGE).map(({scopeId,...rest})=>rest),nextCursor:offset+PAGE<list.length?listing+'|'+(offset+PAGE):null};}
function answer(name,args){
 if(denied)return{schemaVersion:1,status:'access_unavailable',serverNowMs:Date.now(),reason:'not_permitted'};
 switch(name){
  case 'routes:page':return env({nextCursor:null,routes:routes.map(r=>({...r,currentVersion:{routeVersionId:r.routeId+'-v1',versionNumber:1,approvedAtMs:now-DAY,approvedByName:'Riley Staff',effectiveFromMs:now-DAY,stopCount:3}}))});
  case 'staffAccess:list':return env({members:[]});
  case 'enrollment:invitationScopes':{
   if(refuseSearches)return{...refusal,serverNowMs:Date.now()};
   const all=args.purpose==='route_enrollment'?routes.map(r=>({scopeId:r.routeId,label:r.label,direction:r.direction})):students.map(s=>({scopeId:s.studentId,label:s.displayName,direction:null,student:s.student}));
   const found=all.filter(x=>matches(args.text,x.label)),listing='scopes|'+args.purpose+'|'+args.text,offset=offsetFor(args.cursor,listing);
   return env({scopes:found.slice(offset,offset+10),nextCursor:offset+10<found.length?listing+'|'+(offset+10):null});}
  case 'enrollment:pageInvitations':{
   const listing=args.purpose+'|'+(args.scopeId??'all');
   if(args.scopeId&&!(args.purpose==='route_enrollment'?routes.some(r=>r.routeId===args.scopeId):students.some(s=>s.studentId===args.scopeId)))return{schemaVersion:1,status:'not_found',serverNowMs:Date.now()};
   return env(pageOf(newest(invitations.filter(i=>i.purpose===args.purpose&&(!args.scopeId||i.scopeId===args.scopeId))),args.cursor,listing));}
  case 'staffInvitations:page':{
   if(refuseSearches&&args.text)return{...refusal,serverNowMs:Date.now()};
   return env(pageOf(newest(staffInvitations.filter(i=>matches(args.text,i.displayName))),args.cursor,'staff|'+(args.text??'')));}
  default:return env({});
 }
}
function deliver(l){if(failing.has(l.name)){l.onError(Error('Fictional connection failure'));return;}if(held.has(l.name))return;
 try{l.onValue(structuredClone(answer(l.name,l.args)));}catch(error){mismatches.push(String(error));l.onError(error);}}
function emitAll(){for(const l of listeners)deliver(l);}
const source={serverTime:async()=>Date.now(),
 watch(name,args,onValue,onError){if(args.text)searched.push(args.text);const l={name,args,onValue,onError};listeners.add(l);setTimeout(()=>{if(listeners.has(l))deliver(l);},0);return()=>listeners.delete(l);},
 async mutate(name,args){calls.push({name,args});
  if(name==='enrollment:revokeInvitation'){invitations=invitations.map(i=>i.invitationId===args.invitationId?{...i,revoked:true}:i);setTimeout(emitAll,0);return{schemaVersion:1,status:'revoked',serverNowMs:Date.now()};}
  if(name==='staffInvitations:revoke'){staffInvitations=staffInvitations.map(i=>i.invitationId===args.invitationId?{...i,revoked:true}:i);setTimeout(emitAll,0);return{schemaVersion:1,status:'ok',serverNowMs:Date.now()};}
  throw Error('Unexpected command '+name);},
 async act(name,args){calls.push({name,args});const t=Date.now();
  if(name==='enrollment:createRouteInvitation'){const r=routes.find(x=>x.routeId===args.routeId);const created={...row('route_enrollment',r.routeId,r.label,0),issuedAtMs:t,expiresAtMs:t+args.ttlMs};
   invitations=[...invitations,created];setTimeout(emitAll,0);return{schemaVersion:1,status:'created',serverNowMs:t,invitationId:created.invitationId,token:'FKST7K2M9QXR4TVW8ZPN',expiresAtMs:created.expiresAtMs,routeLabel:r.label,routeDirection:r.direction};}
  if(name==='staffInvitations:create'){
   // A creation can be held, then answered or failed, to test what stays on screen meanwhile.
   if(createGate)await createGate.promise;
   if(failCreate){failCreate=false;throw Error('Fictional connection failure');}
   const n=staffCodes++,created={invitationId:'fictional-staff-invitation-new-'+n,displayName:String(args.displayName).trim(),issuedAtMs:t,issuedByName:'Riley Staff',expiresAtMs:t+args.ttlMs,revoked:false,usedAtMs:null};
   staffInvitations=[...staffInvitations,created];setTimeout(emitAll,0);return{schemaVersion:1,status:'created',serverNowMs:t,invitationId:created.invitationId,token:['STFF7K2M9QXR4TVW8ZPN','STFF7K2M9QXR4TVW8ZPR'][n]??'STFF7K2M9QXR4TVW8ZPT',expiresAtMs:created.expiresAtMs};}
  throw Error('Unexpected action '+name);}};
window.invitationTest={calls,searched,mismatches,
 nth(purpose,n){const list=purpose==='staff'?newest(staffInvitations):newest(invitations.filter(i=>i.purpose===purpose));return list[n-1];},
 renameRoute(id,label){routes.find(r=>r.routeId===id).label=label;emitAll();},
 scopeOf(id){return invitations.find(i=>i.invitationId===id)?.scopeId??null;},
 changeStudent(id,patch){Object.assign(students.find(x=>x.studentId===id).student,patch);emitAll();},
 holdCreate(){let release;const promise=new Promise(r=>{release=r;});createGate={promise,release};},
 finishCreate(failed){failCreate=failed;const gate=createGate;createGate=null;gate.release();},
 hold(name){held.add(name);},release(name){held.delete(name);for(const l of listeners)if(l.name===name)deliver(l);},
 fail(name){held.delete(name);failing.add(name);for(const l of listeners)if(l.name===name)deliver(l);},recover(name){failing.delete(name);},
 deny(){denied=true;held.clear();emitAll();},refuseSearches(){refuseSearches=true;}};
createRoot(document.getElementById('root')).render(<main className="shell">{params.get('page')==='staff'?<StaffTeamPage source={source}/>:<InvitationsPage source={source}/>}</main>);
`;

// Walking pages with captures at four sizes takes seconds; slower runners need room.
vi.setConfig({ testTimeout: 30_000 });

type Row = { invitationId: string; issuedByName: string; displayName?: string };
declare global {
  interface Window {
    invitationTest: {
      calls: { name: string; args: Record<string, unknown> }[];
      searched: string[]; mismatches: string[];
      nth(purpose: string, n: number): Row;
      renameRoute(routeId: string, label: string): void;
      scopeOf(invitationId: string): string | null;
      changeStudent(studentId: string, patch: Record<string, unknown>): void;
      holdCreate(): void; finishCreate(failed: boolean): void;
      hold(name: string): void; release(name: string): void; fail(name: string): void; recover(name: string): void; deny(): void; refuseSearches(): void;
    };
  }
}

const status = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text }).first().waitFor();
const rowOf = (page: Page, text: string) => page.locator("tbody tr").filter({ hasText: text });

/** Every changed state at phone and desktop width, light and dark, with no sideways scroll. */
async function capture(page: Page, name: string) {
  const out = process.env.STAFF_INVITATION_SCREENSHOTS;
  for (const [width, size] of [[390, "phone"], [1280, "desktop"]] as const) for (const colorScheme of ["light", "dark"] as const) {
    await page.setViewportSize({ width, height: 844 }); await page.emulateMedia({ colorScheme });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (out) {
      mkdirSync(out, { recursive: true });
      await page.screenshot({ path: join(out, `invitations-${name}-${size}-${colorScheme}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

async function nextPages(page: Page, count: number) {
  for (let i = 0; i < count; i++) {
    await page.getByRole("button", { name: "Next page", exact: true }).click();
    await status(page, `Page ${i + 2} ·`);
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("paged route, guardian and staff invitations", () => {
  let server: ViteDevServer, browser: Browser, url: string;
  beforeAll(async () => {
    server = await createServer({ root: new URL("../../", import.meta.url).pathname, configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-invitation-paging", server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "invitation-paging-test", resolveId: id => id === "/invitation-paging-test.tsx" ? id : undefined,
        load: id => id === "/invitation-paging-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/invitation-paging-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/invitation-paging-test.tsx"></script>'));
        }); } }],
    });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  const confirmations = new WeakMap<Page, string[]>();
  async function open(query = ""): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(4000);
    const asked: string[] = [];
    confirmations.set(page, asked);
    page.on("dialog", dialog => { asked.push(dialog.message()); void dialog.accept(); });
    await page.goto(`${url}invitation-paging-test?${query}`);
    return page;
  }

  it("reaches and revokes the 101st route and guardian invitation", async () => {
    const page = await open();
    try {
      await status(page, "Page 1 · 25 invitations on this page · More available. Not a total count.");
      await capture(page, "first-page");
      for (const purpose of ["route_enrollment", "guardian_link"] as const) {
        if (purpose === "guardian_link") {
          await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("guardian_link");
          await status(page, "Page 1 · 25 invitations on this page");
        }
        const target = await page.evaluate((p) => window.invitationTest.nth(p, 101), purpose);
        await nextPages(page, 4);
        const row = rowOf(page, target.issuedByName);
        await row.getByRole("button", { name: "Revoke", exact: true }).click();
        await row.getByText("Revoked", { exact: true }).waitFor();
        expect((await page.evaluate(() => window.invitationTest.calls)).filter(c => c.name === "enrollment:revokeInvitation").at(-1))
          .toEqual({ name: "enrollment:revokeInvitation", args: { invitationId: target.invitationId } });
        if (purpose === "route_enrollment") await capture(page, "101st-revoked");
      }
      expect(await page.evaluate(() => window.invitationTest.mismatches)).toEqual([]);
    } finally { await page.close(); }
  });

  it("finds one route's or student's invitations by name beyond the first page, each choice starting at its first page", async () => {
    const page = await open();
    try {
      await status(page, "Page 1 · 25 invitations on this page");
      expect(await rowOf(page, "Harbor Loop").count()).toBe(0);
      await nextPages(page, 2);
      await page.getByRole("searchbox", { name: "Find a route by name", exact: true }).fill("harbor");
      await page.getByRole("searchbox", { name: "Find a route by name", exact: true }).press("Enter");
      await page.getByRole("list", { name: "Matching routes" }).getByRole("button", { name: /Harbor Loop/ }).click();
      await status(page, "Page 1 · 25 invitations on this page · More available.");
      expect(await page.locator("tbody tr").count()).toBe(25);
      expect(await page.locator("tbody tr").filter({ hasNotText: "Harbor Loop" }).count()).toBe(0);
      await capture(page, "route-chosen");
      await nextPages(page, 1);
      await status(page, "Page 2 · 5 invitations on this page · End of results. Not a total count.");
      // Another kind starts again: its own first page, never this one's cursor.
      await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("guardian_link");
      await page.getByRole("searchbox", { name: "Find a student by name", exact: true }).fill("zuri");
      await page.getByRole("button", { name: "Find student", exact: true }).click();
      await page.getByRole("list", { name: "Matching students" }).getByRole("button", { name: /Zuri Example/ }).click();
      await status(page, "Page 1 · 3 invitations on this page · End of results.");
      expect(await rowOf(page, "Zuri Example").count()).toBe(3);
      // Every match can be reached: matches page too.
      await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("route_enrollment");
      await page.getByRole("searchbox", { name: "Find a route by name", exact: true }).fill("loop");
      await page.getByRole("button", { name: "Find route", exact: true }).click();
      await status(page, "Matches page 1 · 10 matches on this page · More matches available.");
      expect(await page.getByRole("list", { name: "Matching routes" }).getByRole("button").count()).toBe(10);
      await capture(page, "more-routes-match");
      await page.getByRole("button", { name: "Next matches", exact: true }).click();
      await status(page, "Matches page 2 · 2 matches on this page · No more matches returned.");
      await page.getByRole("list", { name: "Matching routes" }).getByRole("button", { name: /Example loop 010/ }).waitFor();
      expect(await page.evaluate(() => window.invitationTest.mismatches)).toEqual([]);
    } finally { await page.close(); }
  });

  it("clears the chosen student and lists nothing to act on as soon as staff search another name", async () => {
    const page = await open();
    try {
      await status(page, "Page 1 · 25 invitations on this page");
      await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("guardian_link");
      await page.getByRole("searchbox", { name: "Find a student by name", exact: true }).fill("zuri");
      await page.getByRole("button", { name: "Find student", exact: true }).click();
      await page.getByRole("list", { name: "Matching students" }).getByRole("button", { name: /Zuri Example/ }).click();
      await status(page, "Page 1 · 3 invitations on this page");
      expect(await page.getByRole("button", { name: "Revoke", exact: true }).count()).toBe(3);
      // A new name is searched while its matches are still on the way.
      await page.evaluate(() => window.invitationTest.hold("enrollment:invitationScopes"));
      await page.getByRole("searchbox", { name: "Find a student by name", exact: true }).fill("sam");
      await page.getByRole("button", { name: "Find student", exact: true }).click();
      await page.getByText("Finding students…", { exact: true }).waitFor();
      expect(await page.locator("tbody tr").count()).toBe(0);
      expect(await page.getByRole("button", { name: "Revoke", exact: true }).count()).toBe(0);
      expect(await page.getByText(/Zuri Example/).count()).toBe(0);
      await capture(page, "new-search-clears-choice");
      await page.evaluate(() => window.invitationTest.release("enrollment:invitationScopes"));
      await page.getByRole("list", { name: "Matching students" }).waitFor();
      // Nothing to act on until staff choose one of the new matches.
      expect(await page.locator("tbody tr").count()).toBe(0);
      await page.getByText("Choose a student above to see their invitations.", { exact: true }).waitFor();
      expect(await page.evaluate(() => window.invitationTest.mismatches)).toEqual([]);
    } finally { await page.close(); }
  });

  it("tells same-name students apart by record reference, warns of a look-alike on another page, and names the record when revoking", async () => {
    const page = await open();
    try {
      await status(page, "Page 1 · 25 invitations on this page");
      await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("guardian_link");
      await page.getByRole("searchbox", { name: "Find a student by name", exact: true }).fill("sam");
      await page.getByRole("button", { name: "Find student", exact: true }).click();
      const sams = page.getByRole("list", { name: "Matching students" }).getByRole("button", { name: /^Sam Example/ });
      await sams.first().waitFor();
      expect(await sams.count()).toBe(2);
      expect(await sams.nth(0).innerText()).toContain("Record 7K2-QX9 · Example route, Oak & Pine · guardians: Pat Example");
      expect(await sams.nth(1).innerText()).toContain("Record 4M8-ZT1 · Harbor Loop, Maple Court · no linked guardians");
      // The second one's look-alike is on the next page of matches; the advice still says so here.
      expect(await sams.nth(1).innerText()).toContain("1 other record looks alike: same routes, stops and guardians.");
      expect(await sams.nth(0).innerText()).not.toContain("looks alike");
      await status(page, "Matches page 1 · 10 matches on this page · More matches available.");
      await page.getByText("3 records are named Sam Example, not all on this page of matches. Check the record reference before choosing; the full record ID shows once you choose.", { exact: true }).waitFor();
      await capture(page, "same-name-matches");
      // A stop whose label the server didn't read says so, never a blank.
      const notLoaded = page.getByRole("list", { name: "Matching students" }).getByRole("button", { name: /^Sam Filler 007 Record F07-ABC · Example route, stop not loaded/ });
      await notLoaded.scrollIntoViewIfNeeded();
      await capture(page, "stop-not-loaded");
      await sams.nth(1).click();
      await status(page, "Page 1 · 4 invitations on this page · End of results.");
      await page.getByText("Invitations for Sam Example · Record 4M8-ZT1 (full ID fictional-student-sam-2) · Harbor Loop, Maple Court · no linked guardians, newest first.", { exact: true }).waitFor();
      expect(await page.locator("tbody tr").filter({ hasNotText: "Record 4M8-ZT1 · Harbor Loop, Maple Court" }).count()).toBe(0);
      await capture(page, "same-name-chosen");
      // A guardian is linked after the choice: the heading and the confirmation show the record as it is now.
      await page.evaluate(() => window.invitationTest.changeStudent("fictional-student-sam-2", { guardians: ["Morgan Example"] }));
      await page.getByText("Invitations for Sam Example · Record 4M8-ZT1 (full ID fictional-student-sam-2) · Harbor Loop, Maple Court · guardians: Morgan Example, newest first.", { exact: true }).waitFor();
      const target = page.locator("tbody tr").first();
      await target.getByText(/guardians: Morgan Example/).waitFor();
      await target.getByRole("button", { name: "Revoke", exact: true }).click();
      await target.getByText("Revoked", { exact: true }).waitFor();
      expect(confirmations.get(page)).toEqual([
        "Revoke this invitation for Sam Example?\nRecord 4M8-ZT1 (full ID fictional-student-sam-2) · Harbor Loop, Maple Court · guardians: Morgan Example\nAnyone holding it can no longer use it.",
      ]);
      const revoked = (await page.evaluate(() => window.invitationTest.calls)).filter(c => c.name === "enrollment:revokeInvitation");
      expect(revoked).toHaveLength(1);
      // The invitation revoked is the chosen student's, not another Sam Example's.
      expect(await page.evaluate((id) => window.invitationTest.scopeOf(id), String(revoked[0]!.args.invitationId))).toBe("fictional-student-sam-2");
      expect(await page.evaluate(() => window.invitationTest.mismatches)).toEqual([]);
    } finally { await page.close(); }
  });

  for (const input of ["mouse", "touch"] as const) {
    it(`drops a tap on a match whose details change under the press, and says so (${input})`, async () => {
      const page = await open();
      try {
        await status(page, "Page 1 · 25 invitations on this page");
        await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("guardian_link");
        await page.getByRole("searchbox", { name: "Find a student by name", exact: true }).fill("sam");
        await page.getByRole("button", { name: "Find student", exact: true }).click();
        const target = page.getByRole("list", { name: "Matching students" }).getByRole("button", { name: /^Sam Example.*Harbor Loop, Maple Court/ });
        await target.scrollIntoViewIfNeeded();
        const box = (await target.boundingBox())!;
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        const touch = await page.context().newCDPSession(page);
        if (input === "touch") await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        else { await page.mouse.move(x, y); await page.mouse.down(); }
        // A live update links a guardian to the pressed record while the press is down.
        await page.evaluate(() => window.invitationTest.changeStudent("fictional-student-sam-2", { guardians: ["Morgan Example"] }));
        await target.filter({ hasText: "guardians: Morgan Example" }).waitFor();
        if (input === "touch") await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        else await page.mouse.up();
        await touch.detach();
        await page.getByRole("alert").filter({ hasText: "That tap did nothing because the screen changed under it. Check your choice and tap again." }).first().waitFor();
        expect(await target.getAttribute("aria-pressed")).toBe("false");
        expect(await page.locator("tbody tr").count()).toBe(0);
        if (input === "touch") await capture(page, "match-tap-dropped");
      } finally { await page.close(); }
    }, 20_000);
  }

  it("never blocks revoking: the full record ID tells look-alikes apart even when their short references match", async () => {
    const page = await open();
    try {
      await status(page, "Page 1 · 25 invitations on this page");
      await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("guardian_link");
      await page.getByRole("searchbox", { name: "Find a student by name", exact: true }).fill("kai");
      await page.getByRole("button", { name: "Find student", exact: true }).click();
      const kais = page.getByRole("list", { name: "Matching students" }).getByRole("button", { name: /^Kai Example/ });
      await kais.first().waitFor();
      expect(await kais.count()).toBe(2);
      await kais.first().click();
      await status(page, "Page 1 · 2 invitations on this page · End of results.");
      // A live invitation can always be stopped.
      expect(await page.getByRole("button", { name: "Revoke", exact: true }).count()).toBe(2);
      expect(await kais.evaluateAll(found => found.map(b => b.textContent))).toEqual([
        "Kai ExampleRecord 5TJ-8YE · Example route, Birch Lane · guardians: Lee Example1 other record looks alike: same routes, stops and guardians.",
        "Kai ExampleRecord 5TJ-8YE · Example route, Birch Lane · guardians: Lee Example1 other record looks alike: same routes, stops and guardians.",
      ]);
      await page.getByText("Invitations for Kai Example · Record 5TJ-8YE (full ID fictional-student-kai-1) · Example route, Birch Lane · guardians: Lee Example, newest first.", { exact: true }).waitFor();
      await capture(page, "same-reference-chosen");
      const target = page.locator("tbody tr").first();
      await target.getByRole("button", { name: "Revoke", exact: true }).click();
      await target.getByText("Revoked", { exact: true }).waitFor();
      expect(confirmations.get(page)).toEqual([
        "Revoke this invitation for Kai Example?\nRecord 5TJ-8YE (full ID fictional-student-kai-1) · Example route, Birch Lane · guardians: Lee Example\nAnyone holding it can no longer use it.",
      ]);
      const revoked = (await page.evaluate(() => window.invitationTest.calls)).filter(c => c.name === "enrollment:revokeInvitation");
      expect(await page.evaluate((id) => window.invitationTest.scopeOf(id), String(revoked[0]!.args.invitationId))).toBe("fictional-student-kai-1");
    } finally { await page.close(); }
  });

  it("asks for a name, and lists nothing to act on, when Find is pressed with no name", async () => {
    const page = await open();
    try {
      await status(page, "Page 1 · 25 invitations on this page");
      await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("guardian_link");
      await page.getByRole("searchbox", { name: "Find a student by name", exact: true }).fill("zuri");
      await page.getByRole("button", { name: "Find student", exact: true }).click();
      await page.getByRole("list", { name: "Matching students" }).getByRole("button", { name: /^Zuri Example/ }).click();
      await status(page, "Page 1 · 3 invitations on this page");
      await page.getByRole("searchbox", { name: "Find a student by name", exact: true }).fill("");
      await page.getByRole("button", { name: "Find student", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Enter a student's name to find their invitations, or show all guardian invitations." }).waitFor();
      expect(await page.locator("tbody tr").count()).toBe(0);
      expect(await page.getByRole("button", { name: "Revoke", exact: true }).count()).toBe(0);
      await capture(page, "empty-find");
      // Every invitation is one deliberate choice away.
      await page.getByRole("button", { name: "Show all guardian invitations", exact: true }).click();
      await status(page, "Page 1 · 25 invitations on this page · More available.");
    } finally { await page.close(); }
  });

  it("uses the confirmed route name on an invitation after an office rename", async () => {
    const page = await open();
    try {
      await page.getByRole("combobox", { name: "Route", exact: true }).selectOption("fictional-route-busy");
      await page.evaluate(() => window.invitationTest.renameRoute("fictional-route-busy", "Renamed Office Route"));
      await page.getByRole("button", { name: "Create invitation", exact: true }).press("Enter");
      const handoff = page.getByRole("region", { name: "Route enrollment invitation", exact: true });
      const printableLabel = handoff.locator("[data-invitation-paper]").first();
      await printableLabel.waitFor();
      expect(await printableLabel.textContent()).toMatch(/^For Renamed Office Route · /);
    } finally { await page.close(); }
  });

  it("keeps a new invitation code through paging, a failed page read and the arrival of its own row", async () => {
    const page = await open();
    try {
      await status(page, "Page 1 · 25 invitations on this page");
      await page.getByRole("combobox", { name: "Route", exact: true }).selectOption("fictional-route-busy");
      await page.getByRole("button", { name: "Create invitation", exact: true }).click();
      const code = page.locator(".code-display");
      await code.waitFor();
      const shown = await code.innerText();
      // Its own row arrives at the top of the first page.
      await rowOf(page, "Example route").first().getByText(/^Valid until/).waitFor();
      await nextPages(page, 1);
      expect(await code.innerText()).toBe(shown);
      await page.evaluate(() => window.invitationTest.fail("enrollment:pageInvitations"));
      await page.getByRole("heading", { name: "Something went wrong", exact: true }).waitFor();
      expect(await code.innerText()).toBe(shown);
      await capture(page, "code-kept-through-failure");
      await page.evaluate(() => window.invitationTest.recover("enrollment:pageInvitations"));
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await status(page, "Page 2 ·");
      expect(await code.innerText()).toBe(shown);
      expect((await page.evaluate(() => window.invitationTest.calls)).filter(c => c.name === "enrollment:createRouteInvitation")).toHaveLength(1);
      expect(await page.evaluate(() => window.invitationTest.mismatches)).toEqual([]);
    } finally { await page.close(); }
  });

  it("shows loading, no access and an empty list without inventing invitations", async () => {
    const loading = await open("hold=enrollment:pageInvitations");
    try {
      await loading.getByText("Loading invitations…", { exact: true }).waitFor();
      expect(await loading.locator("tbody tr").count()).toBe(0);
      await capture(loading, "loading");
      await loading.evaluate(() => window.invitationTest.deny());
      // Both the route choices and the issued list say so; nothing is left loading or listed.
      await loading.getByText("Loading invitations…", { exact: true }).waitFor({ state: "detached" });
      expect(await loading.getByRole("heading", { name: "Staff access needed", exact: true }).count()).toBe(2);
      expect(await loading.locator("tbody tr").count()).toBe(0);
      await capture(loading, "denied");
    } finally { await loading.close(); }
    const empty = await open("empty=1");
    try {
      await empty.getByText("No route invitations yet.", { exact: true }).waitFor();
      await status(empty, "Page 1 · 0 invitations on this page · End of results.");
      await capture(empty, "empty");
    } finally { await empty.close(); }
  });

  it("stops a search the server cannot run before sending it, and shows a server refusal without Retry", async () => {
    const page = await open();
    try {
      await status(page, "Page 1 · 25 invitations on this page");
      const words = Array.from({ length: 17 }, (_, i) => `w${i}`).join(" ");
      await page.getByRole("searchbox", { name: "Find a route by name", exact: true }).fill(words);
      await page.getByRole("searchbox", { name: "Find a route by name", exact: true }).press("Enter");
      await page.getByRole("alert").filter({ hasText: "Use at most 16 words in a search." }).waitFor();
      expect(await page.evaluate(() => window.invitationTest.searched)).not.toContain(words);
      await capture(page, "too-many-words");
      await page.evaluate(() => window.invitationTest.refuseSearches());
      await page.getByRole("searchbox", { name: "Find a route by name", exact: true }).fill("harbor");
      await page.getByRole("button", { name: "Find route", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Use at most 16 words and 80 characters, with letters or numbers. Change the search." }).waitFor();
      expect(await page.getByRole("button", { name: /^Retry/ }).count()).toBe(0);
      await capture(page, "search-refused");
    } finally { await page.close(); }
  });

  it("keeps a new staff code, with its own state, through a failed staff-access read and its recovery, and never under another name", async () => {
    const page = await open("page=staff");
    try {
      await status(page, "Page 1 · 25 invitations on this page · More available.");
      await page.getByLabel("Their name").fill("Jamie Staff");
      await page.getByRole("button", { name: "Create code", exact: true }).click();
      const handoff = page.locator(".invitation-handoff");
      await handoff.getByText("STFF-7K2M-9QXR-4TVW-8ZPN", { exact: true }).waitFor();
      // Its own state: what a copy said stays with the code.
      await handoff.getByRole("button", { name: "Copy code", exact: true }).click();
      const feedback = handoff.getByRole("status");
      await page.waitForFunction(() => (document.querySelector(".invitation-handoff [role=status]")?.textContent ?? "") !== "");
      const said = await feedback.innerText();
      const same = async () => {
        expect(await handoff.count()).toBe(1);
        expect(await handoff.getByText("For Jamie Staff", { exact: true }).count()).toBe(1);
        expect(await handoff.getByText("STFF-7K2M-9QXR-4TVW-8ZPN", { exact: true }).count()).toBe(1);
        expect(await feedback.innerText()).toBe(said);
      };
      // The staff access list fails to load: the code, its name and what it said stay on screen.
      await page.evaluate(() => window.invitationTest.fail("staffAccess:list"));
      await page.getByRole("heading", { name: "Something went wrong", exact: true }).waitFor();
      await same();
      await capture(page, "staff-code-read-failed");
      // The list answers again, as a reconnect delivers it: still the same code, name and state.
      await page.evaluate(() => { window.invitationTest.recover("staffAccess:list"); window.invitationTest.release("staffAccess:list"); });
      await page.getByRole("heading", { name: "Something went wrong", exact: true }).waitFor({ state: "detached" });
      await same();
      // A second code replaces it, under its own name only.
      await page.getByLabel("Their name").fill("Alex Staff");
      await page.getByRole("button", { name: "Create code", exact: true }).click();
      await handoff.getByText("STFF-7K2M-9QXR-4TVW-8ZPR", { exact: true }).waitFor();
      expect(await handoff.count()).toBe(1);
      expect(await handoff.getByText("For Alex Staff", { exact: true }).count()).toBe(1);
      expect(await page.getByText("STFF-7K2M-9QXR-4TVW-8ZPN", { exact: true }).count()).toBe(0);
    } finally { await page.close(); }
  });

  it("keeps the previous staff code, under its own name, while another is created and when that attempt fails", async () => {
    const page = await open("page=staff");
    try {
      await status(page, "Page 1 · 25 invitations on this page · More available.");
      await page.getByLabel("Their name").fill("Jamie Staff");
      await page.getByRole("button", { name: "Create code", exact: true }).click();
      const handoff = page.locator(".invitation-handoff");
      await handoff.getByText("STFF-7K2M-9QXR-4TVW-8ZPN", { exact: true }).waitFor();
      const kept = async () => {
        expect(await handoff.count()).toBe(1);
        expect(await handoff.getByText("STFF-7K2M-9QXR-4TVW-8ZPN", { exact: true }).count()).toBe(1);
        expect(await handoff.getByText("For Jamie Staff", { exact: true }).count()).toBe(1);
      };
      // A second attempt is on its way: the first code, still valid, stays.
      await page.evaluate(() => window.invitationTest.holdCreate());
      await page.getByLabel("Their name").fill("Alex Staff");
      await page.getByRole("button", { name: "Create code", exact: true }).click();
      await page.getByRole("button", { name: "Create code", exact: true }).isDisabled();
      await kept();
      // It fails: still the first code, under its own name, with the failure said plainly.
      await page.evaluate(() => window.invitationTest.finishCreate(true));
      await page.getByText("No answer from the server. Reload to see whether it was applied.", { exact: true }).waitFor();
      await kept();
      await capture(page, "staff-code-kept-after-failed-attempt");
      // Only a creation that succeeds replaces it.
      await page.getByRole("button", { name: "Create code", exact: true }).click();
      await handoff.getByText("STFF-7K2M-9QXR-4TVW-8ZPR", { exact: true }).waitFor();
      expect(await handoff.count()).toBe(1);
      expect(await handoff.getByText("For Alex Staff", { exact: true }).count()).toBe(1);
      expect(await page.getByText("STFF-7K2M-9QXR-4TVW-8ZPN", { exact: true }).count()).toBe(0);
    } finally { await page.close(); }
  });

  it("offers the staff invite form only once staff access is confirmed, and drops a shown code when access is refused", async () => {
    const page = await open("page=staff&hold=staffAccess:list");
    try {
      await page.getByRole("heading", { name: "Loading…", exact: true }).waitFor();
      expect(await page.getByRole("button", { name: "Create code", exact: true }).count()).toBe(0);
      await page.evaluate(() => window.invitationTest.release("staffAccess:list"));
      await page.getByLabel("Their name").fill("Jamie Staff");
      await page.getByRole("button", { name: "Create code", exact: true }).click();
      await page.locator(".invitation-handoff").waitFor();
      await page.evaluate(() => window.invitationTest.deny());
      await page.getByRole("heading", { name: "Staff access needed", exact: true }).waitFor();
      expect(await page.locator(".invitation-handoff").count()).toBe(0);
      expect(await page.getByRole("button", { name: "Create code", exact: true }).count()).toBe(0);
    } finally { await page.close(); }
  });

  it("reaches and revokes the 101st staff invitation, finds one by name beyond the first page, and keeps a new code", async () => {
    const page = await open("page=staff");
    try {
      await status(page, "Page 1 · 25 invitations on this page · More available.");
      const target = await page.evaluate(() => window.invitationTest.nth("staff", 101));
      await nextPages(page, 4);
      const row = rowOf(page, target.displayName!);
      await row.getByRole("button", { name: "Revoke invitation", exact: true }).click();
      await row.getByText("Revoked", { exact: true }).waitFor();
      await capture(page, "staff-101st-revoked");
      await page.getByRole("searchbox", { name: "Search staff invitations by name", exact: true }).fill("quinn");
      await page.getByRole("searchbox", { name: "Search staff invitations by name", exact: true }).press("Enter");
      await status(page, "Page 1 · 1 match on this page · No more matches returned.");
      expect(await rowOf(page, "Quinn Harbor").count()).toBe(1);
      await capture(page, "staff-name-found");
      // A new code stays through a search change and paging.
      await page.getByLabel("Their name").fill("Jordan Example");
      await page.getByRole("button", { name: "Create code", exact: true }).click();
      const code = page.locator(".code-display");
      await code.waitFor();
      const shown = await code.innerText();
      await page.getByRole("button", { name: "Show all staff invitations", exact: true }).click();
      await nextPages(page, 1);
      expect(await code.innerText()).toBe(shown);
      expect(await page.evaluate(() => window.invitationTest.mismatches)).toEqual([]);
    } finally { await page.close(); }
  });
});
