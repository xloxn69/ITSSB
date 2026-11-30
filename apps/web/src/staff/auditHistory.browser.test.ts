import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
const harness = `
import React from 'react';import{createRoot}from'react-dom/client';import{AuditPage}from'/src/staff/EnrollmentPages.tsx';import{StaffApp}from'/src/staff/StaffApp.tsx';import{installStyles}from'/src/styles.ts';installStyles();
const entries=Array.from({length:251},(_,i)=>({auditId:'fictional-'+i,atMs:Date.UTC(2026,10,30)-i*86400000,actorName:'Example Staff',action:'example.action.'+i,resourceType:i%2?'assignments':'students',resourceId:i%2?'example-assignment':'example-student',result:'allowed',reason:null,source:'staff_web',capturedAtMs:null}));
let late;window.auditProbe={emitLate(){late?.({schemaVersion:1,status:'ready',serverNowMs:Date.now(),entries:[{...entries[0],action:'Outdated audit answer'}],nextCursor:null});}};
const source={serverTime:async()=>Date.now(),watch(name,args,value,error){if(name==='students:get')value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),student:{studentId:'example-student',displayName:'Sam Example',hasOwnAccount:false,assignments:[{assignmentId:'example-assignment',routeLabel:'Route 17',direction:'to_school',stopLabel:'Oak & Pine',status:'revoked'}],guardians:[]}});else if(name==='checkIns:runAttendance')value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),runId:'example-run',routeLabel:'Route 17',runState:'completed',startedAtMs:Date.now(),students:[],history:[],expectedRosterAvailable:false});else if(name==='audit:list')value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),entries:entries.slice(0,100)});else if(name==='audit:page'){
if(args.resourceId==='waiting'){late=value;return()=>{};}if(args.resourceId==='denied'){value({schemaVersion:1,status:'access_unavailable',reason:'not_permitted'});return()=>{};}if(args.resourceId==='offline'){error(Error('fictional outage'));return()=>{};}
const deviceRows=[{...entries[0],auditId:'device-access',resourceType:'device',resourceId:'example-bus',action:'device.revoke'},{...entries[0],auditId:'device-registration',resourceType:'devices',resourceId:'example-bus',action:'device.create'}];const filtered=(args.resourceType?.startsWith('device')?deviceRows:entries).filter(e=>(!args.resourceType||e.resourceType===args.resourceType)&&(!args.resourceId||e.resourceId===args.resourceId)&&(!args.fromDate||e.atMs>=Date.parse(args.fromDate))&&(!args.throughDate||e.atMs<Date.parse(args.throughDate)+86400000));const offset=Number(args.cursor||0);value({schemaVersion:1,status:'ready',serverNowMs:Date.now(),entries:filtered.slice(offset,offset+25),nextCursor:offset+25<filtered.length?String(offset+25):null});}return()=>{};},mutate:async()=>{throw Error('Unexpected write');},act:async()=>{throw Error('Unexpected write');}};
createRoot(document.getElementById('root')).render(<main className="shell">{location.search.includes('router=1')?<StaffApp source={source}/>:<AuditPage source={source}/>}</main>);`;
describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")(
  "mounted bounded audit history",
  () => {
    let server: ViteDevServer;
    let browser: Browser;
    let url: string;
    beforeAll(async () => {
      server = await createServer({
        cacheDir: "node_modules/.vite-audit-history",
        server: { host: "127.0.0.1", port: 0 },
        plugins: [
          {
            name: "audit-history",
            resolveId: (id) => (id === "/audit-test.tsx" ? id : undefined),
            load: (id) => (id === "/audit-test.tsx" ? harness : undefined),
            configureServer(vite) {
              vite.middlewares.use(async (req, res, next) => {
                if (!req.url?.startsWith("/audit-test?")) return next();
                res.setHeader("Content-Type", "text/html");
                res.end(
                  await vite.transformIndexHtml(
                    req.url,
                    '<div id="root"></div><script type="module" src="/audit-test.tsx"></script>',
                  ),
                );
              });
            },
          },
        ],
      });
      await server.listen();
      url = server.resolvedUrls!.local[0]!;
      browser = await chromium.launch({ headless: true });
    });
    afterAll(async () => {
      await browser?.close();
      await server?.close();
    });
    it("reaches all 251 rows beyond both legacy limits", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(2000);
      try {
        await page.goto(url + "audit-test?mounted=1");
        const seen = new Set<string>();
        for (let n = 0; n < 11; n++) {
          await page
            .getByText("example.action." + n * 25, { exact: true })
            .waitFor();
          const actions = await page
            .locator('td[data-label="Action"] > span')
            .allTextContents();
          expect(actions.length).toBeLessThanOrEqual(25);
          for (const a of actions) {
            expect(seen.has(a)).toBe(false);
            seen.add(a);
          }
          if (n < 10)
            await page
              .getByRole("button", { name: "Older records", exact: true })
              .click();
        }
        expect(seen.size).toBe(251);
        expect(
          await page
            .getByRole("button", { name: "Older records", exact: true })
            .isDisabled(),
        ).toBe(true);
        await page
          .getByRole("button", { name: "Newest records", exact: true })
          .click();
        await page.getByText("example.action.0", { exact: true }).waitFor();
      } finally {
        await page.close();
      }
    });
    it("returns to the newest page after applying and clearing a filter", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(2000);
      try {
        await page.goto(url + "audit-test?mounted=1");
        for (const first of [25, 50]) {
          await page
            .getByRole("button", { name: "Older records", exact: true })
            .click();
          await page
            .getByText("example.action." + first, { exact: true })
            .waitFor();
        }
        await page
          .getByLabel("Record type", { exact: true })
          .selectOption("students");
        await page
          .getByRole("button", { name: "Filter history", exact: true })
          .click();
        await page.getByText("example.action.0", { exact: true }).waitFor();
        await page
          .getByRole("button", { name: "All history", exact: true })
          .click();
        await page.getByText("example.action.0", { exact: true }).waitFor();
        expect(
          await page
            .getByRole("button", { name: "Newer records", exact: true })
            .isDisabled(),
        ).toBe(true);
      } finally {
        await page.close();
      }
    });
    it("keeps record filters within a phone viewport with wider menu text", async () => {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      try {
        await page.goto(url + "audit-test?mounted=1");
        await page.getByText("example.action.0", { exact: true }).waitFor();
        await page.addStyleTag({ content: "select { font-size: 20px; }" });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      } finally { await page.close(); }
    });
    it("offers each existing device record type without hiding credential actions", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(2000);
      try {
        await page.goto(url + "audit-test?mounted=1");
        await page
          .getByLabel("Record type", { exact: true })
          .selectOption("device");
        await page
          .getByRole("button", { name: "Filter history", exact: true })
          .click();
        await page.getByText("device.revoke", { exact: true }).waitFor();
        expect(
          await page.getByText("device.create", { exact: true }).count(),
        ).toBe(0);
        await page
          .getByLabel("Record type", { exact: true })
          .selectOption("devices");
        await page
          .getByRole("button", { name: "Filter history", exact: true })
          .click();
        await page.getByText("device.create", { exact: true }).waitFor();
        expect(
          await page.getByText("device.revoke", { exact: true }).count(),
        ).toBe(0);
      } finally {
        await page.close();
      }
    });
    it("opens exact record history through the production staff router", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(2000);
      try {
        await page.goto(
          url + "audit-test?router=1#/staff/students/example-student",
        );
        await page
          .getByRole("link", { name: "Assignment actions", exact: true })
          .click();
        await page.getByText("example.action.1", { exact: true }).waitFor();
        expect(
          await page.getByLabel("Record type", { exact: true }).inputValue(),
        ).toBe("assignments");
        expect(
          await page.getByLabel("Record ID", { exact: true }).inputValue(),
        ).toBe("example-assignment");
        expect(
          await page.getByText("example.action.0", { exact: true }).count(),
        ).toBe(0);
        await page.goto(
          url + "audit-test?router=1#/staff/attendance/example-run",
        );
        await page
          .getByRole("link", { name: "Trip actions", exact: true })
          .click();
        await page.getByText("No matching records.", { exact: true }).waitFor();
        expect(
          await page.getByLabel("Record ID", { exact: true }).inputValue(),
        ).toBe("example-run");
      } finally {
        await page.close();
      }
    });
    it("resets cursors and fences delivered old answers on record/date changes", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(2000);
      try {
        await page.goto(url + "audit-test?mounted=1");
        await page
          .getByRole("button", { name: "Older records", exact: true })
          .click();
        await page.getByText("example.action.25", { exact: true }).waitFor();
        await page
          .getByLabel("Record type", { exact: true })
          .selectOption("students");
        await page.getByLabel("Record ID", { exact: true }).fill("waiting");
        await page
          .getByRole("button", { name: "Filter history", exact: true })
          .click();
        await page
          .getByRole("heading", { name: "Loading…", exact: true })
          .waitFor();
        await page
          .getByLabel("Record ID", { exact: true })
          .fill("example-student");
        await page
          .getByLabel("From date (UTC)", { exact: true })
          .fill("2026-03-25");
        await page
          .getByLabel("Through date (UTC)", { exact: true })
          .fill("2026-03-25");
        await page
          .getByRole("button", { name: "Filter history", exact: true })
          .click();
        await page.getByText("example.action.250", { exact: true }).waitFor();
        await page.evaluate(() =>
          (
            window as unknown as { auditProbe: { emitLate(): void } }
          ).auditProbe.emitLate(),
        );
        expect(
          await page
            .getByText("Outdated audit answer", { exact: true })
            .count(),
        ).toBe(0);
        expect(
          await page
            .getByRole("button", { name: "Newer records", exact: true })
            .isDisabled(),
        ).toBe(true);
      } finally {
        await page.close();
      }
    });
    for (const width of [390, 1280])
      for (const colorScheme of ["light", "dark"] as const)
        it("scoped history states " + width + " " + colorScheme, async () => {
          const page = await browser.newPage({
            viewport: { width, height: 844 },
            colorScheme,
          });
          page.setDefaultTimeout(2000);
          const capture = async (state: string) => {
            expect(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
            ).toBe(true);
            if (process.env.AUDIT_SCREENSHOTS) {
              mkdirSync(process.env.AUDIT_SCREENSHOTS, { recursive: true });
              await page.screenshot({
                path: join(
                  process.env.AUDIT_SCREENSHOTS,
                  state + "-" + width + "-" + colorScheme + ".png",
                ),
              });
              if (
                width === 390 &&
                (state === "history" || state === "filtered")
              ) {
                await page.locator("tbody tr").first().scrollIntoViewIfNeeded();
                await page.screenshot({
                  path: join(
                    process.env.AUDIT_SCREENSHOTS,
                    state + "-rows-" + width + "-" + colorScheme + ".png",
                  ),
                });
                await page.evaluate(() => scrollTo(0, 0));
              }
            }
          };
          try {
            await page.goto(url + "audit-test?mounted=1");
            await page.getByText("example.action.0", { exact: true }).waitFor();
            await capture("history");
            await page
              .getByLabel("Record type", { exact: true })
              .selectOption("students");
            for (const [id, heading, state] of [
              ["example-student", "example.action.0", "filtered"],
              ["missing", "No matching records.", "empty"],
              ["waiting", "Loading…", "loading"],
              ["denied", "Staff access needed", "denied"],
              ["offline", "Something went wrong", "failed"],
            ]) {
              await page.getByLabel("Record ID", { exact: true }).fill(id!);
              await page
                .getByRole("button", { name: "Filter history", exact: true })
                .click();
              await page.getByText(heading!, { exact: true }).waitFor();
              await capture(state!);
            }
            for (const [route, link, state] of [
              ["students/example-student", "Assignment actions", "student"],
              ["attendance/example-run", "Trip actions", "trip"],
            ]) {
              await page.goto(url + "audit-test?router=1#/staff/" + route);
              await page
                .getByRole("link", { name: link!, exact: true })
                .waitFor();
              await capture(state!);
            }
          } finally {
            await page.close();
          }
        });
  },
);
