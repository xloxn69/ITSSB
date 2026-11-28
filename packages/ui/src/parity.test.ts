import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { colors } from "./tokens.js";

/**
 * iOS (ITSSBDesignSystem) and web (this package) are two copies of one token
 * set. This test fails when a color differs between them, so the driver
 * screen, the web apps and the iPhone can't drift apart.
 */
const swiftDir = join(import.meta.dirname, "../../../apps/ios/Packages/ITSSBDesignSystem/Sources/ITSSBDesignSystem");
const swift = readFileSync(join(swiftDir, "AppColors.swift"), "utf8");
const iosColors = Object.fromEntries(
  [...swift.matchAll(/static let (\w+) = Color\(light: "([0-9A-Fa-f]{6})", dark: "([0-9A-Fa-f]{6})"\)/g)].map((m) => [
    m[1]!,
    { light: `#${m[2]!.toUpperCase()}`, dark: `#${m[3]!.toUpperCase()}` },
  ]),
);

describe("iOS and web tokens", () => {
  it("reads the iOS colors", () => {
    expect(Object.keys(iosColors).length).toBeGreaterThan(10);
  });

  it("has every iOS color on the web with the same light and dark values", () => {
    const web = Object.fromEntries(
      Object.keys(colors.light).map((k) => [
        k,
        { light: colors.light[k as keyof typeof colors.light], dark: colors.dark[k as keyof typeof colors.dark] },
      ]),
    );
    // Fix: change the value in AppColors.swift and packages/ui/src/tokens.ts together.
    expect(web).toEqual(iosColors);
  });
});
