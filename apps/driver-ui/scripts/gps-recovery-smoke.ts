/** Real driver entry point, fictional local API; no receiver or office contact is exercised. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { snapshot } from "../src/testing";

const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
const browser = await chromium.launch();
const out = process.env.GPS_RECOVERY_SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });
let cases = 0;
try {
  for (const colorScheme of ["light", "dark"] as const) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    let phase = "lost";
    const writes: string[] = [];
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().method() !== "GET") writes.push(path);
      const now = Date.now();
      let body: unknown = {};
      if (path === "/api/session") body = { csrfToken: "fictional", driver: { driverId: "example_driver", displayName: "Dana Example" }, drivers: [], routes: [], lockoutRemainingS: 0 };
      if (path === "/api/status") body = snapshot({
        generatedAtMs: now,
        process: { version: "test", uptimeS: 60, bootId: phase === "restarted" ? "example-new-boot" : "example-boot" },
        operatingHelp: phase === "lost" ? undefined : phase === "maximum" ? { busLabel: "M".repeat(60), officeContact: "W".repeat(100) } : phase === "unicode" ? { busLabel: "車".repeat(60), officeContact: "📞".repeat(100) } : { busLabel: "Example Bus 12", officeContact: "Example transport office: dispatch radio channel 2" },
        run: { runId: "example_trip_12", state: "active",
          ...(["configured", "restarted", "restored"].includes(phase) ? { tripIdentity: {
            routeVersionId: "fictional_route", routeLabel: "Fictional Route 17", direction: "from_school",
            busLabel: "Example Bus 12", serviceDate: "2026-11-25",
            serviceTimezone: "America/New_York", startedAtMs: 1795629600000,
          } } : {}) },
        session: { unlocked: true, driverName: "Dana Example" },
        motion: { state: phase === "restored" ? "moving" : "unknown", parked: false },
        gps: { status: phase === "restored" ? "valid" : phase === "restarted" ? "receiver_missing" : "no_fix", gpsd: "connected", receivers: phase === "restarted" ? 0 : 1,
          lastValidFixAgeMs: phase === "restarted" ? null : phase === "restored" ? 100 : 95_000,
          lastValidFixCapturedAtMs: phase === "restarted" ? null : now - (phase === "restored" ? 100 : 95_000) },
      });
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto(server.resolvedUrls!.local[0]!);
    for (const current of ["lost", "configured", "maximum", "unicode", "restarted", "restored"] as const) {
      phase = current;
      await page.locator("[data-screen=D13]").waitFor();
      if (current === "restored") {
        await page.getByRole("heading", { name: "Driving", exact: true }).waitFor();
        if (await page.getByRole("heading", { name: /Trip still active/ }).count()) throw Error("GPS recovery kept old fault guidance");
      } else {
        await page.getByRole("heading", { name: "Trip still active · GPS unavailable", exact: true }).waitFor();
        await page.getByText(current === "configured" || current === "restarted" ? /Fictional Route 17 · From school · Example Bus 12/ : /Trip name unavailable/).waitFor();
        if (await page.getByText("example_trip_12", { exact: false }).count()) throw Error("GPS handoff exposed an opaque trip ID");
        if (current === "lost") await page.getByText(/Office contact not configured/).waitFor();
        else if (current === "unicode") await page.getByText("📞".repeat(100), { exact: true }).waitFor();
        else if (current === "maximum") await page.getByText("W".repeat(100), { exact: true }).waitFor();
        else await page.getByText("Example transport office: dispatch radio channel 2", { exact: true }).waitFor();
        if (current === "restarted") await page.getByText("No usable fix recorded since restart.", { exact: true }).waitFor();
      }
      const unsafe = await page.getByRole("button", { name: /End run|Show students|At this stop|Record route|Start route/i }).count();
      if (unsafe || writes.length) throw Error(`${current}: GPS recovery exposed an unsafe command`);
      const overflow = await page.locator(".page").evaluate(el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
      const clipped = await page.locator(".journey-panel").evaluate(el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
      if (clipped) {
        if (out) await page.screenshot({ path: join(out, `${current}-${colorScheme}-clipped.png`) });
        throw Error(`${current}: recovery panel clips permitted configuration: ${JSON.stringify(await page.locator(".journey-panel").evaluate(el => ({ width: el.clientWidth, scrollWidth: el.scrollWidth, height: el.clientHeight, scrollHeight: el.scrollHeight })))}`);
      }
      if (overflow) throw Error(`${current}: read-only recovery overflows the Pi panel`);
      if (out) await page.screenshot({ path: join(out, `${current}-${colorScheme}.png`) });
      cases++;
    }
    if (errors.length) throw Error(errors.join("\n"));
    await page.close();
  }
  console.log(`PASS: ${cases} GPS-loss, office-contact, restart and recovery cases; motion locks preserved`);
} finally { await browser.close(); await server.close(); }
