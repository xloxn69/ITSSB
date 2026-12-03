import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Production staff pages, with fictional subscriptions and controlled lost acknowledgements.
const harness = `
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {StaffApp} from '/src/staff/StaffApp.tsx';
import {staffFixtureSource} from '/src/dev/staffFixtures.ts';
import {installStyles} from '/src/styles.ts';
installStyles();
const fixture = staffFixtureSource('staff');
const mode=new URLSearchParams(location.search).get('mode');
const calls=[];
let lost=true;
let writeAccess=true;
const source={...fixture,
 watch:(name,args,value,error)=>{
  if(name==='students:get' && mode?.startsWith('get-')){
   if(mode==='get-loading')return()=>{};
   if(mode==='get-failed'){error(Error('offline'));return()=>{};}
   value({schemaVersion:1,status:mode==='get-denied'?'access_unavailable':'not_found',reason:'not_permitted'});return()=>{};
  }
  if((name==='students:list'||name==='students:page') && mode==='capped')return fixture.watch(name,args,result=>value({...result,students:result.students.filter(s=>!s.studentId.startsWith('demo-student-'))}),error);
  if(name==='students:assignmentOptions') {
   if(mode==='loading')return()=>{};
   if(mode==='failed'){error(Error('offline'));return()=>{};}
   if(mode==='empty'){value({schemaVersion:1,status:'ready',serverNowMs:1000,routeVersionId:'fictional-version',stops:[]});return()=>{};}
  }
  return fixture.watch(name,args,value,error);
 }, mutate:async(name,args)=>{
 if(name.startsWith('students:')) {
  if(mode==='refused')return {schemaVersion:1,status:'refused',code:'route_changed',message:'The approved route changed. Review the current route and stop before starting a new request.'};
  calls.push({name,args:{...args}});
  if(!writeAccess)return {schemaVersion:1,status:'access_unavailable',reason:'not_permitted'};
  const answer=await fixture.mutate(name,args);
  if(lost) {lost=false; throw Error('acknowledgement lost');}
  return answer;
 }
 return fixture.mutate(name,args);
}};
const root=createRoot(document.getElementById('root'));
root.render(<main className="shell"><StaffApp source={source}/></main>);
window.studentTest={calls,setWriteAccess:value=>{writeAccess=value;},deny:()=>{source.watch=(_n,_a,value)=>{value({schemaVersion:1,status:'access_unavailable',reason:'not_permitted'});return()=>{};};}, unmount:async()=>{globalThis.IS_REACT_ACT_ENVIRONMENT=true;await act(()=>root.unmount());globalThis.IS_REACT_ACT_ENVIRONMENT=false;}};
`;

declare global { interface Window { studentTest: { calls: {name:string;args:Record<string,string>}[]; setWriteAccess(value:boolean):void; deny():void; unmount():Promise<void> } } }

