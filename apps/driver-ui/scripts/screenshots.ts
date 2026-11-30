/**
 * Captures every driver-screen student and route-review state from the development gallery
 * (`gallery.html`), light and dark, at the Pi touchscreen size, with
 * fictional data only. Usage: `bun run screenshots [outDir]`. Images are
 * never committed. SCREENSHOT_PORT picks the dev server port; CHROMIUM_PATH
 * an installed headless Chromium.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const STATES = [
  "startup",
  "service-down",
  "unlock",
  "dashboard",
  "dashboard-locked",
  "dashboard-active",
  "dashboard-long-labels",
  "dashboard-long-stale",
  "record-new",
  "recording",
  "edit-stops",
  "preflight",
  "driving-live",
  "driving-offline",
  "driving-no-gps",
  "end-confirm",
  "summary",
  "offline",
  "qr-check-in",
  "qr-join",
  "qr-refresh-failed",
  "qr-expired",
  "qr-unavailable",
  "roster",
  "roster-pending",
  "roster-stale",
  "roster-rejected",
  "detail",
  "detail-confirm-remove",
  "correction",
  "dashboard-changes",
  "dashboard-cancelled",
  "summary-cancelled",
  "summary-cancelled-after-end",
  "storage-warning",
  "storage-critical",
  "review-library",
  "review-draft",
  "review-pending",
  "review-refused",
  "review-awaiting",
  "review-approved",
  "review-rejected",
  "diagnostics-measured",
  "diagnostics-unavailable",
  "stop-near",
  "stop-far",
  "stop-unknown",
  "report-choose",
  "report-reasons",
  "report-history",
  "report-refused-history",
  "report-pending",
  "report-sent-refused",
];

const outDir = process.argv[2] ?? "build/screenshots";
mkdirSync(outDir, { recursive: true });
let captures = 0;
const failures: string[] = [];
const port = Number(process.env.SCREENSHOT_PORT ?? 5182);
const server = await createServer({ configFile: join(import.meta.dirname, "../vite.config.ts"), server: { port, strictPort: true } });
await server.listen();
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  for (const colorScheme of ["light", "dark"] as const) {
    // The seven-inch Touch Display 2 in landscape.
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme });
    for (const state of STATES) {
      await page.goto(`http://localhost:${port}/gallery.html?state=${state}`);
      await page.waitForSelector("body[data-ready=true]");
      if (process.env.SCREENSHOT_FONT) await page.addStyleTag({ content: `:root { --font-family: ${process.env.SCREENSHOT_FONT}; }` });
      async function capture(suffix = ""): Promise<void> {
        await page.screenshot({ path: join(outDir, `driver-${state}${suffix}-${colorScheme}.png`), fullPage: true });
        captures++;
        const overflow = await page.evaluate(() => {
          const panel = document.querySelector<HTMLElement>(".page");
          const bounds = panel?.getBoundingClientRect();
          const results = [...document.querySelectorAll<HTMLElement>(".page, .btn, .action, .chip, .field, .choice, .item")]
            .filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
            .map((el) => `${el.className}: content ${el.scrollWidth}x${el.scrollHeight}, space ${el.clientWidth}x${el.clientHeight}`);
          const map = document.querySelector(".journey-panel .live-map-slot")?.getBoundingClientRect();
          const stop = document.querySelector(".journey-panel .map-stop")?.getBoundingClientRect();
          if (map && stop && map.bottom > stop.top + 1) results.push("map overlaps next-stop information");
          for (const el of document.querySelectorAll<HTMLElement>("button")) {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 ||
              (el.closest(".page") && bounds && (r.top < bounds.top - 1 || r.bottom > bounds.bottom + 1))) {
              results.push(`control outside screen: ${el.textContent}`);
            }
          }
          return results;
        });
        if (overflow.length) failures.push(`${state}${suffix} (${colorScheme}): ${overflow.join("; ")}`);
      }
      await capture();
      if (["detail", "detail-confirm-remove", "correction"].includes(state)) {
        await page.locator(".field").last().locator("span").last().evaluate(el => {
          el.textContent = "A fictional driver note explaining the change and giving the school enough context to review it. ".repeat(3).slice(0, 200);
        });
        await capture("-maximum-text");
      }
      const pagers = await page.locator(".pager").count();
      for (let list = 0; list < pagers; list++) {
        let n = 1;
        while (await page.locator(".pager").nth(list).getByRole("button", { name: "Next", exact: true }).isEnabled()) {
          if (++n > 100) throw Error(`Pagination did not finish: ${state}`);
          await page.locator(".pager").nth(list).getByRole("button", { name: "Next", exact: true }).click();
          await capture(`-list${list + 1}-page${n}`);
        }
      }
    }
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (failures.length) throw Error(`Pi screen-fit rule failed. Content must fit 1280x720 without scrolling or clipped controls. Split forms or paginate long lists; do not hide overflowing actions.\n${failures.join("\n")}`);
console.log(`Wrote and checked ${captures} screenshots to ${outDir}; every page fits 1280x720.`);
