/** Production view smoke check with fictional API responses. Run from apps/driver-ui. */
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { snapshot } from '../src/testing';
const server=await createServer({server:{port:5183,strictPort:true}}); await server.listen();
const browser=await chromium.launch(); const page=await browser.newPage({viewport:{width:1280,height:720}});
let locked=false, old=false, denied=false, failed=false;
const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('**/api/**', async route=>{
 const path=new URL(route.request().url()).pathname;
 let body:unknown={}; let status=200;
 if(path.startsWith('/api/recordings')) body={drafts:[],checked:true,problem:null};
 if(path==='/api/session') body={csrfToken:'fictional',driver:locked?null:{driverId:'demo',displayName:'Dana Driver'},drivers:[{driverId:'demo',displayName:'Dana Driver'}],routes:[],lockoutRemainingS:0};
 if(path==='/api/status') body=snapshot({generatedAtMs:Date.now(),gps:{status:'valid',gpsd:'connected',receivers:1,lastReportAgeMs:100,lastValidFixAgeMs:100,lastValidFixCapturedAtMs:Date.now()-100},network:{status:'online',detail:null,lastCheckedAtMs:Date.now(),lastOnlineAtMs:Date.now()},backend:{status:'ok',detail:null,lastOkAtMs:Date.now()},motion:{state:'stopped',parked:true},session:{unlocked:!locked,driverName:'Dana Driver'},capabilities:{recordRoute:{available:true},startRoute:{available:true},showQr:{available:false},showStudents:{available:false}}});
 if(path==='/api/map' && failed) { await route.abort(); return; }
 if(path==='/api/map') {status=denied?403:200;body={runId:null,generatedAtMs:Date.now(),serverNowMs:Date.now(),routeMap:{busLabel:"Demo bus",routeLabel:"Example loop",path:[],nextStopId:"demo_stop",progressCapturedAtMs:Date.now(),eta:null},stops:[{stopId:"demo_stop",label:"Example Oak Corner",sequence:0,latitude:34.1,longitude:-83.98}],routeAgeMs:0,routeStale:false,position:{latitude:34.1,longitude:-83.98,capturedAtMs:Date.now()-(old?10000:100),ageMs:old?10000:100,current:!old}};}
 if(path==='/api/lock'){locked=true;body={};}
 await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
});
try {
 await page.goto('http://localhost:5183');
 await page.locator('.map-bus.current').waitFor();
 const control=await page.getByRole('button',{name:'Start Route',exact:true}).elementHandle();
 failed=true;
 await page.getByText('Last known next stop: Example Oak Corner',{exact:true}).waitFor();
 if(!await control?.evaluate(el=>el.isConnected))throw Error('poll replaced an unchanged control');
 failed=false;
 await page.getByRole('button',{name:'Settings',exact:true}).click();
 await page.locator('[data-screen=D21]').waitFor();
 await page.getByRole('button',{name:'Home',exact:true}).click();
 await page.locator('[data-screen=D05]').waitFor();
 await page.getByRole('button',{name:'Record Route',exact:true}).click();
 await page.getByRole('button',{name:'Record a new route',exact:true}).click();
 await page.locator('[data-screen=D07]').waitFor();
 await page.getByRole('button',{name:'1',exact:true}).click();
 await page.getByRole('button',{name:'2',exact:true}).click();
 if(await page.locator('.field').innerText() !== '12')throw Error('keyboard lost a character');
 await page.reload();
 await page.locator('.map-bus.current').waitFor();
 old=true;
 await page.locator('.map-bus.old').waitFor();
 if(!await page.locator('.map-bus').innerText().then(x=>x.includes('Last known')))throw Error('stale marker missing age');
 denied=true;
 await page.getByRole('heading',{name:'Map unavailable'}).waitFor();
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
 console.log('PASS: actual app navigation, map renderer, stale marker, access refusal and lock clearing');
} finally {await browser.close();await server.close();}
