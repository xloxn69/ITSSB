import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Real issuance and recipient pages with fictional school sources; sign-in is simulated.
const harness = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {StaffApp} from '/src/staff/StaffApp.tsx';
import {FamilyApp} from '/src/family/FamilyApp.tsx';
import {staffFixtureSource} from '/src/dev/staffFixtures.ts';
import {withPagedInventory} from '/src/dev/pagedInventoryFixtures.ts';
import {familyFlowSource} from '/src/dev/familyFlowFixtures.ts';
import {installStyles} from '/src/styles.ts';
import jsQR from 'jsqr';
installStyles();
const calls=[], copied=[];let copyFails=false;
Object.defineProperty(navigator,'clipboard',{value:{async writeText(text){if(copyFails)throw Error('Clipboard refused');copied.push(text);}}});
const base=withPagedInventory(staffFixtureSource('staff'));
const source={...base,async act(name,args){calls.push({name,args});return base.act(name,args);}};
window.invitationHandoffTest={calls,copied,failCopy(){copyFails=true;},decode:jsQR};
function App(){const [signedIn,setSignedIn]=useState(false);
 return location.pathname==='/handoff-test'?<StaffApp source={source}/>:signedIn?
 <FamilyApp source={familyFlowSource('default')} track={<p>Fictional tracking</p>}/>:
 <button onClick={()=>setSignedIn(true)}>Fictional sign in</button>;}
