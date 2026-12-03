import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
const harness = `
import React from 'react';import{createRoot}from'react-dom/client';import{EnrollmentPage,GuardianLinksPage}from'/src/staff/EnrollmentPages.tsx';import{installStyles}from'/src/styles.ts';installStyles();
const kind=new URLSearchParams(location.search).get('kind')||'enrollment';
const rows=Array.from({length:216},(_,i)=>({enrollmentRequestId:'enroll-'+i,linkRequestId:'link-'+i,studentId:'student-'+i,studentName:'Child Example '+i,studentDisplayName:'Child Example '+i,guardianName:'Guardian Example '+i,relationship:'guardian',routeId:i%2?'route-b':'route-a',routeLabel:i%2?'Afternoon Example':'Morning Example',direction:'to_school',address:'Fictional school address',note:null,requestedStopId:null,requestedStopLabel:null,eligibleStops:[],status:'pending',submittedAtMs:Date.UTC(2026,10,30)-i*86400000,decidedAtMs:null,reviewerName:null,decisionReason:null,assignmentId:null}));
const decided=['approved','rejected'].flatMap(status=>Array.from({length:57},(_,i)=>({...rows[i],enrollmentRequestId:status+'-enroll-'+i,linkRequestId:status+'-link-'+i,studentName:status+' Example '+i,studentDisplayName:status+' Example '+i,status,decidedAtMs:Date.UTC(2026,10,30),reviewerName:'Riley Office'})));
let old,current,fail=location.search.includes('failure=1');window.requestProbe={late(){old?.({schemaVersion:1,status:'ready',serverNowMs:1,requests:[{...rows[0],studentName:'Wrong old child',studentDisplayName:'Wrong old child'}],nextCursor:null});},deny(){current?.({schemaVersion:1,status:'access_unavailable',reason:'not_permitted'});},recover(){fail=false;}};
const source={watch(name,args,value,error){if(name==='routes:page'){value({schemaVersion:1,status:'ready',serverNowMs:1,nextCursor:null,routes:[{routeId:'route-a',label:'Morning Example',direction:'to_school'},{routeId:'route-b',label:'Afternoon Example',direction:'from_school'}]});return()=>{};}
if(name.endsWith(':listRequests')){value({schemaVersion:1,status:'ready',serverNowMs:1,requests:[...rows.slice(0,200),...decided.filter(r=>r.status==='approved').slice(0,50),...decided.filter(r=>r.status==='rejected').slice(0,50)]});return()=>{};}
if(name.endsWith(':pageRequests')){old=current;current=value;if(location.search.includes('loading=1'))return()=>{};if(fail){error(Error('fictional outage'));return()=>{};}if(location.search.includes('denied=1')){window.requestProbe.deny();return()=>{};}
const matched=[...rows,...decided].filter(r=>r.status===(args.status||'pending')&&(!args.routeId||r.routeId===args.routeId)&&(!args.fromDate||r.submittedAtMs>=Date.parse(args.fromDate+'T00:00:00Z'))&&(!args.throughDate||r.submittedAtMs<Date.parse(args.throughDate+'T00:00:00Z')+86400000));const offset=Number(args.cursor||0);const mode=new URLSearchParams(location.search).get('cursor');value({schemaVersion:1,status:'ready',serverNowMs:1,requests:location.search.includes('empty=1')?[]:matched.slice(offset,offset+10),nextCursor:mode==='missing'?undefined:mode==='same'?(args.cursor||'10'):mode==='cycle'?(args.cursor==='20'?'10':String(offset+10)):location.search.includes('empty=1')?null:offset+10<matched.length?String(offset+10):null});}return()=>{};},mutate:async()=>{throw Error('Unexpected write');},act:async()=>{throw Error('Unexpected write');}};
createRoot(document.getElementById('root')).render(<main className="shell">{kind==='enrollment'?<EnrollmentPage source={source}/>:<GuardianLinksPage source={source}/>}</main>);`;

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("bounded request history", () => {
 let server:ViteDevServer,browser:Browser,url:string;
 beforeAll(async()=>{server=await createServer({cacheDir:'node_modules/.vite-request-history',server:{host:'127.0.0.1',port:0},plugins:[{name:'request-history',resolveId:id=>id==='/requests-test.tsx'?id:undefined,load:id=>id==='/requests-test.tsx'?harness:undefined,configureServer(vite){vite.middlewares.use(async(req,res,next)=>{if(!req.url?.startsWith('/requests-test?'))return next();res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,'<div id="root"></div><script type="module" src="/requests-test.tsx"></script>'));});}}]});await server.listen();url=server.resolvedUrls!.local[0]!;browser=await chromium.launch({headless:true});});
 afterAll(async()=>{await browser?.close();await server?.close();});
 for(const kind of ['enrollment','guardian']) {
  it(kind+' reaches pending beyond 200 and decisions beyond 50',async()=>{
   const p=await browser.newPage();p.setDefaultTimeout(1500);try{
    // The first load compiles the page; the 1.5 s limit is for interactions, not that.
    await p.goto(url+'requests-test?kind='+kind,{timeout:15000});
    for(let n=0;n<22;n++){await p.getByRole('heading',{name:kind==='enrollment'?`Child Example ${n*10}`:`Guardian access for Child Example ${n*10}`,exact:true}).waitFor();if(n<21)await p.getByRole('button',{name:'Older requests',exact:true}).click();}
    expect(await p.getByRole('button',{name:'Older requests',exact:true}).isDisabled()).toBe(true);
    for(const status of ['approved','rejected']){await p.getByLabel('Request status',{exact:true}).selectOption(status);await p.getByRole('button',{name:'Apply filters',exact:true}).click();for(let n=0;n<5;n++)await p.getByRole('button',{name:'Older requests',exact:true}).click();await p.getByText(status+' Example 56',{exact:kind==='enrollment'}).first().waitFor();expect(await p.getByRole('button',{name:'Older requests',exact:true}).isDisabled()).toBe(true);}
   }finally{await p.close();}
  },15000);
  it(kind+' resets filters, fences delayed answers and removes denied private rows',async()=>{
   const p=await browser.newPage();p.setDefaultTimeout(1500);try{
    await p.goto(url+'requests-test?kind='+kind);await p.getByRole('button',{name:'Older requests',exact:true}).click();
    await p.getByLabel('Request status',{exact:true}).selectOption('approved');await p.getByRole('button',{name:'Apply filters',exact:true}).click();
    await p.evaluate(()=>(window as unknown as {requestProbe:{late():void}}).requestProbe.late());expect(await p.getByText('Wrong old child',{exact:true}).count()).toBe(0);expect(await p.getByRole('button',{name:'Newer requests',exact:true}).isDisabled()).toBe(true);
    await p.getByRole('button',{name:'Clear filters',exact:true}).click();await p.getByText('Child Example 0',{exact:kind==='enrollment'}).first().waitFor();expect(await p.getByRole('button',{name:'Newer requests',exact:true}).isDisabled()).toBe(true);
    await p.evaluate(()=>(window as unknown as {requestProbe:{deny():void}}).requestProbe.deny());await p.getByRole('heading',{name:'Staff access needed',exact:true}).waitFor();expect(await p.locator('article').count()).toBe(0);
   }finally{await p.close();}
  });
  it(kind+' rejects reversed dates without changing applied scope',async()=>{
   const p=await browser.newPage();p.setDefaultTimeout(1500);try{
    await p.goto(url+'requests-test?kind='+kind);await p.getByRole('button',{name:'Older requests',exact:true}).click();
    await p.getByLabel('Submitted from (UTC)',{exact:true}).fill('2026-11-30');await p.getByLabel('Submitted through (UTC)',{exact:true}).fill('2026-11-29');
    await p.getByRole('button',{name:'Apply filters',exact:true}).click();await p.getByRole('alert').filter({hasText:'The end date must be on or after the start date.'}).waitFor();
    await p.getByText('Child Example 10',{exact:kind==='enrollment'}).first().waitFor();expect(await p.getByRole('button',{name:'Newer requests',exact:true}).isDisabled()).toBe(false);
   }finally{await p.close();}
  });
  for(const mode of ['missing','same','cycle'])it(kind+' rejects '+mode+' cursors',async()=>{
   const p=await browser.newPage();p.setDefaultTimeout(1500);try{await p.goto(url+`requests-test?kind=${kind}&cursor=${mode}`);if(mode!=='missing')await p.getByRole('button',{name:'Older requests',exact:true}).click();if(mode==='cycle')await p.getByRole('button',{name:'Older requests',exact:true}).click();await p.getByRole('heading',{name:'Something went wrong',exact:true}).waitFor();expect(await p.locator('article').count()).toBe(0);}finally{await p.close();}
  });
  it(kind+' filters inclusive UTC submission dates and recovers failed reads',async()=>{
   const p=await browser.newPage();p.setDefaultTimeout(1500);try{await p.goto(url+`requests-test?kind=${kind}&failure=1`);await p.getByRole('heading',{name:'Something went wrong',exact:true}).waitFor();await p.evaluate(()=>(window as unknown as {requestProbe:{recover():void}}).requestProbe.recover());await p.getByRole('button',{name:'Retry history',exact:true}).click();await p.getByLabel('Submitted from (UTC)',{exact:true}).fill('2026-11-30');await p.getByLabel('Submitted through (UTC)',{exact:true}).fill('2026-11-30');await p.getByRole('button',{name:'Apply filters',exact:true}).click();await p.getByText('1 requests on this page',{exact:false}).waitFor();expect(await p.locator('article').count()).toBe(1);}finally{await p.close();}
  });
 }
 it('enrollment applies route scope from the newest page',async()=>{
  const p=await browser.newPage();p.setDefaultTimeout(1500);try{
   await p.goto(url+'requests-test?kind=enrollment');await p.getByRole('button',{name:'Older requests',exact:true}).click();
   await p.getByRole('combobox',{name:'Route',exact:true}).selectOption('route-b');await p.getByRole('button',{name:'Apply filters',exact:true}).click();
   await p.getByRole('heading',{name:'Child Example 1',exact:true}).waitFor();expect(await p.getByRole('heading',{name:'Child Example 0',exact:true}).count()).toBe(0);
   expect(await p.locator('article').count()).toBe(10);expect(await p.getByRole('button',{name:'Newer requests',exact:true}).isDisabled()).toBe(true);
   await p.getByRole('button',{name:'Older requests',exact:true}).click();await p.getByRole('heading',{name:'Child Example 21',exact:true}).waitFor();
   await p.getByRole('button',{name:'Clear filters',exact:true}).click();await p.getByRole('heading',{name:'Child Example 0',exact:true}).waitFor();
  }finally{await p.close();}
 });
 for(const width of [390,1280])for(const colorScheme of ['light','dark'] as const)it(`states ${width} ${colorScheme}`,async()=>{
  const p=await browser.newPage({viewport:{width,height:844},colorScheme});p.setDefaultTimeout(1500);const capture=async(state:string)=>{expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);if(process.env.REQUEST_SCREENSHOTS){mkdirSync(process.env.REQUEST_SCREENSHOTS,{recursive:true});await p.screenshot({path:join(process.env.REQUEST_SCREENSHOTS,`${state}-${width}-${colorScheme}.png`),fullPage:true});}};
  try{for(const kind of ['enrollment','guardian']){await p.goto(url+'requests-test?kind='+kind);await p.getByRole('button',{name:'Older requests',exact:true}).waitFor();await capture(kind+'-waiting');await p.getByLabel('Request status',{exact:true}).selectOption('approved');await p.getByRole('button',{name:'Apply filters',exact:true}).click();await p.getByText('approved Example 0',{exact:kind==='enrollment'}).first().waitFor();await capture(kind+'-approved');await p.getByRole('button',{name:'Older requests',exact:true}).click();await p.getByText('approved Example 10',{exact:kind==='enrollment'}).first().waitFor();await capture(kind+'-older');for(const state of ['empty','loading','denied','failure']){await p.goto(url+`requests-test?kind=${kind}&${state}=1`);if(state==='empty')await p.getByText('No matching requests.',{exact:true}).waitFor();else await p.getByRole('heading',{name:state==='loading'?'Loading…':state==='denied'?'Staff access needed':'Something went wrong',exact:true}).waitFor();await capture(kind+'-'+state);}}}finally{await p.close();}
 },15000);
});
