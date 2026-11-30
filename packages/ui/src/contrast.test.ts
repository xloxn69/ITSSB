import { describe, expect, it } from "vitest";
import { type ColorToken, colors, driverColors } from "./tokens.js";

/** WCAG 2.x relative luminance and contrast ratio. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const surfaces: ColorToken[] = ["background", "surface", "surfaceRaised", "surfaceMuted"];
const textTokens: ColorToken[] = ["textPrimary", "textSecondary", "textTertiary", "brandText"];
const status = ["Fresh", "Aging", "Stale", "NoGps", "Offline"] as const;

describe.each(["light", "dark"] as const)("contrast, %s", (theme) => {
  const c = colors[theme];

  it.each(textTokens)("%s is AA text (4.5:1) on every surface", (token) => {
    for (const s of surfaces) expect(contrast(c[token], c[s]), `${token} on ${s}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(status)("status %s is AA text on every surface and on its own wash", (name) => {
    const fg = c[`status${name}`];
    for (const s of [...surfaces, `status${name}Wash` as const]) {
      expect(contrast(fg, c[s]), `status${name} on ${s}`).toBeGreaterThanOrEqual(4.5);
    }
    // Primary text stays readable on every wash (banners).
    expect(contrast(c.textPrimary, c[`status${name}Wash`])).toBeGreaterThanOrEqual(7);
  });

  it("status unknown is AA text on every surface (its wash is surfaceMuted)", () => {
    for (const s of surfaces) expect(contrast(c.statusUnknown, c[s]), `statusUnknown on ${s}`).toBeGreaterThanOrEqual(4.5);
  });

  it("control edges are visible (3:1) against the page and cards", () => {
    for (const s of ["background", "surface"] as const) expect(contrast(c.borderStrong, c[s])).toBeGreaterThanOrEqual(3);
  });

  it("ink on brand yellow is AA, and the route line is a visible mark (3:1)", () => {
    expect(contrast(c.onBrand, c.brand)).toBeGreaterThanOrEqual(4.5);
    for (const s of ["surface", "background"] as const) expect(contrast(c.route, c[s])).toBeGreaterThanOrEqual(3);
  });
});

it("never uses brand yellow as light-mode text (it is a fill only)", () => {
  // Fix: use brandText for links and tints; brand is for fills with onBrand on top.
  expect(contrast(colors.light.brand, colors.light.surface)).toBeLessThan(4.5);
  expect(colors.light.brandText).not.toBe(colors.light.brand);
});


it.each(["light", "dark"] as const)("driver cockpit controls are AA in %s", (theme) => {
  const c = driverColors[theme];
  expect(contrast(c.onNavy, c.navy)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(c.navMuted, c.navy)).toBeGreaterThanOrEqual(4.5);
  for (const fill of [c.action, c.actionTop]) expect(contrast(c.onAction, fill)).toBeGreaterThanOrEqual(4.5);
  for (const fill of [c.record, c.recordTop]) expect(contrast(c.onRecord, fill)).toBeGreaterThanOrEqual(4.5);
  for (const surface of [c.background, c.surface, c.surfaceMuted]) {
    expect(contrast(colors[theme].textPrimary, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors[theme].textSecondary, surface)).toBeGreaterThanOrEqual(4.5);
  }
});