createRoot(document.getElementById('root')).render(<main className="shell"><App/></main>);
`;

declare global {
  interface Window {
    invitationHandoffTest: {
      calls: { name: string; args: Record<string, unknown> }[];
      copied: string[];
      failCopy(): void;
      decode: typeof import("jsqr").default;
    };
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("one-time invitation handoff", () => {
  let browser: Browser;
  let server: ViteDevServer;
  let url: string;
  beforeAll(async () => {
    server = await createServer({ configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      // Other mounted suites run their own servers concurrently; never share rewritten dependency files.
      cacheDir: "node_modules/.vite-invitation-handoff",
      optimizeDeps: { noDiscovery: true, include: ["react", "react-dom/client", "react/jsx-dev-runtime", "jsqr", "qrcode-generator", "convex/server"] },
      server: { host: "127.0.0.1", port: 0 }, plugins: [{ name: "handoff-test",
        resolveId: id => id === "/handoff-test.tsx" ? id : undefined,
        load: id => id === "/handoff-test.tsx" ? harness : undefined,
        configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
          if (!["/handoff-test", "/join", "/link", "/join-staff"].includes(new URL(req.url!, "http://fixture.invalid").pathname)) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(await vite.transformIndexHtml(req.url!, '<div id="root"></div><script type="module" src="/handoff-test.tsx"></script>'));
        }); } }] });
    await server.listen(); url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function issue(page: Page, purpose: "route" | "guardian" | "staff") {
    page.setDefaultTimeout(3500);
    page.on("pageerror", error => console.error("Handoff page:", error.message));
    page.on("response", response => { if (response.status() >= 400) console.error("Handoff response:", response.status(), response.url()); });
    await page.goto(`${url}handoff-test#/staff/${purpose === "route" ? "invitations" : purpose === "staff" ? "team" : "students"}`);
    if (purpose === "route") {
      await page.locator('section[aria-labelledby="new-invite"] select').first().selectOption("demo_route_017");
      await page.getByRole("button", { name: "Create invitation", exact: true }).click();
    } else if (purpose === "staff") {
      await page.getByLabel("Their name", { exact: true }).fill("Jamie Fictional");
      await page.getByRole("button", { name: "Create code", exact: true }).click();
    } else {
      await page.getByRole("button", { name: "Create guardian invitation", exact: true }).first().click();
    }
    await page.locator(".code-display").waitFor();
    return (await page.locator(".code-display").innerText()).replaceAll("-", "");
  }

  for (const purpose of ["route", "guardian", "staff"] as const) {
    it(`${purpose}: copies exact code and purpose-specific link; recipient resumes after sign-in`, async () => {
      const page = await browser.newPage();
      try {
        const code = await issue(page, purpose);
        await page.getByRole("button", { name: "Copy code", exact: true }).click();
        await page.getByText("Code copied.", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Copy invitation link", exact: true }).click();
        await page.getByText("Invitation link copied.", { exact: true }).waitFor();
        const copied = await page.evaluate(() => window.invitationHandoffTest.copied);
        expect(copied[0]!.replaceAll("-", "")).toBe(code);
        const link = new URL(copied[1]!);
        expect(link.origin).toBe(new URL(url).origin);
        expect(link.pathname).toBe(purpose === "route" ? "/join" : purpose === "guardian" ? "/link" : "/join-staff");
        expect(link.searchParams.get("token")).toBe(code);
        const receiver = await browser.newPage();
        try {
          await receiver.goto(link.href);
          await receiver.getByRole("button", { name: "Fictional sign in", exact: true }).click();
          const field = receiver.getByLabel(purpose === "route" ? "Route code" : purpose === "guardian" ? "Guardian code" : "Staff invitation code", { exact: true });
          await field.waitFor();
          expect((await field.inputValue()).replaceAll("-", "")).toBe(code);
          expect(receiver.url()).not.toContain("token=");
          expect(receiver.url()).toContain(purpose === "route" ? "#/join" : purpose === "guardian" ? "#/link" : "#/join-staff");
        } finally { await receiver.close(); }
      } finally { await page.close(); }
    });

    it(`${purpose}: print contains only this invitation and a decodable QR`, async () => {
      const page = await browser.newPage();
      try {
        const code = await issue(page, purpose);
        await page.getByRole("button", { name: "Print QR", exact: true }).waitFor();
        const popupPromise = page.waitForEvent("popup");
        await page.getByRole("button", { name: "Print QR", exact: true }).click();
        const print = await popupPromise;
        try {
          await print.locator("svg").waitFor();
          const printed = await print.locator("body").innerText();
          expect(printed.replaceAll("-", "")).toContain(code);
          expect(printed).toMatch(/Expires/);
          expect(await print.locator("svg").count()).toBe(1);
          expect(await print.evaluate(() => opener === null)).toBe(true);
          const svg = await print.locator("svg").evaluate(node => new XMLSerializer().serializeToString(node));
          const decoded = await page.evaluate(async svgText => {
            const img = new Image(); img.src = "data:image/svg+xml;base64," + btoa(svgText); await img.decode();
            const canvas = document.createElement("canvas"); canvas.width = canvas.height = 600;
            const ctx = canvas.getContext("2d")!; ctx.drawImage(img, 0, 0, 600, 600);
            return window.invitationHandoffTest.decode(ctx.getImageData(0, 0, 600, 600).data, 600, 600)?.data;
          }, svg);
          expect(new URL(decoded!).searchParams.get("token")).toBe(code);
          expect(printed).not.toContain("Staff sections");
          expect(printed).not.toContain("Buses & devices");
        } finally { await print.close(); }
      } finally { await page.close(); }
    });
  }

  it("clipboard refusal keeps a selectable code and reports that copying failed", async () => {
    const page = await browser.newPage();
    try {
      const code = await issue(page, "route");
      await page.evaluate(() => window.invitationHandoffTest.failCopy());
      await page.getByRole("button", { name: "Copy code", exact: true }).click();
      await page.getByText("Couldn't copy. Select the code below and copy it manually.", { exact: true }).waitFor();
      expect((await page.locator(".code-display").innerText()).replaceAll("-", "")).toBe(code);
      expect(await page.evaluate(() => window.invitationHandoffTest.copied.length)).toBe(0);
    } finally { await page.close(); }
  });

  it("changing the issuance form does not relabel the saved invitation", async () => {
    const page = await browser.newPage();
    try {
      await issue(page, "staff");
      await page.getByLabel("Their name", { exact: true }).fill("Casey Fictional");
      await page.getByText("For Jamie Fictional", { exact: true }).waitFor();
      expect(await page.getByText("For Casey Fictional", { exact: true }).count()).toBe(0);
      expect(await page.evaluate(() => window.invitationHandoffTest.calls.length)).toBe(1);
    } finally { await page.close(); }
  });

  it("blocked printing explains recovery without creating another invitation", async () => {
    const page = await browser.newPage();
    try {
      const code = await issue(page, "route");
      await page.evaluate(() => { window.open = () => null; });
      await page.getByRole("button", { name: "Print QR", exact: true }).click();
      await page.getByText("Couldn't open printing. Copy the code or invitation link instead.", { exact: true }).waitFor();
      expect((await page.locator(".code-display").innerText()).replaceAll("-", "")).toBe(code);
      expect(await page.evaluate(() => window.invitationHandoffTest.calls.length)).toBe(1);
    } finally { await page.close(); }
  });

  it("shows the one-time handoff after issuance without requiring another scroll", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await issue(page, "guardian");
      const button = page.getByRole("button", { name: "Copy code", exact: true });
      const box = await button.boundingBox();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(844);
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Guardian invitation");
    } finally { await page.close(); }
  });
});
