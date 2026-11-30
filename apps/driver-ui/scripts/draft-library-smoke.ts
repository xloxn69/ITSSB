/** Real kiosk shell with 27 fictional drafts and bounded local-service pages. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";
import type { DraftFilter, DraftLibraryItem } from "../src/draftLibrary";
const NOW = Date.UTC(2026, 10, 30, 12);
const states = ["submitted", "not_submitted", "pending", "refused", "approved", "rejected", "unknown"] as const;
const drafts: DraftLibraryItem[] = Array.from({ length: 27 }, (_, i) => ({
  draftId: `example_${i}`, name: `Example route ${String(i).padStart(2, "0")}`, direction: "to_school", status: "finished",
  submission: states[i % states.length]!, startedAtMs: NOW - (27 - i) * 60000, finishedAtMs: NOW - (27 - i) * 60000 + 1000,
  pointCount: 3, gapCount: 0, lastPointCapturedAtMs: NOW - 60000, stopCount: 2, archived: false,
}));
function matches(d: DraftLibraryItem, filter: DraftFilter): boolean {
  if (filter === "archived") return d.archived;
  if (d.archived) return false;
  if (filter === "all") return true;
  if (filter === "attention") return ["refused", "rejected", "unknown"].includes(d.submission);
  if (filter === "draft") return d.submission === "not_submitted";
  if (filter === "waiting") return ["pending", "submitted"].includes(d.submission);
  return d.submission === filter;
}
const server = await createServer({ server: { port: 5185, strictPort: true } }); await server.listen();
const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(4000);
const out = process.env.DRAFT_LIBRARY_SCREENSHOTS; if (out) mkdirSync(out, { recursive: true });
let failed = false, reviewReads = 0;
const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
await page.route("**/api/**", async route => {
  const url = new URL(route.request().url()), path = url.pathname; let body: unknown = {};
  if (path === "/api/session") body = { csrfToken: "fictional", driver: { driverId: "demo", displayName: "Dana Driver" }, drivers: [], routes: [], lockoutRemainingS: 0 };
  if (path === "/api/status") body = snapshot({ generatedAtMs: Date.now(), motion: { state: "stopped", parked: true }, session: { unlocked: true, driverName: "Dana Driver" }, capabilities: { recordRoute: { available: true } } });
  if (path === "/api/recordings/library") {
    if (failed) { await route.abort(); return; }
    const filter = (url.searchParams.get("filter") ?? "all") as DraftFilter, offset = Number(url.searchParams.get("cursor") ?? 0);
    const rows = drafts.filter(d => matches(d, filter)).toReversed();
    body = { drafts: rows.slice(offset, offset + 2), total: rows.length, nextCursor: offset + 2 < rows.length ? String(offset + 2) : null };
  } else if (path === "/api/recordings/review-status") { reviewReads++; body = { drafts: drafts.slice(-20), checked: true, problem: null }; }
  else if (path === "/api/recordings") body = { drafts: drafts.slice(-20) };
  else if (path.endsWith("/archive")) { const d = drafts.find(d => d.draftId === path.split("/")[3])!; d.archived = route.request().postDataJSON().archived; body = { archived: d.archived }; }
  else if (path.startsWith("/api/recordings/")) body = { ...drafts.find(d => d.draftId === path.split("/")[3]), path: [], stops: [] };
  await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
});
async function capture(name: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    if (out) await page.screenshot({ path: join(out, `${name}-${colorScheme}.png`) });
    assert.equal(await page.locator(".page").evaluate(el => el.scrollHeight > el.clientHeight + 1), false, `${name}/${colorScheme} fits without scrolling`);
    const outside = await page.locator("button").evaluateAll(buttons => buttons.filter(el => { const r = el.getBoundingClientRect(); return r.width && r.height && (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth); }).map(el => el.textContent));
    assert.deepEqual(outside, [], `${name}/${colorScheme} controls fit`);
  }
}
async function filter(name: string): Promise<void> {
  await page.getByRole("combobox", { name: "Saved route filter" }).selectOption({ label: name });
  await page.getByText(new RegExp(`^\\d+ ${name.toLowerCase()} routes? · Page 1$`)).waitFor();
  await page.locator(".draft-library-rows .item").first().waitFor();
}
try {
  await page.goto("http://localhost:5185");
  if (process.env.SCREENSHOT_FONT) await page.addStyleTag({ content: `:root { --font-family: ${process.env.SCREENSHOT_FONT}; }` });
  await page.locator('[data-screen="D05"]').waitFor();
  await page.getByRole("button", { name: "Saved routes", exact: true }).click();
  const seen = new Set<string>();
  for (let n = 1; n <= 14; n++) {
    await page.getByText(`27 all saved routes · Page ${n}`, { exact: true }).waitFor();
    // A status poll may clear the page between the header check and reading rows.
    // Read a populated page atomically rather than counting a loading frame as empty.
    const names = await page.waitForFunction(count => {
      const labels = [...document.querySelectorAll(".item .name")].map(el => el.textContent ?? "");
      return labels.length === count ? labels : null;
    }, n === 14 ? 1 : 2).then(handle => handle.jsonValue());
    assert.ok(names);
    for (const name of names) seen.add(name);
    await capture(`library-page-${n}`);
    if (n < 14) await page.getByRole("button", { name: "Next routes", exact: true }).click();
  }
  assert.equal(seen.size, 27); assert.ok(seen.has("Example route 00")); assert.ok(reviewReads > 0);
  await page.getByRole("button", { name: "Refresh library", exact: true }).click(); await page.getByText("27 all saved routes · Page 14", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Previous routes", exact: true }).click(); await page.getByText("27 all saved routes · Page 13", { exact: true }).waitFor();
  for (const label of ["Needs attention", "Draft", "Waiting", "Approved", "Not approved"]) { await filter(label); await capture(`filter-${label.toLowerCase().replaceAll(" ", "-")}`); }
  await filter("Approved"); const archivedName = await page.locator(".item .name").first().innerText();
  await page.getByRole("button", { name: "Archive", exact: true }).first().click(); await page.getByText("Archived on this bus. The original is retained.", { exact: true }).waitFor();
  await filter("Archived"); assert.equal(await page.locator(".item .name").first().innerText(), archivedName); await capture("archived");
  await page.getByRole("button", { name: "Restore", exact: true }).click(); await page.getByText("No routes in this filter.", { exact: true }).waitFor(); await capture("restored-empty-archive");
  await filter("Waiting"); assert.equal(await page.getByRole("button", { name: "Archive", exact: true }).count(), 0);
  failed = true; await page.getByRole("button", { name: "Refresh library", exact: true }).click(); await page.getByRole("button", { name: "Retry library", exact: true }).waitFor();
  assert.equal(await page.getByText("No routes in this filter.", { exact: true }).count(), 0); await capture("library-unavailable");
  failed = false; await page.getByRole("button", { name: "Retry library", exact: true }).click(); await page.locator(".item .name").first().waitFor(); await capture("library-recovered");
  assert.deepEqual(errors, []); console.log("PASS: 27 drafts, all filters, retained page, archive/restore, unresolved guards, error/retry and panel fit");
} finally { await page.close(); await browser.close(); await server.close(); }
