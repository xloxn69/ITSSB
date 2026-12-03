import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {FamilyApp} from '/src/family/FamilyApp.tsx';
import {TrackPage} from '/src/family/TrackPage.tsx';
import {Shell} from '/src/Shell.tsx';
import {TrackStore} from '/src/tracking/store.ts';
import {fixtureSource} from '/src/dev/fixtureSource.ts';
import {familyFlowSource} from '/src/dev/familyFlowFixtures.ts';
import {installStyles} from '/src/styles.ts';
installStyles();
const scenario=new URLSearchParams(location.search).get('scenario') || 'eta';
const store=new TrackStore(fixtureSource(scenario));
createRoot(document.getElementById('root')).render(<Shell right={<span>Fictional data</span>}><FamilyApp
 source={familyFlowSource('default')} track={<TrackPage store={store} onSignIn={()=>{}}/>}/></Shell>);
`;

const states = [
  ["eta", "Bus 12 is reporting its location", /Updated (?:just now|.* ago)/, /About 6 min/],
  ["stale", "Last known location", /Updated (?:just now|.* ago)/, /The bus may have moved/],
  ["trip-cancelled", "Trip cancelled", /Cancelled at/, /school.*cancelled/],
  ["no-service", "No service today", /\d{4}-\d{2}-\d{2}/, /./],
  ["trip-completed", "Trip completed", /Finished at/, /finished/],
  ["no-run", "No trip right now", /./, /isn't running/],
] as const;

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("family trip priority", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server=await createServer({configFile:new URL("../../vite.config.ts",import.meta.url).pathname,
      server:{host:"127.0.0.1",port:0},plugins:[{name:"trip-priority-test",
        resolveId:id=>id==="/trip-priority-test.tsx" ? id : undefined,
        load:id=>id==="/trip-priority-test.tsx" ? harness : undefined,
        configureServer(vite) {vite.middlewares.use(async(req,res,next)=>{
          if(!req.url?.startsWith("/trip-priority-test?"))return next();
          res.setHeader("Content-Type","text/html");
          res.end(await vite.transformIndexHtml(req.url,'<div id="root"></div><script type="module" src="/trip-priority-test.tsx"></script>'));
        });},
      }]});
    await server.listen();url=server.resolvedUrls!.local[0]!;
    browser=await chromium.launch(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {});
  },30_000);
  afterAll(async()=>{await browser?.close();await server?.close();});

  it("opens settings directly and returns the selected child without duplicate tracking owners",async()=>{
    const page=await browser.newPage();page.setDefaultTimeout(4000);
    try {
      await page.goto(`${url}trip-priority-test?scenario=two-students#/alert-settings`);
      await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).waitFor();
      await page.getByRole("button",{name:"Jordan Example",exact:true}).click();
      await page.getByRole("heading",{name:"Jordan Example",exact:true}).waitFor();
      await page.getByRole("link",{name:"Back to Track",exact:true}).click();
      await page.getByRole("region",{name:"Current trip",exact:true}).waitFor();
      expect(await page.getByRole("heading",{name:"Jordan Example",exact:true}).count()).toBe(1);
      expect(await page.getByRole("link",{name:"Track",exact:true}).getAttribute("aria-current")).toBe("page");
      await page.goBack();await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).waitFor();
      expect(await page.getByRole("heading",{name:"Jordan Example",exact:true}).count()).toBe(1);
    }finally{await page.close();}
  });

  for(const width of [390,1280]) for(const colorScheme of ["light","dark"] as const) {
    it.each(states)(`puts %s trip context, status and age before the map at ${width} ${colorScheme}`,async(scenario,title,age,detail)=>{
      const page=await browser.newPage({viewport:{width,height:844},colorScheme});
      page.setDefaultTimeout(4000);
      try {
        await page.goto(`${url}trip-priority-test?scenario=${scenario}`);
        await page.getByRole("heading",{name:title,exact:true}).waitFor();
        const summary=page.getByRole("region",{name:"Current trip",exact:true});
        const answer=await summary.innerText();
        expect(answer).toContain("Sam Example");expect(answer).toContain("To school");
        expect(answer).toMatch(age);expect(answer).toMatch(detail);
        const bounds=await summary.boundingBox();
        expect(bounds!.y).toBeLessThan(400);
        expect(await page.getByRole("checkbox").count()).toBe(0);
        const map=page.getByRole("region",{name:"Route map",exact:true});
        const mapBounds=await map.count() ? await map.boundingBox() : null;
        expect(mapBounds?.y ?? Infinity).toBeGreaterThanOrEqual(bounds!.y+bounds!.height);
        expect(await page.getByText("Estimated arrival at your stop",{exact:true}).count()).toBe(scenario==="eta" ? 1 : 0);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
        if(process.env.TRACK_PRIORITY_SCREENSHOTS)await page.screenshot({path:`${process.env.TRACK_PRIORITY_SCREENSHOTS}/${scenario}-${width}-${colorScheme}.png`,fullPage:true});
        await page.getByRole("link",{name:"Alert settings",exact:true}).click();
        await page.getByRole("checkbox", { name: "Alert me when the bus is about to reach my stop" }).waitFor();
        expect(await page.getByRole("heading",{name:"Alert settings",exact:true}).count()).toBe(1);
        expect(await page.getByRole("region",{name:"Current trip",exact:true}).count()).toBe(0);
        if(scenario==="eta"&&process.env.TRACK_PRIORITY_SCREENSHOTS)await page.screenshot({path:`${process.env.TRACK_PRIORITY_SCREENSHOTS}/settings-${width}-${colorScheme}.png`,fullPage:true});
        await page.getByRole("link",{name:"Back to Track",exact:true}).click();
        await page.getByRole("heading",{name:title,exact:true}).waitFor();
      }finally{await page.close();}
    });
  }
});
