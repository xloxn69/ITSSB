import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

const harness = `
import React from 'react';import {createRoot} from 'react-dom/client';
import {RequestsPage} from '/src/family/FamilyFlows.tsx';import {installStyles} from '/src/styles.ts';
import routes from '/@fs/__FIXTURES__/enrollment.myRequests.ready.json';
import links from '/@fs/__FIXTURES__/guardianLinks.myRequests.ready.json';
installStyles();const mode=new URLSearchParams(location.search).get('case');const watches=[],mutations=[],copied=[];
Object.defineProperty(navigator,'clipboard',{value:{async writeText(text){if(mode==='copy-denied')throw Error('Denied');copied.push(text);}}});
const source={watch(name,args,onValue,onError){const entry={name,onValue,onError,stopped:false};watches.push(entry);
 const value=structuredClone(name==='schoolContact:get'
   ? {schemaVersion:1,status:'ready',contact:{officeName:'Example Transport',email:'desk@example.invalid'}}
   : name==='enrollment:myRequests'?routes:links);
 if(mode==='empty'&&'requests' in value)value.requests=[];
 if(mode==='legacy'&&name==='enrollment:myRequests')delete value.requests[0].requestedDirection;
 queueMicrotask(()=>{if(mode==='failure'&&name==='enrollment:myRequests'&&watches.filter(w=>w.name===name).length===1)onError(Error('Offline'));else onValue(value);});return()=>{entry.stopped=true;};},
 async mutate(name,args){mutations.push({name,args});throw Error('A history read must never send a command');}};
window.requestsTest={watches,mutations,copied};
createRoot(document.getElementById('root')).render(<main className="shell"><RequestsPage source={source}/></main>);
`;

declare global {
  interface Window { requestsTest: {
    watches: { name: string; stopped: boolean; onValue(value: unknown): void; onError(error: unknown): void }[];
    mutations: unknown[]; copied: string[];
  } }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("request history continuation", () => {
  let browser: Browser; let server: ViteDevServer; let url: string;
  beforeAll(async () => {
    const fixtures = new URL("../../../../packages/contracts/fixtures", import.meta.url).pathname;
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      cacheDir: "node_modules/.vite-request-continuation", optimizeDeps: { noDiscovery: true,
        include: ["react", "react-dom/client", "react/jsx-dev-runtime", "convex/server"] },
      server: { host: "127.0.0.1", port: 0 }, plugins: [{ name: "requests-test",
        resolveId: id => id === "/requests-test.tsx" ? id : undefined,
        load: id => id === "/requests-test.tsx" ? harness.replaceAll("__FIXTURES__", fixtures) : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/requests-test?")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/requests-test.tsx"></script>'));
        }); } }] });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  it("restarts failed reads without sending another enrollment or guardian command", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${url}requests-test?case=failure`);
      await page.getByRole("button", { name: "Try again", exact: true }).press("Enter");
      await page.getByRole("heading", { name: "My requests", exact: true }).waitFor();
      expect(await page.evaluate(() => window.requestsTest.watches.filter(w => w.stopped).map(w => w.name).sort()))
        .toEqual(["enrollment:myRequests", "guardianLinks:myRequests"]);
      expect(await page.evaluate(() => window.requestsTest.watches.filter(w => w.name === "schoolContact:get").length))
        .toBe(1);
      await page.evaluate(() => {
        const oldEnrollment = window.requestsTest.watches.find(w => w.name === "enrollment:myRequests" && w.stopped)!;
        const oldGuardian = window.requestsTest.watches.find(w => w.name === "guardianLinks:myRequests" && w.stopped)!;
        oldEnrollment.onValue({ status: "access_unavailable" });
        oldGuardian.onError(Error("Late previous error"));
      });
      await page.getByRole("heading", { name: "My requests", exact: true }).waitFor();
      expect(await page.evaluate(() => window.requestsTest.mutations.length)).toBe(0);
    } finally { await page.close(); }
  });

  it("empty history gives both actual code-entry destinations", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${url}requests-test?case=empty`);
      expect(await page.getByRole("link", { name: "Enter a route code", exact: true }).getAttribute("href")).toBe("#/join");
      expect(await page.getByRole("link", { name: "Enter a guardian code", exact: true }).getAttribute("href")).toBe("#/link");
      expect(await page.evaluate(() => window.requestsTest.mutations.length)).toBe(0);
    } finally { await page.close(); }
  });

  it("approved guardians can choose a trip; school-help copies only the selected request", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${url}requests-test?case=normal`);
      expect(await page.getByRole("link", { name: "Choose an approved trip", exact: true }).getAttribute("href")).toBe("#/");
      const row = page.locator("section").filter({ hasText: "Outside the service area" });
      await row.getByText("Ask the school for help", { exact: true }).press("Enter");
      await row.getByRole("button", { name: "Copy request details", exact: true }).press("Enter");
      await row.getByText("Request details copied.", { exact: true }).waitFor();
      const copied = await page.evaluate(() => window.requestsTest.copied[0]);
      expect(copied).toContain("Route 4 Afternoon"); expect(copied).toContain("Outside the service area");
      expect(copied).toContain("From school");
      expect(copied).not.toContain("Sam Example"); expect(copied).not.toContain("Oak & Pine");
      expect(await page.evaluate(() => window.requestsTest.mutations.length)).toBe(0);
    } finally { await page.close(); }
  });

  it("shows the saved direction and leaves legacy direction unconfirmed", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${url}requests-test?case=legacy`);
      await page.getByText(/Route 17 Morning · Direction unavailable/).waitFor();
      await page.getByText(/Route 4 Afternoon · From school/).waitFor();
      expect(await page.getByText(/Route 17 Morning · To school/).count()).toBe(0);
    } finally { await page.close(); }
  });

  it("clipboard denial leaves selected request details available", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${url}requests-test?case=copy-denied`);
      const row = page.locator("section").filter({ hasText: "Outside the service area" });
      await row.getByText("Ask the school for help", { exact: true }).press("Enter");
      await row.getByRole("button", { name: "Copy request details", exact: true }).press("Enter");
      await row.getByText("Couldn't copy. Select the request details above and copy them manually.", { exact: true }).waitFor();
      expect(await row.innerText()).toContain("Submitted");
      expect(await page.evaluate(() => window.requestsTest.copied.length)).toBe(0);
    } finally { await page.close(); }
  });
});
