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
  "unlock-shift-ended",
  "unlock-shift-ended-unanswered",
  "unlock-shift-ended-unsent",
  "unlock-shift-ended-not-sent",
  "unlock-shift-ended-resend",
  "unlock-shift-ended-refused",
  "unlock-shift-ended-confirmed",
  "unlock-shift-withdrawn",
  "dashboard",
  "dashboard-recording",
  "dashboard-no-shift",
  "dashboard-last-trip-issue",
  "dashboard-shift-ended",
  "dashboard-shift-withdrawn",
  "dashboard-locked",
  "dashboard-map-no-trip",
  "dashboard-map-no-trip-no-gps",
  "dashboard-map-loading",
  "dashboard-long-trip-identity",
  "dashboard-long-trip-disabled-roster",
  "dashboard-map-no-gps",
  "dashboard-map-denied",
  "dashboard-map-shift-ended",
  "dashboard-active",
  "dashboard-long-labels",
  "dashboard-long-stale",
  "record-new",
  "recording",
  "edit-stops",
  "preflight",
  "preflight-shift-short",
  "preflight-recording",
  "driving-live",
  "driving-failure",
  "driving-shift-ending",
  "driving-offline",
  "driving-no-gps",
  "end-confirm",
  "end-long-trip-identity",
  "end-confirm-refused",
  "end-confirm-waiting",
  "end-confirm-details",
  "summary",
  "summary-unknown",
  "offline",
  "qr-check-in",
  "qr-long-trip-identity",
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
  "correction-changed",
  "correction-unanswered",
  "dashboard-changes",
  "dashboard-cancelled",
  "summary-cancelled",
  "summary-cancelled-after-end",
  "storage-warning",
  "storage-critical",
  "storage-warning-unknown-disk",
  "storage-critical-unknown-disk",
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
      const narrowMap = state === "dashboard-long-trip-disabled-roster";
      if (narrowMap) await page.route("https://tile.openstreetmap.org/**", route => route.abort());
      await page.goto(`http://localhost:${port}/gallery.html?state=${state}`);
      await page.waitForSelector("body[data-ready=true]");
      if (process.env.SCREENSHOT_FONT) await page.addStyleTag({ content: `:root { --font-family: ${process.env.SCREENSHOT_FONT}; }` });
      async function capture(suffix = ""): Promise<void> {
        if (state === "review-library") {
          const shell = page.locator(".gallery-shell");
          if (await shell.locator(":scope > header.bar").count() !== 1 ||
              await shell.locator(":scope > .bottom-nav").count() !== 1 ||
              await shell.getByRole("button", { name: "Saved routes", exact: true }).getAttribute("aria-current") !== "page") {
            throw Error("Saved-route gallery pages must retain the production banner and selected navigation. Keep the shell while paging.");
          }
        }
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
        if (state.startsWith("dashboard-long-trip-") && await page.locator(".journey-panel").evaluate(panel => {
          const caption = panel.querySelector(".trip-identity-wide");
          const bounds = panel.getBoundingClientRect();
          const content = caption?.getBoundingClientRect();
          const map = panel.querySelector(".live-map-slot")?.getBoundingClientRect();
          const age = panel.querySelector(".map-bus span")?.getBoundingClientRect();
          const credit = panel.querySelector(".leaflet-control-attribution")?.getBoundingClientRect();
          if (!content || !map || !age || !credit || !caption?.textContent?.includes("W".repeat(100))) return true;
          const overlap = (a: DOMRect, b: DOMRect) =>
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          const tileNotice = panel.querySelector(".tile-note:not([hidden])")?.getBoundingClientRect();
          if (tileNotice && (overlap(tileNotice, age) || overlap(tileNotice, credit))) return true;
          const overlapsCredit = overlap(age, credit);
          return content.top < map.bottom - 1 || content.bottom > bounds.bottom || content.right > bounds.right ||
            age.top < map.top - 1 || age.bottom > map.bottom + 1 ||
            age.left < map.left - 1 || age.right > map.right + 1 || overlapsCredit;
        })) overflow.push("long trip identity or map position age is missing or clipped");
        if (["qr-long-trip-identity", "end-long-trip-identity"].includes(state) && await page.locator(".page").evaluate(panel => {
          const caption = panel.querySelector(".trip-identity");
          const bounds = panel.getBoundingClientRect();
          const content = caption?.getBoundingClientRect();
          return !content || !caption?.textContent?.includes("W".repeat(100)) ||
            content.right > bounds.right || content.bottom > bounds.bottom;
        })) overflow.push("long trip caption is missing or clipped");
        if (state === "dashboard-active" && await page.locator(".trip-context .eyebrow").textContent() !== "Route 17 Morning (demo)") {
          overflow.push("Home's trip card disagrees with the accepted route");
        }
        if (state === "dashboard-map-denied" && await page.locator(".trip-identity-wide").count()) {
          overflow.push("trip identity remains visible after access was refused");
        }
        if (overflow.length) failures.push(`${state}${suffix} (${colorScheme}): ${overflow.join("; ")}`);
      }
      const checkWideFit = !process.env.SCREENSHOT_FONT && [
        "dashboard-long-trip-identity", "dashboard-long-trip-disabled-roster", "dashboard-cancelled", "diagnostics-measured", "diagnostics-unavailable",
      ].includes(state);
      async function captureFit(suffix = ""): Promise<void> {
        await capture(suffix);
        if (!checkWideFit) return;
        const fallback = await page.addStyleTag({ content: ":root { --font-family: Menlo, monospace; }" });
        try {
          await capture(`${suffix}-wide-font`);
        } finally {
          await fallback.evaluate(style => style.remove());
        }
      }
      if (narrowMap) {
        await page.locator(".tile-note:not([hidden])").waitFor();
        const age = await page.locator(".map-bus.current span").textContent();
        if (!await page.getByRole("button", { name: /^Show QR Code, unavailable/ }).isDisabled() ||
            !await page.getByRole("button", { name: /^Show Students, unavailable/ }).isDisabled() ||
            !age?.startsWith("GPS · ")) {
          throw Error("Narrow Home map fixture must retain GPS while the QR and roster controls are unavailable.");
        }
      }
      await captureFit();
      if (narrowMap) await page.unroute("https://tile.openstreetmap.org/**");
      if (state === "end-long-trip-identity") {
        const fallback = await page.addStyleTag({ content: ":root { --font-family: Menlo, monospace; }" });
        await capture("-wide-caption");
        await fallback.evaluate(style => style.remove());
      }
      // Exercise production view wiring, not only its pure wording helpers.
      if (state === "end-confirm") {
        const trip = page.locator(".check.lv-unknown").filter({ hasText: "Locations" });
        if (!await trip.count()) throw Error("Older devices must show unknown active-trip totals.");
      }
      if (state === "end-confirm-refused" && !await page.locator(".check.lv-problem").filter({ hasText: "0 waiting · 3 refused" }).count()) throw Error("This trip's refused locations need attention even with zero waiting.");
      if (state === "end-confirm-waiting" && !await page.locator(".check.lv-warn").filter({ hasText: "2 waiting · 0 refused" }).count()) throw Error("Show the current trip's waiting locations separately from older trips.");
      if (state === "end-confirm-details" && !await page.getByText("All trips on this bus", { exact: true }).count()) throw Error("Keep the device-wide queue in details.");
      if (state.startsWith("preflight")) {
        for (const label of ["Roster", "Storage"]) {
          if (!await page.locator(".check.lv-unknown").filter({ hasText: label }).count()) throw Error(`${label} is not verified by this snapshot.`);
        }
        if (state === "preflight-recording" && !await page.getByRole("button", { name: "Start run", exact: true }).isDisabled()) throw Error("Finish the active recording before Start can be enabled.");
      }
      if (state === "summary-unknown" && !await page.locator(".check.lv-unknown").filter({ hasText: "Positions" }).count()) throw Error("Omitted trip acceptance counts must not be green.");
      if (["detail", "detail-confirm-remove", "correction"].includes(state)) {
        await page.goto(`http://localhost:${port}/gallery.html?state=${state}&maximumText=1`);
        await page.waitForSelector("body[data-ready=true]");
        if (process.env.SCREENSHOT_FONT) await page.addStyleTag({ content: `:root { --font-family: ${process.env.SCREENSHOT_FONT}; }` });
        if ((await page.getByRole("textbox").inputValue()).length !== 200) throw Error("Maximum text fixture must retain the full editable value.");
        await capture("-maximum-text");
      }
      const pagers = await page.locator(".pager").count();
      for (let list = 0; list < pagers; list++) {
        let n = 1;
        const next = () => page.locator(".pager").nth(list).getByRole("button", { name: state === "review-library" ? "Next routes" : "Next", exact: true });
        while (await next().isEnabled()) {
          if (++n > 100) throw Error(`Pagination did not finish: ${state}`);
          await next().click();
          await captureFit(`-list${list + 1}-page${n}`);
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