async function openStaffSection(page: Page, name: string) {
  const navigation = page.getByRole("navigation", { name: "Staff sections", exact: true });
  if (!await navigation.isVisible()) await page.getByRole("button", { name: /^Sections/ }).click();
  await navigation.getByRole("link", { name, exact: true }).click();
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("school student records in the mounted staff surface", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname, server: {host:"127.0.0.1",port:0},
      plugins:[{name:"school-student-test",resolveId:id=>id==="/school-student-test.tsx"?id:undefined, load:id=>id==="/school-student-test.tsx"?harness:undefined,
        configureServer(vite){vite.middlewares.use(async(req,res,next)=>{if(!req.url?.startsWith('/school-student-test?'))return next();res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,'<div id="root"></div><script type="module" src="/school-student-test.tsx"></script>'));});}}] });
    await server.listen();url=server.resolvedUrls!.local[0]!;
    browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});
  },30_000);
  afterAll(async()=>{await browser?.close();await server?.close();});
  it("sets and clears a label from the mounted school student record", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await page.goto(url + "?fixture=staff#/staff/students/demo_student_001");
      await page.locator("summary").filter({ hasText: "Family display label" }).press("Enter");
      const label = page.getByRole("textbox", { name: "Family display label", exact: true });
      await label.fill("Sam A");
      const save = page.getByRole("button", { name: "Save family display label", exact: true });
      await save.press("Enter");
      await page.locator("summary").and(page.getByText("Family display label · Sam A", { exact: true })).waitFor();
      await label.fill("");
      await save.press("Enter");
      await page.locator("summary").and(page.getByText("Family display label", { exact: true })).waitFor();
      expect(await label.inputValue()).toBe("");
      expect(await page.getByRole("status").filter({ hasText: "Family display label saved." }).count()).toBe(1);
    } finally { await page.close(); }
  });

  it("reviews the old and new stops and retries the same change after a lost answer", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(4000);
    try {
      await page.goto(`${url}school-student-test?case=stop-change#/staff/students/demo_student_001`);
      const student = page.locator("article").filter({ has: page.getByRole("heading", { name: "Sam Example" }) });
      const morning = student.locator("div.stack").filter({ has: page.getByText(/^Route 17 Morning.*Oak & Pine/) })
        .filter({ has: page.getByRole("button", { name: "Change stop", exact: true }) }).last();
      await morning.getByRole("button", { name: "Change stop", exact: true }).press("Enter");
      await page.getByLabel("New approved stop").selectOption("fictional-library-stop");
      await page.getByRole("button", { name: "Review stop change" }).press("Enter");
      await page.getByText("Change from Oak & Pine to Library Corner?", { exact: true }).waitFor();
      expect(await page.evaluate(() => window.studentTest.calls)).toEqual([]);
      await page.getByRole("button", { name: "Confirm stop change" }).press("Enter");
      await page.getByRole("button", { name: "Retry same stop change" }).waitFor();
      await page.evaluate(() => { location.hash = "#/staff/routes"; });
      await page.getByRole("heading", { name: "Routes", exact: true }).waitFor();
      await page.evaluate(() => { location.hash = "#/staff/students/demo_student_001"; });
      await page.getByRole("button", { name: "Retry same stop change" }).press("Enter");
      await page.getByRole("status").filter({ hasText: "Stop change accepted" }).waitFor();
      expect(await student.getByText(/^Route 17 Morning.*Library Corner/).count()).toBe(1);
      const [first, second] = await page.evaluate(() => window.studentTest.calls);
      expect(first).toMatchObject({ name: "students:changeStop", args: {
        assignmentId: "demo_assignment_001", expectedStopId: "fictional-original-stop", stopId: "fictional-library-stop",
      } });
      expect(second).toEqual(first);
    } finally {
      await page.close();
    }
  });
  for(const width of [390,1280])for(const colorScheme of ['light','dark'] as const){
    it(`creates and assigns a no-account child with exact retries and retained navigation ${width} ${colorScheme}`,async()=>{
      const page=await browser.newPage({viewport:{width,height:844},colorScheme});page.setDefaultTimeout(5000);
      const capture=async(name:string)=>{if(process.env.STUDENT_RECORD_SCREENSHOTS)await page.screenshot({path:`${process.env.STUDENT_RECORD_SCREENSHOTS}/${name}-${width}-${colorScheme}.png`,fullPage:true});};
      try{
        await page.goto(`${url}school-student-test?case=records#/staff/students`);
        await page.getByRole('button',{name:'Add a student without an account',exact:true}).click();
        await capture('new-empty');
        await page.getByLabel("Student's name").fill('Alex No-Phone');
        await page.getByLabel('Approved route and direction').selectOption('demo_route_017');
        await page.getByLabel('Approved stop').selectOption('student-stop-demo_route_017');
        await capture('ready-to-save');
        await page.getByRole('button',{name:'Save student and route',exact:true}).click();
        await page.getByText('Waiting for confirmation.',{exact:false}).waitFor();
        await capture('unconfirmed');
        expect(await page.getByLabel("Student's name").count()).toBe(0);
        await openStaffSection(page, "Routes");
        await openStaffSection(page, "Students");
        await page.getByText('Waiting for confirmation.',{exact:false}).waitFor();
        await page.getByRole('button',{name:'Retry same request',exact:true}).click();
        await page.getByText('Saved by the school.',{exact:false}).waitFor();
        await capture('accepted-child');
        const calls=await page.evaluate(()=>window.studentTest.calls);
        expect(calls).toHaveLength(2);expect(calls[1]).toEqual(calls[0]);
        const child=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Alex No-Phone',exact:true})});
        expect(await child.getByText('No phone account',{exact:true}).count()).toBe(1);
        await child.getByRole('button',{name:'Create guardian invitation',exact:true}).click();
        await child.getByRole('button',{name:'Copy code',exact:true}).waitFor();
        await capture('guardian-invitation');
        await child.getByRole('button',{name:'Add another route or direction',exact:true}).click();
        const routeForm=child.getByRole('heading',{name:'Add a route for Alex No-Phone'}).locator('..');
        await routeForm.getByLabel('Approved route and direction').selectOption('demo_route_004');
        await routeForm.getByLabel('Approved stop').selectOption('student-stop-demo_route_004');
        await routeForm.getByRole('button',{name:'Save student and route',exact:true}).click();
        await routeForm.getByText('Saved by the school.',{exact:false}).waitFor();
        await capture('two-directions');
        expect(await child.getByText('Route 4 Afternoon',{exact:false}).count()).toBeGreaterThan(0);
        await page.getByRole('button',{name:'Start another request',exact:true}).first().click();
        expect(await page.getByLabel("Student's name").inputValue()).toBe('');
        await capture('new-request');
        expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
        await page.evaluate(()=>window.studentTest.deny());
        await page.getByLabel('Approved route and direction').first().selectOption('demo_route_017');
        await page.getByRole('heading',{name:'Staff access needed',exact:true}).waitFor();
        await capture('access-denied');
      }finally{await page.close();}
    },20_000);
    it(`preserves an unanswered creation across access denial and recovery ${width} ${colorScheme}`,async()=>{
      const page=await browser.newPage({viewport:{width,height:844},colorScheme});page.setDefaultTimeout(5000);
      try{
        await page.goto(`${url}school-student-test?case=access-recovery#/staff/students`);
        await page.getByRole('button',{name:'Add a student without an account',exact:true}).click();
        await page.getByLabel("Student's name").fill('Alex Recovery');
        await page.getByLabel('Approved route and direction').selectOption('demo_route_017');
        await page.getByLabel('Approved stop').selectOption('student-stop-demo_route_017');
        await page.getByRole('button',{name:'Save student and route',exact:true}).click();
        await page.getByText('Waiting for confirmation.',{exact:false}).waitFor();
        await page.evaluate(()=>window.studentTest.setWriteAccess(false));
        await page.getByRole('button',{name:'Retry same request',exact:true}).click();
        await page.getByText('Access is unavailable.',{exact:false}).waitFor();
        expect(await page.getByRole('button',{name:'Review and start a new request',exact:true}).count()).toBe(0);
        expect(await page.getByRole('button',{name:'Start another request',exact:true}).count()).toBe(0);
        if(process.env.STUDENT_RECORD_SCREENSHOTS)await page.screenshot({path:`${process.env.STUDENT_RECORD_SCREENSHOTS}/write-access-unconfirmed-${width}-${colorScheme}.png`,fullPage:true});
        await openStaffSection(page, "Routes");
        await openStaffSection(page, "Students");
        await page.getByText('Access is unavailable.',{exact:false}).waitFor();
        await page.evaluate(()=>window.studentTest.setWriteAccess(true));
        await page.getByRole('button',{name:'Retry same request',exact:true}).click();
        await page.getByText('Saved by the school.',{exact:false}).waitFor();
        const calls=await page.evaluate(()=>window.studentTest.calls);
        expect(calls).toHaveLength(3);expect(calls[1]).toEqual(calls[0]);expect(calls[2]).toEqual(calls[0]);
        expect(await page.getByRole('heading',{name:'Alex Recovery',exact:true}).count()).toBe(1);
        if(process.env.STUDENT_RECORD_SCREENSHOTS)await page.screenshot({path:`${process.env.STUDENT_RECORD_SCREENSHOTS}/write-access-restored-${width}-${colorScheme}.png`,fullPage:true});
        expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
      }finally{await page.close();}
    },20_000);
    it(`opens a saved child outside the bounded list ${width} ${colorScheme}`,async()=>{
      const page=await browser.newPage({viewport:{width,height:844},colorScheme});page.setDefaultTimeout(5000);
      try{
        await page.goto(`${url}school-student-test?mode=capped#/staff/students`);
        await page.getByRole('button',{name:'Add a student without an account',exact:true}).click();
        await page.getByLabel("Student's name").fill('Alex Beyond List');
        await page.getByLabel('Approved route and direction').selectOption('demo_route_017');
        await page.getByLabel('Approved stop').selectOption('student-stop-demo_route_017');
        await page.getByRole('button',{name:'Save student and route',exact:true}).click();
        await page.getByRole('button',{name:'Retry same request',exact:true}).click();
        await page.getByText('Saved by the school.',{exact:false}).waitFor();
        expect(await page.getByRole('heading',{name:'Alex Beyond List',exact:true}).count()).toBe(0);
        await page.getByRole('link',{name:'Open saved student',exact:true}).click();
        const child=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Alex Beyond List',exact:true})});
        await child.getByRole('button',{name:'Create guardian invitation',exact:true}).click();
        await child.getByRole('button',{name:'Copy code',exact:true}).waitFor();
        await child.getByRole('button',{name:'Add another route or direction',exact:true}).click();
        await child.getByLabel('Approved route and direction').selectOption('demo_route_004');
        await child.getByLabel('Approved stop').selectOption('student-stop-demo_route_004');
        await child.getByRole('button',{name:'Save student and route',exact:true}).click();
        await child.locator('p.flush').filter({hasText:'Route 4 Afternoon'}).waitFor();
        if(process.env.STUDENT_RECORD_SCREENSHOTS)await page.screenshot({path:`${process.env.STUDENT_RECORD_SCREENSHOTS}/saved-outside-list-${width}-${colorScheme}.png`,fullPage:true});
        await page.getByRole('link',{name:'All students',exact:true}).click();
        await page.getByRole('link',{name:'Open saved student',exact:true}).click();
        await page.getByRole('heading',{name:'Alex Beyond List',exact:true}).waitFor();
        expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
      }finally{await page.close();}
    },20_000);
    it(`handles saved-student lookup interruptions ${width} ${colorScheme}`,async()=>{
      const page=await browser.newPage({viewport:{width,height:844},colorScheme});page.setDefaultTimeout(5000);
      try{
        for(const mode of ['get-loading','get-failed','get-denied','get-missing']){
          await page.goto(`${url}school-student-test?mode=${mode}#/staff/students/missing`);
          const title=mode==='get-loading'?'Loading…':mode==='get-failed'?'Something went wrong':mode==='get-denied'?'Staff access needed':'Not found';
          await page.getByRole('heading',{name:title,exact:true}).waitFor();
          expect(await page.getByRole('button',{name:'Create guardian invitation',exact:true}).count()).toBe(0);
          await page.getByRole('link',{name:'All students',exact:true}).waitFor();
          if(process.env.STUDENT_RECORD_SCREENSHOTS)await page.screenshot({path:`${process.env.STUDENT_RECORD_SCREENSHOTS}/${mode}-${width}-${colorScheme}.png`,fullPage:true});
        }
      }finally{await page.close();}
    },20_000);
    it(`shows loading, no stops, failure and refusal without saving ${width} ${colorScheme}`,async()=>{
      const page=await browser.newPage({viewport:{width,height:844},colorScheme});page.setDefaultTimeout(5000);
      try{
        for(const mode of ['loading','empty','failed','refused']){
          await page.goto(`${url}school-student-test?mode=${mode}#/staff/students`);
          await page.getByRole('button',{name:'Add a student without an account',exact:true}).click();
          await page.getByLabel("Student's name").fill('Alex Example');
          await page.getByLabel('Approved route and direction').selectOption('demo_route_017');
          if(mode==='refused'){
            await page.getByLabel('Approved stop').selectOption('student-stop-demo_route_017');
            await page.getByRole('button',{name:'Save student and route',exact:true}).click();
            await page.getByText('The approved route changed.',{exact:false}).waitFor();
            await page.getByRole('button',{name:'Review and start a new request',exact:true}).waitFor();
          }else{
            const title=mode==='loading'?'Loading…':mode==='failed'?'Something went wrong':null;
            if(title)await page.getByRole('heading',{name:title,exact:true}).waitFor();
            else await page.getByText('This route has no approved stops.',{exact:false}).waitFor();
          }
          const save=page.getByRole('button',{name:'Save student and route',exact:true});
          expect(await save.evaluateAll(elements=>elements.some(element=>!(element as HTMLButtonElement).disabled))).toBe(false);
          if(process.env.STUDENT_RECORD_SCREENSHOTS)await page.screenshot({path:`${process.env.STUDENT_RECORD_SCREENSHOTS}/options-${mode}-${width}-${colorScheme}.png`,fullPage:true});
          expect(await page.evaluate(()=>window.studentTest.calls)).toHaveLength(0);
        }
      }finally{await page.close();}
    },20_000);
  }
});
