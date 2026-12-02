import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {TrackPage} from '/src/family/TrackPage.tsx';
import {TrackStore} from '/src/tracking/store.ts';
import {fixtureSource} from '/src/dev/fixtureSource.ts';
import {installStyles} from '/src/styles.ts';
installStyles();
const base=fixtureSource('two-students');
const when=Date.UTC(2026,10,30,0,2);
const items=['demo_assignment_001','demo_assignment_002'].flatMap((assignmentId,index)=>[0,1].map(day=>({
 alertId:'inbox_'+index+'_'+day,type:'approaching',assignmentId,runId:'fictional_run_'+day,stopLabel:'Oak & Pine',
 createdAtMs:when-day*86400000+index*60000,predictedArrivalAtMs:when-day*86400000+index*60000+360000,
 predictionGeneratedAtMs:when-day*86400000+index*60000-300000
})));
const source={...base,alerts(emit) {
 emit({schemaVersion:1,status:'ready',serverNowMs:Date.now(),alerts:items});return ()=>{};
}};
createRoot(document.getElementById('root')).render(<TrackPage store={new TrackStore(source)} onSignIn={()=>{}}/>);
`;

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("dated alert inbox", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-alert-inbox-tests",
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{
        name: "alert-inbox-test",
        resolveId: id => id === "/inbox-test.tsx" ? id : undefined,
        load: id => id === "/inbox-test.tsx" ? harness : undefined,
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/inbox-test?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(await vite.transformIndexHtml(req.url,
              '<div id="root"></div><script type="module" src="/inbox-test.tsx"></script>'));
          });
        },
      }],
    });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  for (const timeZone of ["UTC", "America/New_York", "Asia/Tokyo"]) {
    it(`identifies alert days and cross-midnight estimates before expansion in ${timeZone}`, async () => {
      const page = await browser.newPage({ locale: "en-US", timezoneId: timeZone });
      page.setDefaultTimeout(5_000);
      try {
        await page.goto(`${url}inbox-test?`);
        const summaries = page.getByRole("region", { name: "Alerts", exact: true }).locator("summary");
        await summaries.first().waitFor();
        expect(await summaries.count()).toBe(2);
        const expected = await page.evaluate(() => [0, 1].map(day =>
          new Date(Date.UTC(2026, 10, 30, 0, 2) - day * 86400000)
            .toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })));
        for (let index = 0; index < 2; index++) {
          const summary = summaries.nth(index);
          expect(await summary.innerText()).toContain(`Sent ${expected[index]}`);
          expect(await summary.locator("time").getAttribute("datetime")).toBe(
            new Date(Date.UTC(2026, 10, 30, 0, 2) - index * 86400000).toISOString());
          expect(await summary.locator("..").getAttribute("open")).toBeNull();
        }
        const estimateTimes = await page.evaluate(() => [360000, -300000].map(offset =>
          new Date(Date.UTC(2026, 10, 30, 0, 2) + offset)
            .toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })));
        for (const time of estimateTimes) expect(await summaries.first().innerText()).toContain(time);
        await page.getByRole("group", { name: "Choose a child", exact: true })
          .getByRole("button", { name: "Jordan Example", exact: true }).click();
        const siblingTime = await page.evaluate(() => new Date(Date.UTC(2026, 10, 30, 0, 3))
          .toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
        await summaries.first().getByText(`Sent ${siblingTime}.`, { exact: true }).waitFor();
        expect(await summaries.count()).toBe(2);
        expect(await summaries.first().innerText()).not.toContain(`Sent ${expected[0]}`);
      } finally { await page.close(); }
    });
  }
});
