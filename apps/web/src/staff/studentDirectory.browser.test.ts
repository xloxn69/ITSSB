import { studentRecordReference } from "@itssb/contracts";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
const harness = `
import React from 'react';import{createRoot}from'react-dom/client';import{StudentsPage}from'/src/staff/EnrollmentPages.tsx';import{installStyles}from'/src/styles.ts';installStyles();
const students=Array.from({length:501},(_,i)=>({studentId:'fictional-'+i,displayName:'Example Student '+String(i).padStart(3,'0'),hasOwnAccount:false,assignments:[],guardians:[]}));
let late;window.directoryProbe={emitLate(){late?.({schemaVersion:1,status:'ready',serverNowMs:Date.now(),students:[{...students[0],displayName:'Outdated search answer'}],nextCursor:null});}};
const source={serverTime:async()=>Date.now(),watch(name,args,value,error){
 if(name==='students:list')value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),students:students.slice(0,500)});
 else if(name==='students:page'){if(args.text==='Late'){late=value;return()=>{};}if(args.text==='Denied'){value({schemaVersion:1,status:'access_unavailable',reason:'not_permitted'});return()=>{};}if(args.text==='Offline'){error(Error('fictional unavailable service'));return()=>{};}const filtered=args.text?students.filter(s=>s.displayName.toLowerCase().includes(args.text.toLowerCase())):students;const offset=Number(args.cursor||0);value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),students:filtered.slice(offset,offset+25),nextCursor:offset+25<filtered.length?String(offset+25):null});}
 else value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),routes:[]});return()=>{};},mutate:async()=>{throw Error('Unexpected write');},act:async()=>{throw Error('Unexpected write');}};
createRoot(document.getElementById('root')).render(<main className="shell"><StudentsPage source={source} commands={new Map()}/></main>);`;
describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("mounted school student directory", () => {
 let server: ViteDevServer;let browser: Browser;let url:string;
 beforeAll(async()=>{server=await createServer({cacheDir:"node_modules/.vite-student-directory",server:{host:"127.0.0.1",port:0},plugins:[{name:"student-directory-test",resolveId:id=>id==="/directory-test.tsx"?id:undefined,load:id=>id==="/directory-test.tsx"?harness:undefined,configureServer(vite){vite.middlewares.use(async(req,res,next)=>{if(!req.url?.startsWith('/directory-test?'))return next();res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,'<div id="root"></div><script type="module" src="/directory-test.tsx"></script>'));});}}]});await server.listen();url=server.resolvedUrls!.local[0]!;browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});},30_000);
 afterAll(async()=>{await browser?.close();await server?.close();});
 it("reaches the child beyond the old 500-record cap through bounded pages",async()=>{
  const page=await browser.newPage();page.setDefaultTimeout(3000);
  try{await page.goto(url+'directory-test?mounted=1');await page.getByRole('heading',{name:'Example Student 000',exact:true}).waitFor();
   for(let i=1;i<=20;i++){await page.getByRole('button',{name:'Next page',exact:true}).click();await page.getByRole('heading',{name:'Example Student '+String(i*25).padStart(3,'0'),exact:true}).waitFor();}
   expect(await page.getByRole('button',{name:'Next page',exact:true}).isDisabled()).toBe(true);
   expect(await page.getByText(/1 record on this page/).count()).toBe(1);
   await page.getByRole('button',{name:'Previous page',exact:true}).click();await page.getByRole('heading',{name:'Example Student 475',exact:true}).waitFor();
  }finally{await page.close();}
 });
 it("shows each record's reference and full record ID, as invitation lists do",async()=>{
  const page=await browser.newPage();page.setDefaultTimeout(3000);
  try{await page.goto(url+'directory-test?mounted=1');await page.getByRole('textbox',{name:'Student name',exact:true}).fill('Student 500');await page.getByRole('button',{name:'Search students',exact:true}).click();await page.getByRole('heading',{name:'Example Student 500',exact:true}).waitFor();
   const reference=page.getByText('Record '+studentRecordReference('fictional-500')+' (full ID fictional-500)',{exact:true});await reference.waitFor();
   expect(await reference.count()).toBe(1);
  }finally{await page.close();}
 });
 it("searches the whole directory and resets the cursor on a changed search",async()=>{
  const page=await browser.newPage();page.setDefaultTimeout(3000);
  try{await page.goto(url+'directory-test?mounted=1');await page.getByRole('button',{name:'Next page',exact:true}).click();await page.getByRole('heading',{name:'Example Student 025',exact:true}).waitFor();
   await page.getByRole('textbox',{name:'Student name',exact:true}).fill('Student 500');await page.getByRole('button',{name:'Search students',exact:true}).click();await page.getByRole('heading',{name:'Example Student 500',exact:true}).waitFor();
   expect(await page.getByRole('button',{name:'Previous page',exact:true}).isDisabled()).toBe(true);
  }finally{await page.close();}
 });
 it("fences a delayed previous search after the active filter changes",async()=>{
  const page=await browser.newPage();page.setDefaultTimeout(3000);
  try{await page.goto(url+'directory-test?mounted=1');
   await page.getByRole('textbox',{name:'Student name',exact:true}).fill('Late');await page.getByRole('button',{name:'Search students',exact:true}).click();
   await page.getByRole('heading',{name:'Loading…',exact:true}).waitFor();
   await page.getByRole('textbox',{name:'Student name',exact:true}).fill('Student 500');await page.getByRole('button',{name:'Search students',exact:true}).click();
   await page.getByRole('heading',{name:'Example Student 500',exact:true}).waitFor();
   await page.evaluate(()=>{(window as unknown as {directoryProbe:{emitLate():void}}).directoryProbe.emitLate();});
   expect(await page.getByRole('heading',{name:'Outdated search answer',exact:true}).count()).toBe(0);
   expect(await page.getByRole('heading',{name:'Example Student 500',exact:true}).count()).toBe(1);
  }finally{await page.close();}
 });
 for(const width of [390,1280])for(const colorScheme of ['light','dark'] as const)it(`shows directory states without horizontal overflow ${width} ${colorScheme}`,async()=>{
  const page=await browser.newPage({viewport:{width,height:844},colorScheme});page.setDefaultTimeout(3000);
  const capture=async(name:string)=>{
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   if(process.env.DIRECTORY_SCREENSHOTS){mkdirSync(process.env.DIRECTORY_SCREENSHOTS,{recursive:true});await page.screenshot({path:join(process.env.DIRECTORY_SCREENSHOTS,`${name}-${width}-${colorScheme}.png`)});}
  };
  try{await page.goto(url+'directory-test?mounted=1');await page.getByRole('heading',{name:'Example Student 000',exact:true}).waitFor();await capture('directory');
   for(const [text,heading,state] of [['Student 500','Example Student 500','matched'],['No match','No matching students. Try another name or choose All students.','empty'],['Late','Loading…','loading'],['Denied','Staff access needed','denied'],['Offline','Something went wrong','failed']]){
    await page.getByRole('textbox',{name:'Student name',exact:true}).fill(text!);await page.getByRole('button',{name:'Search students',exact:true}).click();
    if(state==='empty')await page.getByText(heading!,{exact:true}).waitFor();else await page.getByRole('heading',{name:heading!,exact:true}).waitFor();await capture(state!);
   }
  }finally{await page.close();}
 });

});
