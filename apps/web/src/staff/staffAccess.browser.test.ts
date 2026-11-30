import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

// Real mounted access form; identities and server answers are fictional.
const harness = `
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { StaffAccessCard } from '/src/staff/StaffAccessDirectory.tsx';
import { installStyles } from '/src/styles.ts';
installStyles();
const root = createRoot(document.getElementById('root'));
const member = { userId:'fictional-casey', displayName:'Casey Staff', access:new URLSearchParams(location.search).get('access'), capability:'all_staff_operations', isCurrentUser:false, lastChange:null };
const calls = [];
const source = { mutate: async (name, args) => {
  calls.push({...args});
  if (args.access === member.access) return { schemaVersion:1, status:'refused', code:'already_in_state', serverNowMs:1000, message:'Access already has that state. Review the current directory.' };
  throw Error('The form attempted to reverse the other administrator’s access change');
} };
function render() { root.render(<main className="shell"><StaffAccessCard source={source} member={{...member}}/></main>); }
window.staffAccessTest = { calls, change: async (access) => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(async () => { member.access = access; render(); }); }
  finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
} };
render();
`;

declare global {
  interface Window {
    staffAccessTest: { calls: { access: string; requestId: string; reason: string }[]; change(access: string): Promise<void> };
  }
}

describe.runIf(process.env.ITSSB_BROWSER_TESTS === "1")("mounted staff access intent", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let url: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: new URL("../../vite.config.ts", import.meta.url).pathname,
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{ name: "staff-access-test", resolveId: (id) => id === "/staff-access-test.tsx" ? id : undefined,
        load: (id) => id === "/staff-access-test.tsx" ? harness : undefined,
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/staff-access-test?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(await vite.transformIndexHtml(req.url, '<div id="root"></div><script type="module" src="/staff-access-test.tsx"></script>'));
          });
        } }],
    });
    await server.listen();
    url = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  }, 30_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });

  for (const original of ["active", "inactive"] as const) {
    for (const width of [390, 1280]) {
      for (const colorScheme of ["light", "dark"] as const) {
        const verb = original === "active" ? "Deactivate" : "Reactivate";
        const intended = original === "active" ? "inactive" : "active";
        const label = `${verb.toLowerCase()}-${width}-${colorScheme}`;
        it(`keeps ${label} after another administrator changes access`, async () => {
          const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme });
          page.setDefaultTimeout(4000);
          try {
            await page.goto(`${url}staff-access-test?access=${original}`);
            await page.getByRole("button", { name: `${verb} access`, exact: true }).click();
            await page.getByLabel("Reason (no student details)").fill("Assignment changed");
            await page.getByLabel("Type Casey Staff to confirm").fill("Casey Staff");
            await page.evaluate((access) => window.staffAccessTest.change(access), intended);
            await page.locator("button[type=submit]").click();
            expect(await page.evaluate(() => window.staffAccessTest.calls)).toEqual([
              expect.objectContaining({ access: intended, reason: "Assignment changed", requestId: expect.any(String) }),
            ]);
            await page.getByText("Access already has that state. Review the current directory.", { exact: true }).waitFor();
            if (process.env.STAFF_ACCESS_SCREENSHOTS) await page.screenshot({ path: `${process.env.STAFF_ACCESS_SCREENSHOTS}/${label}.png`, fullPage: true });
          } finally { await page.close(); }
        });
      }
    }
  }
});
