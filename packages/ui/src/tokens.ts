/**
 * Crosswalk, the ITSSB design system (docs/18_DESIGN_SYSTEM.md). Web copy of
 * apps/ios/Packages/ITSSBDesignSystem, so the driver screen, the web apps and
 * the iOS app share one visual language. parity.test.ts fails if a color
 * differs from AppColors.swift; contrast.test.ts holds every text color to WCAG AA.
 */

export const colors = {
  light: {
    background: "#F7F7F5",
    surface: "#FFFFFF",
    surfaceRaised: "#FFFFFF",
    surfaceMuted: "#EEEEEA",
    border: "#DEDED8",
    borderStrong: "#858A91",
    textPrimary: "#16181B",
    textSecondary: "#5C6168",
    textTertiary: "#63686F",
    brand: "#F2B300",
    onBrand: "#16181B",
    brandText: "#7A5600",
    brandWash: "#FFF1BF",
    route: "#2F6FDE",
    assignedStop: "#16181B",
    markerOutline: "#16181B",
    statusFresh: "#176B3A",
    statusFreshWash: "#E3F4EA",
    statusAging: "#8A5200",
    statusAgingWash: "#FFEBD2",
    statusStale: "#B3261E",
    statusStaleWash: "#FBE4E2",
    statusNoGps: "#46549E",
    statusNoGpsWash: "#E6E9F7",
    statusOffline: "#505866",
    statusOfflineWash: "#ECEEF1",
    statusUnknown: "#62676E",
  },
  dark: {
    background: "#121314",
    surface: "#242527",
    surfaceRaised: "#2B2D30",
    surfaceMuted: "#292C30",
    border: "#33373C",
    borderStrong: "#6B7078",
    textPrimary: "#F2F3F5",
    textSecondary: "#A3A9B1",
    textTertiary: "#8E949C",
    brand: "#FFD13C",
    onBrand: "#16181B",
    brandText: "#FFD13C",
    brandWash: "#3A2F0A",
    route: "#75A1FF",
    assignedStop: "#F2F3F5",
    markerOutline: "#16181B",
    statusFresh: "#54C98B",
    statusFreshWash: "#163322",
    statusAging: "#F0A23B",
    statusAgingWash: "#3A2810",
    statusStale: "#FF625C",
    statusStaleWash: "#3D1C1A",
    statusNoGps: "#8FA2F0",
    statusNoGpsWash: "#1F2545",
    statusOffline: "#B3BBC8",
    statusOfflineWash: "#262A30",
    statusUnknown: "#8E949C",
  },
} as const;

export type ColorToken = keyof typeof colors.light;

/** 4-point spacing scale, in px. */
export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 40 } as const;

/** `pill` makes a capsule (pills and chips), like SwiftUI's `.capsule`. */
export const radius = { sm: 8, md: 12, card: 16, sheet: 24, pill: 999 } as const;

/** Minimum touch target. Crosswalk driver sizes: `driverControl` (96 px, 11.6 mm)
 * for every control and `driverAction` (128 px) for primary actions, at least
 * `driverGap` apart. `driver` and `driverPrimary` are the earlier sizes, kept
 * until the driver screen moves to Crosswalk. */
export const touchTarget = { standard: 44, driver: 64, driverPrimary: 80, driverControl: 96, driverAction: 128, driverGap: 16 } as const;

/**
 * Type scale, in px. Mirrors AppFonts on iOS by role; the sizes are for a
 * seven-inch 1280x720 panel read at arm's length. System font only, so the
 * Pi needs no downloaded fonts.
 */
export const typography = {
  family: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif',
  size: { largeTitle: 40, title: 30, headline: 24, body: 20, callout: 18, caption: 16 },
  weight: { regular: 400, semibold: 600, bold: 700 },
} as const;

/**
 * Driver-screen type scale, in px, for the 1280x720 seven-inch panel (about
 * 0.12 mm per px) read at arm's length, in gloves and sunlight. `hero` and
 * `glance` are for what the driver reads while moving; nothing is below `min`.
 */
export const driverType = { hero: 56, glance: 44, title: 34, headline: 28, body: 22, callout: 20, min: 20 } as const;

/** Elevation. The Pi draws borders, not blurred shadows; web cards over a map get `floating`. */
export const elevation = {
  floating: "0 1px 2px rgba(22, 24, 27, 0.08), 0 6px 20px rgba(22, 24, 27, 0.14)",
  overlay: "0 12px 32px rgba(22, 24, 27, 0.18)",
} as const;

