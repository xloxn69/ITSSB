/** Production view smoke check with fictional API responses. Run from apps/driver-ui. */
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { snapshot } from '../src/testing';
const server=await createServer({server:{port:5183,strictPort:true}}); await server.listen();
const browser=await chromium.launch(); const page=await browser.newPage({viewport:{width:1280,height:720}});
let locked=false, old=false, denied=false, failed=false, parked=true, active=false;
const drafts=Array.from({length:7},(_,i)=>({draftId:`fictional_${i}`,name:`Example route ${i+1}`,direction:'to_school',status:'finished',submission:'not_submitted',startedAtMs:1000,finishedAtMs:2000,pointCount:3,gapCount:0,lastPointCapturedAtMs:2000,stopCount:1}));
const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('**/api/**', async route=>{
 const url=new URL(route.request().url()); const path=url.pathname;
 let body:unknown={}; let status=200;
 if(path.startsWith('/api/recordings')) { const offset=Number(url.searchParams.get('cursor')??0); body={drafts:drafts.slice(offset,offset+2).map(d=>({...d,archived:false})),total:drafts.length,nextCursor:offset+2<drafts.length?String(offset+2):null,checked:true,problem:null}; }
 if(path==='/api/session') body={csrfToken:'fictional',driver:locked?null:{driverId:'demo',displayName:'Dana Driver'},drivers:[{driverId:'demo',displayName:'Dana Driver'}],routes:[],lockoutRemainingS:0};
 if(path==='/api/status') body=snapshot({generatedAtMs:Date.now(),gps:{status:'valid',gpsd:'connected',receivers:1,lastReportAgeMs:100,lastValidFixAgeMs:100,lastValidFixCapturedAtMs:Date.now()-100},network:{status:'online',detail:null,lastCheckedAtMs:Date.now(),lastOnlineAtMs:Date.now()},backend:{status:'ok',detail:null,lastOkAtMs:Date.now()},run:active?{runId:'fictional_run',state:'active'}:null,motion:{state:parked?'stopped':'moving',parked},session:{unlocked:!locked,driverName:'Dana Driver'},capabilities:{recordRoute:{available:true},startRoute:{available:true},showQr:{available:false},showStudents:{available:false}}});
 if(path==='/api/map' && failed) { await route.abort(); return; }
 if(path==='/api/map') {status=denied?403:200;body={runId:active?'fictional_run':null,generatedAtMs:Date.now(),serverNowMs:Date.now(),routeMap:{busLabel:"Demo bus",routeLabel:"Example Maple Grove Morning pickup (fictional)",path:[],nextStopId:"demo_stop",progressCapturedAtMs:Date.now(),eta:null},stops:[{stopId:"demo_stop",label:"Example Oak Corner Community Center (fictional stop)",sequence:0,latitude:34.1,longitude:-83.98}],routeAgeMs:0,routeStale:false,position:{latitude:34.1,longitude:-83.98,capturedAtMs:Date.now()-(old?10000:100),ageMs:old?10000:100,current:!old}};}
 if(path==='/api/lock'){locked=true;body={};}
 await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
});
try {
 const resizePage=await browser.newPage({viewport:{width:1280,height:720}});
 await resizePage.route('**/viewport-check',route=>route.fulfill({contentType:'text/html',body:'<div id="fixture"><div class="live-map-slot" style="width:600px;height:400px"><div></div></div></div><style>.live-map{width:100%;height:100%}.map-bus{width:48px;height:48px}</style>'}));
 await resizePage.goto('http://localhost:5183/viewport-check');
 const resizedMarkerFits=await resizePage.evaluate(async()=>{
   const rendererPath='/src/liveMap.ts', fixturePath='/src/testing.ts';
   const {mountLiveMap,clearLiveMap}=await import(rendererPath);
   const {snapshot}=await import(fixturePath);
   const root=document.querySelector('#fixture') as HTMLElement;
   const slot=root.querySelector('.live-map-slot') as HTMLElement;
   const now=performance.now();
   const observed={snapshot:snapshot({session:{unlocked:true},gps:{status:'valid'}}),elapsedMs:0,pollFailed:false};
   const observation={receivedAt:now,error:null,data:{runId:null,routeMap:null,stops:[],position:{latitude:34.1,longitude:-83.98,capturedAtMs:1000,ageMs:0,current:true}}};
   mountLiveMap(root,observed,observation,now);
   slot.style.height='120px';
   // Reuse the same measured position while the parked layout shrinks the map.
   mountLiveMap(root,observed,observation,now);
   const marker=root.querySelector('.map-bus')!.getBoundingClientRect(), bounds=slot.getBoundingClientRect();
   const fits=marker.top>=bounds.top && marker.bottom<=bounds.bottom && marker.left>=bounds.left && marker.right<=bounds.right;
   clearLiveMap();
   return fits;
 });
 await resizePage.close();
 if(!resizedMarkerFits)throw Error('map camera retained its old viewport with an unchanged GPS sample');
 await page.goto('http://localhost:5183');
 await page.locator('.map-bus.current').waitFor();
 const control=await page.getByRole('button',{name:'Start Route',exact:true}).elementHandle();
 failed=true;
 await page.getByText('Last known next stop: Example Oak Corner Community Center (fictional stop)',{exact:true}).waitFor();
 if(!await control?.evaluate(el=>el.isConnected))throw Error('poll replaced an unchanged control');
 failed=false;
 active=true;
 parked=false;
 await page.locator('[data-screen=D13]').waitFor();
 await page.locator('[data-screen=D13] .map-bus.current').waitFor();
 parked=true;
 await page.locator('[data-screen=D05]').waitFor();
 const markerFits=await page.locator('.map-bus').evaluate(el=>{
   const marker=el.getBoundingClientRect(), slot=el.closest('.live-map-slot')!.getBoundingClientRect();
   return marker.top>=slot.top && marker.bottom<=slot.bottom && marker.left>=slot.left && marker.right<=slot.right;
 });
 if(!markerFits)throw Error('map camera retained its old viewport after returning to parked');
 active=false;
 await page.getByRole('button',{name:'Start Route',exact:true}).waitFor();
 await page.getByRole('button',{name:'Device',exact:true}).click();
 await page.locator('[data-screen=D21]').waitFor();
 await page.getByRole('button',{name:'Home',exact:true}).click();
 await page.locator('[data-screen=D05]').waitFor();
 await page.getByRole('button',{name:'Saved routes',exact:true}).click();
 await page.locator(".item .name").first().waitFor();
 const seen=new Set<string>();
 for(let n=0;n<4;n++){
   for(const name of await page.locator('.item .name').allTextContents())seen.add(name);
   if(n<3) { await page.getByRole('button',{name:'Next routes',exact:true}).click(); await page.getByText(`7 all saved routes · Page ${n+2}`,{exact:true}).waitFor(); }
 }
 if(seen.size!==7)throw Error('recording pagination lost a route');
 await page.getByText('7 all saved routes · Page 4',{exact:true}).waitFor();
 await page.waitForResponse(response=>new URL(response.url()).pathname==='/api/status');
 if(await page.getByText('7 all saved routes · Page 4',{exact:true}).count()!==1)throw Error('poll reset current page');
 const clipped=await page.locator('.page').evaluate(el=>el.scrollHeight>el.clientHeight+1);
 if(clipped)throw Error('paged recording list does not fit');
 await page.getByRole('button',{name:'Previous routes',exact:true}).click();
 await page.getByText('7 all saved routes · Page 3',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Record a new route',exact:true}).click();
 await page.locator('[data-screen=D07]').waitFor();
 await page.getByRole('button',{name:'Numbers and punctuation',exact:true}).click();
 await page.getByRole('button',{name:'1',exact:true}).click();
 await page.getByRole('button',{name:'2',exact:true}).click();
 if(await page.locator('.field').innerText() !== '12')throw Error('keyboard lost a character');
 await page.reload();
 await page.locator('.map-bus.current').waitFor();
 old=true;
 await page.locator('.map-bus.old').waitFor();
 if(!await page.locator('.map-bus').innerText().then(x=>x.includes('Last known')))throw Error('stale marker missing age');
 denied=true;
 await page.getByRole('heading',{name:'Driver access unavailable'}).waitFor();
 if(await page.locator('.map-bus').count())throw Error('denied map retained');
 locked=true;
 await page.getByRole('heading',{name:'Unlock to see the map'}).waitFor();
 if(await page.locator('.map-bus').count())throw Error('locked map retained');
 await page.getByRole('button',{name:'Unlock driver',exact:true}).click();
 await page.locator('[data-screen=D04]').waitFor();
 await page.getByRole('button',{name:'1',exact:true}).click();
 await page.getByRole('button',{name:'2',exact:true}).click();
 if(await page.locator('.pin').getAttribute('aria-label') !== '2 digits entered')throw Error('PIN lost a digit');
 if(errors.length)throw Error(errors.join('\n'));
 console.log('PASS: actual app navigation and seven-route paging across polls, map renderer, stale marker, access refusal and lock clearing');
} finally {await browser.close();await server.close();}
