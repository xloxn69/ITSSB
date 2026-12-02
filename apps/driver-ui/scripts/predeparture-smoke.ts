/** Mounted production workflow; all identities and API responses are fictional. */
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { mkdir, writeFile } from "node:fs/promises";
import { snapshot } from "../src/testing";
import { checkStartConfirmations } from "./start-confirmation-smoke";
import { checkRouteChoiceAndMap } from "./route-choice-smoke";
import { checkHomeStages } from "./home-stage-smoke";
const out = process.env.PREPARATION_CAPTURES ?? "/tmp/itssb-predeparture-captures";
await mkdir(out, { recursive: true });
const server = await createServer({ server: { port: 5197, strictPort: true } }); await server.listen();
const browser = await chromium.launch();
const captures: string[] = [];
try {
 for (const theme of ["light", "dark"] as const) for (const wide of [false, true]) for (const maximum of [false, true]) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, colorScheme: theme });
  const page = await context.newPage();
  await page.clock.install();
  let active=false, ended=false, moved=false, denied=false, selected="route_a", starts=0, attendance=0, empty=false, stale=false, expired=false;
  let closeoutGate: Promise<void> | undefined;
  let legacyCloseout=false, endRequests=0;
  let releaseRoster: (() => void) | undefined;
  let rosterGate: Promise<void> | undefined;
  const errors: string[]=[]; page.on("pageerror",e=>errors.push(e.message));
  const label=maximum?"車".repeat(60):"Fictional afternoon";
  const students=Array.from({length:71},(_,i)=>({assignmentId:`assignment_${i}`,studentDisplayName:maximum?`車${i} `+"家".repeat(75):`Student ${String(i+1).padStart(2,"0")} Example`,stopId:`stop_${Math.floor(i/8)}`,stopLabel:maximum?"道".repeat(60):"Cedar Corner",stopSequence:Math.floor(i/8),seatLabel:i===70?"12F":i%2?"4A":null,driverNote:i===0||i===70?(maximum?"車".repeat(200):"Fictional seating note"):null}));
  await page.route("**/api/**",async route=>{
   const path=new URL(route.request().url()).pathname; let body:unknown={},status=200;
   if(path==="/api/session")body={csrfToken:"fictional",driver:{driverId:"driver",displayName:"Dana Example"},drivers:[{driverId:"driver",displayName:"Dana Example"}],routes:[{routeVersionId:"route_a",label},{routeVersionId:"route_b",label:"Fictional other direction"}],lockoutRemainingS:0};
   if(path==="/api/status/trip-closeout"&&closeoutGate)await closeoutGate;
   if(path==="/api/status/trip-closeout"&&legacyCloseout){
    await route.fulfill({status:404,body:"Older device"});
    return;
   }
   if(path==="/api/status"||path==="/api/status/trip-closeout")body=snapshot({generatedAtMs:Date.now(),outbox:{pending:8,rejected:5},
    tripCloseout:path==="/api/status/trip-closeout"&&active&&!moved?{
      runId:"run",positions:{positionsRecorded:14,positionsWaiting:0,positionsAccepted:11,positionsRejected:3},
      studentChanges:{waiting:2,refused:1},reports:{waiting:0,refused:1},
    }:undefined,run:active?{runId:"run",state:"active"}:null,lastEndedRun:ended?{runId:"run",endedAtMs:Date.now(),endSync:"accepted",endError:null,endAttempts:1,positionsRecorded:0,positionsWaiting:0}:null,session:{unlocked:true,driverId:"driver",driverName:"Dana Example"},motion:{state:moved?"moving":"stopped",parked:!moved},capabilities:{startRoute:{available:true},showStudents:{available:active},showQr:{available:active},prepareRoute:{available:!active}}});
   if(path==="/api/route-roster"){if(rosterGate)await rosterGate;selected=route.request().postDataJSON().routeVersionId;status=denied?403:200;body=denied?{error:"REFUSED",message:"The school server refused this route roster."}:{schemaVersion:1,routeVersionId:selected,routeLabel:label,direction:selected==="route_a"?"from_school":"to_school",serverNowMs:Date.now(),authorizedUntilMs:Date.now()+3600000,students:empty?[]:students,stops:[],ageMs:stale?10000:0,remainingMs:expired?0:stale?30000:900000,stale};}
   if(path==="/api/qr-codes"){const data=route.request().postDataJSON();if(data.purpose!=="route_enrollment"||data.routeVersionId!==selected)throw Error("Enrollment scope changed");body={purpose:"route_enrollment",token:"ABCD-EFGH-JKMN-PQRS-TVWX",linkPath:"/join",expiresAtMs:Date.now()+600000,remainingMs:600000,refreshInMs:480000,runId:null,routeVersionId:selected,refreshFailed:false};}
   if(path==="/api/runs/run/end"){endRequests++;active=false;ended=true;body={completedLocally:true,endSync:"accepted"};}
   if(path==="/api/runs/start"){active=true;starts++;body={status:"accepted",runId:"run",rosterPrepared:true,message:"Trip started. Its roster is saved on this bus."};}
   if(path==="/api/roster")body={runId:"run",routeVersionId:selected,students:students.map(s=>({...s,checkIn:null})),stops:[],serverNowMs:Date.now(),fetchedAtMs:Date.now()-6000,ageMs:6000,stale:true,staleReason:"School server unavailable. This is the saved roster.",actions:[]};
   if(path==="/api/roster-actions")attendance++;
   if(path==="/api/map")body={runId:active?"run":null,routeMap:null,stops:[],position:null};
   await route.fulfill({status,contentType:"application/json",body:JSON.stringify(body)});
  });
  const prefix=`${theme}-${wide?"wide":"normal"}-${maximum?"maximum":"standard"}`;
  async function capture(scenario:string){
   const issues=await page.evaluate(()=>{const main=document.querySelector("main") as HTMLElement;const errors:string[]=[];if(main.scrollHeight>main.clientHeight+2)errors.push(`page clips ${main.scrollHeight-main.clientHeight}px`);for(const b of main.querySelectorAll("button, .qr-box, .qr-wrap .card")){const r=b.getBoundingClientRect();if(r.width<1||r.height<1)continue;if(r.bottom>innerHeight+1||r.left< -1||r.right>innerWidth+1||r.top<0||(b.tagName==="BUTTON"&&(b.matches(".keyboard .key") ? (r.height<71||r.width<79) : r.height<79)))errors.push(`${b.textContent}: ${JSON.stringify(r.toJSON())}`);}return errors;});
   if(issues.length||errors.length)throw Error(`${prefix}/${scenario}: ${[...issues,...errors].join("; ")}`);
   const file=`${prefix}-${scenario}.png`;await page.screenshot({path:`${out}/${file}`});captures.push(file);
  }
  await page.goto("http://localhost:5197");
  if(wide)await page.addStyleTag({content:"body {font-family: 'DejaVu Sans', Verdana, sans-serif;}"});
  await page.getByRole("button",{name:"Start Route",exact:true}).click();
  await page.getByRole("button",{name:label,exact:true}).click();await capture("preflight");
  await page.getByRole("button",{name:"Prepare route",exact:true}).click();
  await page.getByText("From school · drop-off",{exact:true}).waitFor();await capture("roster");
  await page.getByRole("button",{name:"Details",exact:true}).first().click();
  await page.getByText(students[0]!.driverNote!,{exact:true}).waitFor();await capture("details");
  await page.getByRole("button",{name:"Back to roster",exact:true}).click();
  await page.getByRole("button",{name:"Next",exact:true}).click();
  await page.getByText(students[2]!.studentDisplayName,{exact:true}).waitFor();
  const seen=new Set(students.slice(0,2).map(s=>s.studentDisplayName));
  do {
   for(const name of await page.locator(".preparation-roster .name").allTextContents())seen.add(name);
   if(await page.getByRole("button",{name:"Next",exact:true}).isDisabled())break;
   await page.getByRole("button",{name:"Next",exact:true}).click();
  }while(true);
  if(seen.size!==students.length)throw Error(`Only ${seen.size} preparation students reachable`);
  const find=()=>page.getByRole("button",{name:"Find / filter",exact:true}).press("Enter");
  const showStudents=()=>page.getByRole("button",{name:"Show students",exact:true}).press("Enter");
  const openSearch=async()=>{await find();await page.getByRole("button",{name:"Search name or seat",exact:true}).press("Enter");};
  const showMatches=()=>page.getByRole("button",{name:"Show matches",exact:true}).press("Enter");
  const rosterNames=page.locator(".preparation-roster .name");
  const lastStudent=students.at(-1)!;

  await page.getByRole("button",{name:"Details",exact:true}).last().press("Enter");
  await page.getByRole("heading",{name:lastStudent.studentDisplayName,exact:true}).waitFor();
  await page.getByRole("button",{name:"Back to roster",exact:true}).press("Enter");
  if((await rosterNames.allTextContents()).at(-1)!==lastStudent.studentDisplayName)throw Error("Returning from Details changed the roster page");

  await openSearch();
  await page.getByRole("textbox",{name:"Student name or seat"}).fill(lastStudent.studentDisplayName.toUpperCase());
  await capture("search");
  await showMatches();
  await rosterNames.filter({hasText:lastStudent.studentDisplayName}).waitFor();
  if(await rosterNames.count()!==1)throw Error("Name search could not distinguish the last student");
  await openSearch();
  await page.getByRole("textbox",{name:"Student name or seat"}).fill("12f");
  await showMatches();
  await page.getByText(/1 matching · 71 assigned/).waitFor();
  await page.waitForResponse(response=>new URL(response.url()).pathname==="/api/status");
  if((await rosterNames.allTextContents())[0]!==lastStudent.studentDisplayName)throw Error("Assigned seat search did not survive polling");
  await page.getByRole("button",{name:"Details",exact:true}).press("Enter");
  await page.getByText(/Seat 12F/).waitFor();
  await page.getByRole("button",{name:"Back to roster",exact:true}).press("Enter");
  await page.getByText(/1 matching · 71 assigned/).waitFor();
  await capture("filtered-seat");

  await find();
  await page.getByRole("button",{name:"Clear all filters",exact:true}).press("Enter");
  await find();
  await page.getByRole("button",{name:"Notes to review",exact:true}).press("Enter");
  await capture("filter-notes");
  await showStudents();
  await page.getByText(/2 matching · 71 assigned/).waitFor();
  if((await rosterNames.allTextContents()).join("|")!==[students[0]!.studentDisplayName,lastStudent.studentDisplayName].join("|"))throw Error("Notes filter included a student without an operational note");
  await find();
  const lastStop=page.getByRole("button",{name:/^Stop 9:/});
  for(let i=0;i<4&&!(await lastStop.count());i++) await page.getByRole("button",{name:"Next",exact:true}).press("Enter");
  await lastStop.press("Enter");
  if(await lastStop.getAttribute("aria-pressed")!=="true")throw Error("Last stop selection was lost");
  await capture("filter-last-stop");
  await showStudents();
  await page.getByText(/1 matching · 71 assigned/).waitFor();
  if((await rosterNames.allTextContents())[0]!==lastStudent.studentDisplayName)throw Error("The stop and notes filters did not combine");
  rosterGate=new Promise<void>(resolve=>{releaseRoster=resolve;});
  await page.getByRole("button",{name:"Refresh roster",exact:true}).click();
  await page.getByRole("button",{name:"Checking…",exact:true}).waitFor();await capture("loading");
  releaseRoster!();rosterGate=undefined;
  await page.getByRole("button",{name:"Refresh roster",exact:true}).waitFor();
  empty=true;await page.getByRole("button",{name:"Refresh roster",exact:true}).click();
  await page.getByText("No approved students are assigned to this route.",{exact:true}).waitFor();await capture("empty");empty=false;
  stale=true;await page.getByRole("button",{name:"Refresh roster",exact:true}).click();
  await page.getByText(/last saved roster, school server unavailable/).waitFor();await capture("cached");stale=false;
  const savedDirection=page.getByText(/From school · drop-off · Received .+ · last saved roster, school server unavailable/);
  await find();
  await savedDirection.waitFor();
  await capture("cached-filters");
  await page.getByRole("button",{name:"Search name or seat",exact:true}).press("Enter");
  await savedDirection.waitFor();
  await capture("cached-search");
  await showMatches();
  await page.getByRole("button",{name:"Details",exact:true}).first().press("Enter");
  await page.getByRole("heading",{name:"Route student details",exact:true}).waitFor();
  await page.getByText(/last saved roster, school server unavailable/).waitFor();
  await page.clock.fastForward(30100);
  await page.getByText("The saved roster expired. Refresh to check again.",{exact:true}).waitFor();
  if(await page.getByText(students[0]!.studentDisplayName,{exact:true}).count())throw Error("Expired detail kept a student name");
  expired=true;await page.getByRole("button",{name:"Refresh roster",exact:true}).click();
  await page.getByText("The saved roster expired. Refresh to check again.",{exact:true}).waitFor();
  if(await page.getByRole("button",{name:"Details",exact:true}).count()||await page.getByRole("button",{name:"Find / filter",exact:true}).count())throw Error("Expired preparation kept names or filter controls");await capture("expired");expired=false;
  if(starts||attendance)throw Error("Preparation created a trip or attendance");
  await page.getByRole("button",{name:"Fictional other direction",exact:true}).click();
  await page.getByText("To school · pickup",{exact:true}).waitFor();await capture("other-direction");
  await page.getByRole("button",{name:"Route enrollment code",exact:true}).click();
  await page.getByText("Or type this code",{exact:true}).waitFor();
  if(await page.getByRole("button",{name:"Check in for this trip",exact:true}).count())throw Error("Boarding offered before start");await capture("enrollment");
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await page.getByRole("button",{name:"Start Route",exact:true}).click();
  await page.getByRole("button",{name:"Prepare route",exact:true}).click();
  await page.getByText("To school · pickup",{exact:true}).waitFor();denied=true;
  await page.getByRole("button",{name:"Refresh roster",exact:true}).click();
  await page.getByText("The school server refused this route roster.",{exact:true}).waitFor();
  if(await page.getByRole("button",{name:"Details",exact:true}).count())throw Error("Refusal retained roster");await capture("refused");denied=false;
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await page.getByRole("button",{name:"Start run",exact:true}).click();
  await page.locator("[data-screen=D17]").waitFor();
  await page.getByText("Trip started. Its roster is saved on this bus.",{exact:true}).waitFor();
  await page.locator(".roster .student").first().waitFor();await capture("start-offline-roster");
  await page.locator("main button.back").click();
  let releaseCloseout!: () => void;
  closeoutGate=new Promise(resolve=>{releaseCloseout=resolve;});
  const end=page.locator("[data-screen=D23]");
  try {
    await page.getByRole("button",{name:"End run",exact:true}).press("Enter");
    await end.getByText("Checking this trip's delivery…",{exact:true}).waitFor({timeout:5000});
  } catch(error) {
    throw Error(`Closeout did not start checking delivery: ${await page.locator("main").innerText()} ${errors.join(", ")}`,{cause:error});
  }
  const confirm=end.getByRole("button",{name:"End run",exact:true});
  if(!await confirm.isDisabled())throw Error("End can be pressed before closeout returns");
  await confirm.evaluate((button:HTMLButtonElement)=>button.click());
  if(endRequests)throw Error("Closing a trip was sent before its delivery check");
  releaseCloseout();closeoutGate=undefined;
  try {
    await end.getByText("0 waiting · 3 refused",{exact:true}).waitFor({timeout:5000});
  } catch (error) {
    throw Error(`Closeout did not show persisted counts: ${await page.locator("main").innerText()} ${errors.join(", ")}`,{cause:error});
  }
  await end.getByText("2 waiting · 1 refused",{exact:true}).waitFor();
  await end.getByText("0 waiting · 1 refused",{exact:true}).waitFor();
  if(await end.getByText("All trips on this bus",{exact:true}).count())throw Error("Bus-wide queue obscures trip totals");
  await capture("end-trip");
  await end.getByRole("button",{name:"Review delivery",exact:true}).click();
  await end.getByText("All trips on this bus",{exact:true}).waitFor();
  await end.getByText(/11 accepted by the school server/).waitFor();
  await capture("end-delivery");
  await end.getByRole("button",{name:"Back to end trip",exact:true}).click();
  if(theme==="light"&&!wide&&!maximum){
   await end.getByRole("button",{name:"Cancel",exact:true}).click();
   legacyCloseout=true;
   await page.getByRole("button",{name:"End run",exact:true}).press("Enter");
   await end.getByText("Waiting and refused counts unknown.",{exact:true}).first().waitFor();
   if(await confirm.isDisabled())throw Error("Older Pi fallback prevents ending the trip");
  }
  await confirm.click();
  await page.locator("[data-screen=D24]").waitFor();
  await page.locator("main button.back").click();
  await page.getByRole("button",{name:"Start Route",exact:true}).click();
  await page.getByRole("button",{name:label,exact:true}).click();
  await page.getByRole("button",{name:"Prepare route",exact:true}).click();
  await page.getByText("From school · drop-off",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Route enrollment code",exact:true}).click();
  await page.getByText("Or type this code",{exact:true}).waitFor();
  if(await page.getByText(`Route: ${label}`,{exact:true}).count()!==1)throw Error("Enrollment code shows the retained previous trip's route label");
  if(await page.getByText("Route: Fictional other direction",{exact:true}).count())throw Error("Previous roster mislabeled the issued enrollment code");
  await capture("enrollment-after-ended-trip");
  active=true;
  moved=true;await page.locator("[data-screen=D13]").waitFor();await capture("moving");
  await context.close();
 }
 await checkStartConfirmations(browser, server.resolvedUrls!.local[0]!);
 await checkRouteChoiceAndMap(browser, server.resolvedUrls!.local[0]!);
 captures.push(...await checkHomeStages(browser, server.resolvedUrls!.local[0]!, out));
 await writeFile(`${out}/captures.json`,JSON.stringify(captures,null,2));console.log(`${captures.length} mounted predeparture states passed`);
}finally{await browser.close();await server.close();}