/** Motion, in ms. Nothing pulses; prefers-reduced-motion gets `fast` crossfades only. */
export const motion = { fast: 150, base: 200, slow: 350, easing: "cubic-bezier(0.2, 0, 0, 1)" } as const;

/** Line widths, in px. */
export const stroke = { hairline: 1, ring: 2, bannerBar: 4, driverBorder: 2 } as const;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const colorVars = (theme: Record<string, string>) =>
  Object.entries(theme)
    .map(([k, v]) => `  --color-${kebab(k)}: ${v};`)
    .join("\n");

/** CSS custom properties for both themes, e.g. `--color-text-primary`. */
export function tokensCss(): string {
  const scale = Object.entries(spacing)
    .map(([k, v]) => `  --space-${k}: ${v}px;`)
    .join("\n");
  const radii = Object.entries(radius)
    .map(([k, v]) => `  --radius-${kebab(k)}: ${v}px;`)
    .join("\n");
  const type = [
    `  --font-family: ${typography.family};`,
    ...Object.entries(typography.size).map(([k, v]) => `  --font-size-${kebab(k)}: ${v}px;`),
    ...Object.entries(typography.weight).map(([k, v]) => `  --font-weight-${kebab(k)}: ${v};`),
    ...Object.entries(touchTarget).map(([k, v]) => `  --touch-${kebab(k)}: ${v}px;`),
    ...Object.entries(driverType).map(([k, v]) => `  --driver-font-${kebab(k)}: ${v}px;`),
    ...Object.entries(elevation).map(([k, v]) => `  --elevation-${kebab(k)}: ${v};`),
    ...Object.entries(stroke).map(([k, v]) => `  --stroke-${kebab(k)}: ${v}px;`),
    ...Object.entries(motion).map(([k, v]) => `  --motion-${kebab(k)}: ${typeof v === "number" ? `${v}ms` : v};`),
  ].join("\n");
  return [
    `:root {\n${colorVars(colors.light)}\n${scale}\n${radii}\n${type}\n}`,
    `@media (prefers-color-scheme: dark) {\n:root {\n${colorVars(colors.dark)}\n}\n}`,
    // Reduce Motion: every transition becomes a short crossfade.
    `@media (prefers-reduced-motion: reduce) {\n:root {\n  --motion-base: ${motion.fast}ms;\n  --motion-slow: ${motion.fast}ms;\n}\n}`,
  ].join("\n");
}


/** Driver cockpit palette: navy chrome, blue trip action and yellow recording.
 * Kept separate from family-map colors; both themes use the shared status tones. */
export const driverColors = {
  light: {
    background: "#EDF2FA", surface: "#FFFFFF", surfaceMuted: "#E8EEF7", border: "#C7D3E4",
    navy: "#172E52", onNavy: "#FFFFFF", navMuted: "#CBD6E8",
    action: "#2160E8", actionTop: "#2868E5", onAction: "#FFFFFF", actionWash: "#E7EEFD",
    record: "#FFDA4D", recordTop: "#FFE879", onRecord: "#14253E", paperEnd: "#ECF1FC",
  },
  dark: {
    background: "#0D1727", surface: "#172438", surfaceMuted: "#22334B", border: "#425571",
    navy: "#101F36", onNavy: "#FFFFFF", navMuted: "#CBD6E8",
    action: "#245FD9", actionTop: "#2868E5", onAction: "#FFFFFF", actionWash: "#203655",
    record: "#FFDA4D", recordTop: "#FFE879", onRecord: "#14253E", paperEnd: "#1C2C43",
  },
} as const;

/** Driver-only geometry; the family clients keep their own layout. */
export const driverLayout = { header: 104, navigation: 96, actionIcon: 64, brandIcon: 64, panelIcon: 72 } as const;

export const driverElevation = {
  tile: "inset 0 2px 0 rgba(255,255,255,.65), 0 3px 3px rgba(25,48,88,.16)",
  panel: "0 6px 20px rgba(7,20,44,.18)",
} as const;

export function driverTokensCss(): string {
  const vars = (theme: typeof driverColors.light | typeof driverColors.dark) =>
    Object.entries(theme).map(([k, v]) => `  --driver-color-${kebab(k)}: ${v};`).join("\n");
  const layout = Object.entries(driverLayout).map(([k, v]) => `  --driver-${kebab(k)}: ${v}px;`).join("\n");
  return `:root {\n${vars(driverColors.light)}\n${layout}\n  --driver-shadow-tile: ${driverElevation.tile};\n  --driver-shadow-panel: ${driverElevation.panel};\n}\n@media (prefers-color-scheme: dark) { :root {\n${vars(driverColors.dark)}\n} }`;
}
