import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
const harness = `
import React from 'react';import{createRoot}from'react-dom/client';import{AttendancePage}from'/src/staff/EnrollmentPages.tsx';import{installStyles}from'/src/styles.ts';installStyles();
const runs=Array.from({length:71},(_,i)=>({runId:'fictional-'+i,routeVersionId:i===44||i===45?'old-riverside':i===46?'riverside-parallel':'other-route',deviceId:i===44?'retired-bus':'other-bus',busLabelAtAcceptance:i===44?'Bus 19':undefined,direction:i===44||i===45?'from_school':'to_school',routeLabel:'Example route '+i,busLabel:'Example bus',state:i%2?'cancelled':'completed',startedAtMs:Date.UTC(2026,10,30)-i*86400000,endedAtMs:Date.UTC(2026,10,30)-i*86400000+3600000,assignedCount:12,boardedCount:10,expectedRosterAvailable:i!==0,serviceDate:i===1?undefined:new Date(Date.UTC(2026,10,30)-i*86400000).toISOString().slice(0,10),receivedAtMs:Date.UTC(2026,11,1)-i*86400000}));
let late;window.tripProbe={late(){late?.({schemaVersion:1,status:'ready',serverNowMs:Date.now(),runs:[{...runs[0],routeLabel:'Old trip answer'}],nextCursor:null});}};
const source={watch(name,args,value,error){
if(name==='students:page'){
 const students=[{studentId:'child-a',displayName:'Alex Example',assignments:[]},{studentId:'child-b',displayName:'Alex Example',assignments:[]}];
 const matches=students.filter(student=>!args.text||student.displayName.toLowerCase().includes(args.text.toLowerCase()));
 value({schemaVersion:1,status:'ready',serverNowMs:1,students:matches,nextCursor:null});return()=>{};
}
if(name==='checkIns:tripRouteChoices'){
 const versions=[...Array.from({length:12},(_,i)=>({routeVersionId:'option-'+i,label:'Other route '+i,versionNumber:2})),
  ...['old-riverside','riverside-parallel'].map(routeVersionId=>({routeVersionId,label:'Old Riverside',direction:'from_school',versionNumber:1,terminalStopLabel:'Oak & Pine'}))];
 const matches=versions.filter(version=>!args.text||version.label.toLowerCase().includes(args.text.toLowerCase()));
 const offset=Number(args.cursor||0);
 value({schemaVersion:1,status:'ready',serverNowMs:1,versions:matches.slice(offset,offset+10),nextCursor:offset+10<matches.length?String(offset+10):null});
 return()=>{};
}
if(name==='checkIns:tripBusChoices'){
 const names=[{label:'Bus 19'},{label:'Bus 2'}].filter(bus=>!args.text||bus.label.toLowerCase().includes(args.text.toLowerCase()));
 value({schemaVersion:1,status:'ready',serverNowMs:1,names,nextCursor:null});
 return()=>{};
}
if(name==='fleet:pageDevices'){
 const devices=[{deviceId:'other-bus',label:'Van Pi',busLabel:'Bus 2',revoked:false},{deviceId:'retired-bus',label:'Spare Pi',busLabel:'Bus 19',revoked:true}];
 const matches=devices.filter(device=>!args.text||device[args.field||'label'].toLowerCase().includes(args.text.toLowerCase()));
 value({schemaVersion:1,status:'ready',serverNowMs:1,devices:matches,nextCursor:null});
 return()=>{};
}
if(name==='checkIns:recentRuns')value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),runs:runs.slice(0,30)});else if(name==='checkIns:tripPage'){
if(args.state==='active'){late=value;return()=>{};}if(args.state==='scheduled'){value({schemaVersion:1,status:'access_unavailable',reason:'not_permitted'});return()=>{};}
if(location.search.includes('empty=1')){value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),runs:[],nextCursor:null});return()=>{};}
if(location.search.includes('failure=1')){error(Error('fictional outage'));return()=>{};}
const dated=args.order==='service'||args.fromServiceDate||args.throughServiceDate;
const rows=runs.filter(r=>(!args.state||r.state===args.state)&&(!args.routeVersionId||r.routeVersionId===args.routeVersionId)&&(!args.deviceId||r.deviceId===args.deviceId)&&(!args.busLabelAtAcceptance||r.busLabelAtAcceptance===args.busLabelAtAcceptance)&&(!dated||(r.serviceDate&&r.serviceDate>=(args.fromServiceDate||'0001-01-01')&&r.serviceDate<=(args.throughServiceDate||'9999-12-31'))));const n=Number(args.cursor||0);value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),runs:args.studentId ? rows.slice(n,n+10).flatMap(row=>{
 const id=Number(row.runId.slice('fictional-'.length));
 const status=({12:'not_boarded',22:'boarded'})[id];
 if(args.studentId!=='child-a'||!status||args.recordContext&&args.recordContext!=='recorded_'+status)return [];
 return [{...row,studentAttendance:{roster:{studentDisplayName:'Alex Example',stopLabel:'Captured Stop'},
  checkIn:{checkInId:'fictional-record-'+id,status,source:'staff_correction',recordedAtMs:1,receivedAtMs:2}}}];
}) : rows.slice(n,n+10),nextCursor:location.search.includes('cursor=missing')?undefined:location.search.includes('cursor=same')?(args.cursor||'10'):location.search.includes('cursor=cycle')?(args.cursor==='20'?'10':String(n+10)):n+10<rows.length?String(n+10):null});}return()=>{};},mutate:async()=>{throw Error('Unexpected write');},act:async()=>{throw Error('Unexpected write');}};
createRoot(document.getElementById('root')).render(<main className="shell"><AttendancePage source={source}/></main>);`;
describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("bounded staff trip history", () => {
 let server:ViteDevServer,browser:Browser,url:string;
 beforeAll(async()=>{server=await createServer({cacheDir:'node_modules/.vite-trip-history',optimizeDeps:{noDiscovery:true,include:['react','react-dom/client','react/jsx-dev-runtime']},server:{host:'127.0.0.1',port:0},plugins:[{name:'trip-history',resolveId:id=>id==='/trip-test.tsx'?id:undefined,load:id=>id==='/trip-test.tsx'?harness:undefined,configureServer(vite){vite.middlewares.use(async(req,res,next)=>{if(!req.url?.startsWith('/trip-test?'))return next();res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,'<div id="root"></div><script type="module" src="/trip-test.tsx"></script>'));});}}]});await server.listen();url=server.resolvedUrls!.local[0]!;browser=await chromium.launch({headless:true});});
 afterAll(async()=>{await browser?.close();await server?.close();});
 it("keeps trip status words on one line with the student column visible", async () => {
   const page = await browser.newPage({ viewport: { width: 1280, height: 844 } });
   try {
     await page.goto(url + "?fixture=staff#/staff/attendance");
     await page.getByRole("button", { name: "Choose student", exact: true }).press("Enter");
     await page.getByRole("button", { name: /Sam Example · Ref/ }).press("Enter");
     await page.getByRole("columnheader", { name: "Selected student" }).waitFor();
     const badge = page.locator('tbody td[data-label="State"] .badge').first();
     await badge.waitFor();
     const lines = await badge.evaluate(element => {
       const text = document.createRange();
       text.selectNodeContents(element);
       return text.getClientRects().length;
     });
     expect(lines).toBe(1);
     expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
   } finally {
     await page.close();
   }
 });
 it("finds an exact student record across empty bounded pages and keeps the filter", async () => {
   const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
   page.setDefaultTimeout(3500);
   try {
     await page.goto(url + "trip-test?mounted=1");
     await page.getByRole("button", { name: "Choose student", exact: true }).press("Enter");
     await page.getByLabel("Student name", { exact: true }).fill("Alex Example");
     await page.getByRole("button", { name: "Search students", exact: true }).press("Enter");
     await page.getByRole("button", { name: "Alex Example · Ref child-a", exact: true }).press("Enter");
     const applied = page.getByRole("button", { name: "Student: Alex Example · Ref child-a", exact: true });
     expect(await applied.evaluate(element => element === document.activeElement)).toBe(true);
     await page.getByText("No matches on this page. Older trips are available.", { exact: true }).waitFor();
     const older = page.getByRole("button", { name: "Older trips", exact: true }).and(page.locator(":enabled"));
     await older.press("Enter");
     await page.getByRole("link", { name: "Example route 12", exact: true }).waitFor();
     await page.getByLabel("Student record", { exact: true }).selectOption("recorded_boarded");
     expect(await page.getByRole("button", { name: "Newer trips", exact: true }).isDisabled()).toBe(true);
     await older.press("Enter");
     await page.getByText("No matches on this page. Older trips are available.", { exact: true }).waitFor();
     await older.press("Enter");
     await page.getByRole("link", { name: "Example route 22", exact: true }).waitFor();
     const record = page.locator('td[data-label="Selected student"]');
     expect(await record.innerText()).toContain("Captured Stop");
     expect(await record.innerText()).toContain("Staff correction");
     expect(await page.getByLabel("Student record", { exact: true }).inputValue()).toBe("recorded_boarded");
     expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
     await page.getByRole("button", { name: "Clear student", exact: true }).press("Enter");
     await page.getByRole("link", { name: "Example route 0", exact: true }).waitFor();
     expect(await page.getByLabel("Student record", { exact: true }).count()).toBe(0);
   } finally {
     await page.close();
   }
 });
 it('reaches all 71 trips beyond latest 30 with exact links',async()=>{const p=await browser.newPage();p.setDefaultTimeout(2000);try{await p.goto(url+'trip-test?mounted=1');const seen=new Set<string>();for(let n=0;n<8;n++){await p.getByRole('link',{name:'Example route '+n*10,exact:true}).waitFor();for(const a of await p.locator('tbody a').all()){const label=(await a.textContent())!;expect(seen.has(label)).toBe(false);seen.add(label);expect(await a.getAttribute('href')).toBe('#/staff/attendance/fictional-'+label.replace('Example route ',''));}if(n<7)await p.getByRole('button',{name:'Older trips',exact:true}).and(p.locator(':enabled')).press('Enter');}expect(seen.size).toBe(71);expect(await p.getByRole('button',{name:'Older trips',exact:true}).isDisabled()).toBe(true);await p.getByRole('button',{name:'Newest trips',exact:true}).and(p.locator(':enabled')).press('Enter');await p.getByRole('link',{name:'Example route 0',exact:true}).waitFor();expect(await p.getByText('10 recorded · expected count unavailable',{exact:true}).count()).toBe(1);}finally{await p.close();}});
 it('resets state pages, fences late callbacks and removes denied rows',async()=>{const p=await browser.newPage();p.setDefaultTimeout(2000);try{await p.goto(url+'trip-test?mounted=1');await p.getByRole('button',{name:'Older trips',exact:true}).and(p.locator(':enabled')).press('Enter');await p.getByRole('link',{name:'Example route 10',exact:true}).waitFor();await p.getByLabel('Trip state',{exact:true}).selectOption('active');await p.getByRole('heading',{name:'Loading…',exact:true}).waitFor();await p.getByLabel('Trip state',{exact:true}).selectOption('cancelled');await p.getByRole('link',{name:'Example route 1',exact:true}).waitFor();await p.evaluate(()=>(window as unknown as {tripProbe:{late():void}}).tripProbe.late());expect(await p.getByText('Old trip answer',{exact:true}).count()).toBe(0);expect(await p.getByRole('button',{name:'Newer trips',exact:true}).isDisabled()).toBe(true);expect(await p.getByRole('link',{name:'Example route 0',exact:true}).count()).toBe(0);await p.getByLabel('Trip state',{exact:true}).selectOption('scheduled');await p.getByRole('heading',{name:'Staff access needed',exact:true}).waitFor();expect(await p.locator('tbody tr').count()).toBe(0);}finally{await p.close();}});
 for(const mode of ['missing','same','cycle'])it('rejects '+mode+' continuation instead of looping or losing history',async()=>{
 const p=await browser.newPage();p.setDefaultTimeout(2000);try{
 await p.goto(url+'trip-test?cursor='+mode);
 if(mode!=='missing')await p.getByRole('button',{name:'Older trips',exact:true}).and(p.locator(':enabled')).press('Enter');
 if(mode==='cycle')await p.getByRole('button',{name:'Older trips',exact:true}).and(p.locator(':enabled')).press('Enter');
 await p.getByRole('heading',{name:'Something went wrong',exact:true}).waitFor();
 expect(await p.locator('tbody tr').count()).toBe(0);
 expect(await p.getByRole('button',{name:'Older trips',exact:true}).isDisabled()).toBe(true);
 }finally{await p.close();}});
 it('returning to All states starts at the newest trip instead of reviving old cursors',async()=>{
 const p=await browser.newPage();p.setDefaultTimeout(2000);try{
 await p.goto(url+'trip-test?mounted=1');
 await p.getByRole('button',{name:'Older trips',exact:true}).and(p.locator(':enabled')).press('Enter');
 await p.getByRole('button',{name:'Older trips',exact:true}).and(p.locator(':enabled')).press('Enter');
 await p.getByRole('link',{name:'Example route 20',exact:true}).waitFor();
 await p.getByLabel('Trip state',{exact:true}).selectOption('cancelled');
 await p.getByRole('link',{name:'Example route 1',exact:true}).waitFor();
 await p.getByLabel('Trip state',{exact:true}).selectOption('');
 await p.getByRole('link',{name:'Example route 0',exact:true}).waitFor();
 expect(await p.getByRole('button',{name:'Newer trips',exact:true}).isDisabled()).toBe(true);
 }finally{await p.close();}});
 for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) it(`school-day filters fit and paginate at ${width} ${colorScheme}`, async () => {
   const p = await browser.newPage({ viewport: { width, height: 844 }, colorScheme });
   p.setDefaultTimeout(3000);
   try {
     await p.goto(url + "trip-test?mounted=1");
     await p.getByLabel("From school date").fill("2026-11-02");
     await p.getByLabel("Through school date").fill("2026-11-20");
     await p.getByRole("button", { name: "Find trips", exact: true }).press("Enter");
     await p.getByRole("link", { name: "Example route 10", exact: true }).waitFor();
     expect(await p.locator('tbody td[data-label="Server receipt"]').first().textContent()).not.toBe("—");
     expect(await p.getByLabel("Order").inputValue()).toBe("service");
     expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
     if (process.env.TRIP_SCREENSHOTS) {
       mkdirSync(process.env.TRIP_SCREENSHOTS, { recursive: true });
       await p.screenshot({ path: join(process.env.TRIP_SCREENSHOTS, `service-dates-${width}-${colorScheme}.png`), fullPage: true });
     }
     await p.getByRole("button", { name: "Older trips", exact: true }).and(p.locator(":enabled")).press("Enter");
     await p.getByRole("link", { name: "Example route 20", exact: true }).waitFor();
     expect(await p.getByLabel("Through school date").inputValue()).toBe("2026-11-20");
     await p.getByLabel("Order").selectOption("receipt");
     await p.getByRole("link", { name: "Example route 10", exact: true }).waitFor();
     await p.getByRole("button", { name: "Clear dates", exact: true }).press("Enter");
     await p.getByRole("link", { name: "Example route 1", exact: true }).waitFor();
     expect(await p.getByText("Not recorded", { exact: true }).count()).toBe(1);
   } finally { await p.close(); }
 });
 for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) it(`finds a historical route and retired bus at ${width} ${colorScheme}`, async () => {
   const p = await browser.newPage({ viewport: { width, height: 844 }, colorScheme });
   p.setDefaultTimeout(3000);
   const capture = async (state: string) => {
     expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
     if (process.env.TRIP_SCREENSHOTS) {
       mkdirSync(process.env.TRIP_SCREENSHOTS, { recursive: true });
       await p.screenshot({ path: join(process.env.TRIP_SCREENSHOTS, `trip-context-${state}-${width}-${colorScheme}.png`), fullPage: true });
     }
   };
   try {
     await p.goto(url + "trip-test?mounted=1");
     await p.getByRole("button", { name: "Older trips", exact: true }).and(p.locator(":enabled")).press("Enter");
     await p.getByRole("link", { name: "Example route 10", exact: true }).waitFor();
     await p.getByRole("button", { name: "Choose route version" }).press("Enter");
     const label = "Old Riverside · From school · Version 1 · Ends at Oak & Pine";
     const route = p.getByRole("button", { name: `${label} · Ref old-riverside`, exact: true });
     expect(await route.count()).toBe(0);
     await p.getByLabel("Route name").fill("Old Riverside");
     await p.getByRole("button", { name: "Search routes" }).press("Enter");
     await route.waitFor();
     await capture("route-search");
     await route.press("Enter");
     const applied = p.getByRole("button", { name: `Route version: ${label} · Ref old-riverside`, exact: true });
     expect(await applied.evaluate(el => el === document.activeElement)).toBe(true);
     await p.getByRole("link", { name: "Example route 45", exact: true }).waitFor();
     expect(await p.getByRole("button", { name: "Newer trips", exact: true }).isDisabled()).toBe(true);
     await p.getByRole("button", { name: "Choose bus", exact: true }).press("Enter");
     await p.getByLabel("Recorded bus name").fill("Bus 19");
     await p.getByRole("button", { name: "Search buses" }).press("Enter");
     const bus = p.getByRole("button", { name: "Bus 19", exact: true });
     await bus.waitFor();
     await capture("bus-search");
     await bus.press("Enter");
     await p.getByRole("link", { name: "Example route 44", exact: true }).waitFor();
     expect(await p.locator("tbody a").allTextContents()).toEqual(["Example route 44"]);
     expect(await p.locator("tbody").getByText("Bus 19", { exact: true }).count()).toBe(1);
     await capture("combined");
     await p.getByRole("button", { name: "Clear bus", exact: true }).press("Enter");
     await p.getByRole("link", { name: "Example route 45", exact: true }).waitFor();
     await applied.press("Enter");
     await p.getByLabel("Route name").fill("Old Riverside");
     await p.getByRole("button", { name: "Search routes" }).press("Enter");
     await p.getByRole("button", { name: `${label} · Ref riverside-parallel`, exact: true }).press("Enter");
     await p.getByRole("button", { name: `Route version: ${label} · Ref riverside-parallel`, exact: true }).waitFor();
     await p.getByRole("link", { name: "Example route 46", exact: true }).waitFor();
     expect(await p.locator("tbody a").allTextContents()).toEqual(["Example route 46"]);
     await p.getByLabel("Trip state", { exact: true }).selectOption("scheduled");
     await p.getByRole("heading", { name: "Staff access needed", exact: true }).waitFor();
     expect(await p.getByText(/Old Riverside/).count()).toBe(0);
   } finally { await p.close(); }
 });
 for(const width of [390,1280])for(const colorScheme of ['light','dark'] as const)it('states '+width+' '+colorScheme,async()=>{const p=await browser.newPage({viewport:{width,height:844},colorScheme});p.setDefaultTimeout(2000);const capture=async(state:string)=>{expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);if(process.env.TRIP_SCREENSHOTS){mkdirSync(process.env.TRIP_SCREENSHOTS,{recursive:true});await p.screenshot({path:join(process.env.TRIP_SCREENSHOTS,`${state}-${width}-${colorScheme}.png`),fullPage:true});}};try{await p.goto(url+'trip-test?mounted=1');await p.getByRole('link',{name:'Example route 0',exact:true}).waitFor();await capture('history');await p.getByRole('button',{name:'Older trips',exact:true}).and(p.locator(':enabled')).press('Enter');await p.getByRole('link',{name:'Example route 10',exact:true}).waitFor();await capture('older');await p.getByLabel('Trip state',{exact:true}).selectOption('cancelled');await p.getByRole('link',{name:'Example route 1',exact:true}).waitFor();await capture('filtered');await p.getByLabel('Trip state',{exact:true}).selectOption('active');await p.getByRole('heading',{name:'Loading…',exact:true}).waitFor();await capture('loading');await p.getByLabel('Trip state',{exact:true}).selectOption('scheduled');await p.getByRole('heading',{name:'Staff access needed',exact:true}).waitFor();await capture('denied');await p.goto(url+'trip-test?empty=1');await p.getByText('No matching trips.',{exact:true}).waitFor();await capture('empty');await p.goto(url+'trip-test?failure=1');await p.getByRole('heading',{name:'Something went wrong',exact:true}).waitFor();await capture('failed');}finally{await p.close();}});
});
