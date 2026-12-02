import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Actual family shell and tracking store, with fictional development sources.
const harness = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { FamilyApp } from '/src/family/FamilyApp.tsx';
import { TrackPage } from '/src/family/TrackPage.tsx';
import { Shell } from '/src/Shell.tsx';
import { fixtureSource } from '/src/dev/fixtureSource.ts';
import { familyFlowSource } from '/src/dev/familyFlowFixtures.ts';
import { TrackStore } from '/src/tracking/store.ts';
import { installStyles } from '/src/styles.ts';
installStyles();
const params = new URLSearchParams(location.search);
const base = fixtureSource('two-students');
const stats = { starts:0, stops:0 };
const source = { ...base, assignments(emit, fail) {
  stats.starts++;
  const stop = base.assignments(emit, fail);
  return () => { stats.stops++; stop(); };
} };
const store = new TrackStore(source);
window.familyNavigationTest = { selected: () => store.selectedAssignmentId, stats };
createRoot(document.getElementById('root')).render(<Shell right={<span>Fictional data</span>}><FamilyApp source={familyFlowSource(params.get('variant') ?? 'default')} track={<TrackPage store={store} onSignIn={()=>{}}/>}/></Shell>);
`;

declare global {
  interface Window {
    familyNavigationTest: { selected(): string | null; stats: { starts: number; stops: number } };
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("family return navigation", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "family-navigation-test", resolveId: (id) => id === "/family-navigation-test.tsx" ? id : undefined,
        load: (id) => id === "/family-navigation-test.tsx" ? harness : undefined,
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/family-navigation-test?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/family-navigation-test.tsx"></script>'));
          });
        } }],
    });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  it("returns from a guardian task to Track without resetting the selected child", async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    try {
      await page.goto(`${url}family-navigation-test?variant=guardian#/`);
      await page.getByRole("button", { name: "Jordan Example", exact: true }).click();
      expect(await page.evaluate(() => window.familyNavigationTest.selected())).toBe("demo_assignment_002");
      await page.getByRole("link", { name: "Link a student", exact: true }).click();
      await page.getByLabel("Your name", { exact: true }).fill("Pat Example");
      await page.getByRole("link", { name: "Track", exact: true }).click();
      expect(await page.getByRole("button", { name: "Jordan Example", exact: true }).getAttribute("aria-pressed")).toBe("true");
      expect(await page.evaluate(() => window.familyNavigationTest.stats)).toEqual({ starts:1, stops:0 });
      await page.goBack();
      expect(await page.getByLabel("Your name", { exact: true }).inputValue()).toBe("Pat Example");
      await page.getByRole("link", { name: "ITSSB home", exact: true }).click();
      expect(await page.getByRole("button", { name: "Jordan Example", exact: true }).getAttribute("aria-pressed")).toBe("true");
    } finally { await page.close(); }
  });

  for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) {
    it(`keeps the staff brand inside staff navigation at ${width} ${colorScheme}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme });
      page.setDefaultTimeout(4000);
      try {
        await page.goto(`${url}?fixture=staff#/staff/routes`);
        if (width < 1024) await page.getByRole("button", { name: /^Sections/ }).click();
        await page.getByRole("navigation", { name: "Staff sections", exact: true }).getByRole("link", { name: "Buses & devices", exact: true }).click();
        const home = page.getByRole("link", { name: "ITSSB home", exact: true });
        expect(await home.getAttribute("href")).toBe("#/staff/overview");
        await home.click();
        await page.waitForURL("**#/staff/overview");
        await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
        if (width < 1024) await page.getByRole("button", { name: /^Sections/ }).click();
        expect(await page.getByRole("navigation", { name: "Staff sections", exact: true }).getByRole("link", { name: "Overview", exact: true }).getAttribute("aria-current")).toBe("page");
        if (process.env.FAMILY_NAV_SCREENSHOTS) await page.screenshot({ path: `${process.env.FAMILY_NAV_SCREENSHOTS}/staff-brand-${width}-${colorScheme}.png`, fullPage: true });
        await page.evaluate(() => { location.hash = "#/join"; });
        await page.waitForFunction(() => document.querySelector(".brand")?.getAttribute("href") === "#/");
        await page.evaluate(() => { location.hash = "#/staff/devices"; });
        await page.waitForFunction(() => document.querySelector(".brand")?.getAttribute("href") === "#/staff/overview");
      } finally { await page.close(); }
    });
    it(`reaches Track from family task states at ${width} ${colorScheme}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme });
      page.setDefaultTimeout(4000);
      try {
        for (const [state, route, variant] of [["join-expired", "join", "default"], ["join-sent", "join", "default"], ["link", "link", "default"], ["link-sent", "link", "default"], ["requests-empty", "requests", "empty"], ["checkin-guardian", "checkin", "guardian"], ["join-staff", "join-staff", "default"]] as const) {
          await page.goto(`${url}family-navigation-test?variant=${variant}#/${route}`);
          await page.locator('nav[aria-label="Family actions"]').waitFor();
          if (state === "join-expired") {
            await page.getByLabel("Route code", { exact: true }).fill("EXPAAAAAAAAAAAAAAAAA");
            await page.getByRole("heading", { name: "This route code has expired", exact: true }).waitFor();
          }
          if (state.endsWith("-sent")) {
            await page.getByLabel(route === "join" ? "Route code" : "Guardian code", { exact: true }).fill("AAAABBBBCCCCDDDDEEEE");
            if (route === "join") await page.getByLabel("I'm a student joining my route", { exact: true }).check();
            await page.getByLabel(route === "join" ? "Student's name" : "Your name", { exact: true }).fill("Pat Example");
            if (route === "join") {
              await page.getByLabel("Home address", { exact: false }).fill("12 Fictional Lane");
              await page.locator('input[name="stop"]').first().check();
            }
            await page.getByRole("button", { name: route === "join" ? "Send request" : "Send link request", exact:true }).click();
            await page.getByRole("heading", { name:"Request sent", exact:true }).waitFor();
          }
          if (process.env.FAMILY_NAV_SCREENSHOTS) await page.screenshot({ path:`${process.env.FAMILY_NAV_SCREENSHOTS}/${state}-${width}-${colorScheme}.png`, fullPage:true });
          await page.getByRole("link", { name: "Track", exact: true }).click();
          await page.getByRole("button", { name: "Jordan Example", exact: true }).waitFor();
          expect(await page.getByRole("link", { name: "Track", exact: true }).getAttribute("aria-current")).toBe("page");
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
        if (process.env.FAMILY_NAV_SCREENSHOTS) await page.screenshot({ path:`${process.env.FAMILY_NAV_SCREENSHOTS}/track-${width}-${colorScheme}.png`, fullPage:true });
      } finally { await page.close(); }
    });
  }
});
