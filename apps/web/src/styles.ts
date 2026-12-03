import { tokensCss } from "@itssb/ui";

/**
 * App styles. Every color, spacing and radius is a `packages/ui` token
 * (`--color-*`, `--space-*`, `--radius-*`); dark mode follows the system.
 */
const appCss = `
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  background: var(--color-background); color: var(--color-text-primary); }
#app { min-height: 100vh; }
a { color: inherit; }
button { font: inherit; }
.shell { max-width: 72rem; margin: 0 auto; padding: var(--space-lg); }
.topbar { display: flex; align-items: center; justify-content: space-between; gap: var(--space-md);
  padding: var(--space-md) var(--space-lg); border-bottom: 1px solid var(--color-border);
  background: var(--color-surface); }
.topbar nav { display: flex; gap: var(--space-sm); flex-wrap: wrap; }
.brand { font-weight: 700; letter-spacing: 0.02em; text-decoration: none; }
.brand-mark { display: inline-block; width: var(--space-md); height: var(--space-md); border-radius: var(--radius-sm);
  background: var(--color-brand); margin-right: var(--space-sm); vertical-align: -1px; }
.card { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-card);
  padding: var(--space-lg); }
.stack { display: flex; flex-direction: column; gap: var(--space-lg); }
.muted { color: var(--color-text-secondary); }
.small { font-size: 0.875rem; }
h1, h2, h3 { margin: 0; line-height: 1.25; }
h1 { font-size: 1.5rem; }
h2 { font-size: 1.125rem; }
p { margin: 0; }
.btn { min-height: 44px; padding: var(--space-sm) var(--space-lg); border-radius: var(--radius-md);
  border: 1px solid var(--color-border); background: var(--color-surface); color: var(--color-text-primary);
  cursor: pointer; }
.btn-primary { background: var(--color-brand); color: var(--color-on-brand); border-color: var(--color-brand);
  font-weight: 600; }
.school-contact { overflow-wrap: anywhere; }
.school-contact .btn { max-width: 100%; }
.school-contact-fields { min-inline-size: 0; margin: 0; padding: var(--space-sm) 0 0; border: 0; }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn:focus-visible, select:focus-visible, a:focus-visible { outline: 3px solid var(--color-brand); outline-offset: 2px; }
.message { text-align: center; padding: var(--space-xxl) var(--space-lg); display: flex; flex-direction: column;
  gap: var(--space-md); align-items: center; }
.message-icon { width: var(--space-xxl); height: var(--space-xxl); border-radius: 50%;
  background: var(--color-surface-muted); display: grid; place-items: center; color: var(--color-text-secondary); }
.status { display: flex; gap: var(--space-md); align-items: flex-start; }
/* Empty live regions stay exposed before their first message, without reserving layout space. */
.empty-announcement { position: absolute; }
.dot { flex: none; width: var(--space-md); height: var(--space-md); border-radius: 50%; margin-top: var(--space-xs); }
.tone-fresh { background: var(--color-status-fresh); }
.tone-aging { background: var(--color-status-aging); }
.tone-stale { background: var(--color-status-stale); }
.tone-unknown { background: var(--color-status-unknown); }
.text-tone-fresh { color: var(--color-status-fresh); }
.text-tone-aging { color: var(--color-status-aging); }
.text-tone-stale { color: var(--color-status-stale); }
.text-tone-unknown { color: var(--color-status-unknown); }
.age { font-variant-numeric: tabular-nums; }
.alert-settings .check-row { min-height: var(--touch-standard); }
.trip-estimate { border-top: var(--stroke-hairline) solid var(--color-border); padding-top: var(--space-lg); }
.trip-estimate h2 { font-size: var(--font-size-title); }
.trip-summary { scroll-margin-top: var(--space-lg); }
.trip-record-history summary { cursor: pointer; min-height: var(--touch-standard); padding-block: var(--space-sm); }
.trip-record-details { padding-top: var(--space-md); }
.trip-record-history details { padding-block: var(--space-sm); }
.track-grid { display: grid; gap: var(--space-lg); grid-template-columns: 1fr; }
@media (min-width: 52rem) { .track-grid { grid-template-columns: 3fr 2fr; align-items: start; } }
.street-figure { margin: 0; gap: var(--space-sm); min-width: 0; }
.street-map-frame { overflow: hidden; border-radius: var(--radius-md); background: var(--color-surface-muted); }
.street-map-frame .street-map { width: 100%; height: clamp(calc(var(--touch-standard) * 6), 55vh, calc(var(--touch-standard) * 11));
  background: var(--color-surface-muted); font: inherit; z-index: 0; }
.street-map[hidden] { display: none; }
.street-map .leaflet-tile-pane { filter: saturate(.55); }
.street-map-frame .street-map .leaflet-control-attribution { color: var(--color-text-primary); background: var(--color-surface); }
.street-map .leaflet-control-attribution a { color: var(--color-brand-text); }
.street-map-controls, .street-map-zoom { display: flex; gap: var(--space-sm); flex-wrap: wrap; align-items: center; }
.street-map-controls .btn { padding: var(--space-sm) var(--space-md); }
.street-map-zoom .btn { min-width: var(--touch-standard); font-weight: var(--font-weight-semibold); }
.street-map-controls [aria-pressed=true] { background: var(--color-brand-wash); border-color: var(--color-brand-text); }
.street-map-note:empty { display: none; }
.street-map-note .btn { margin-top: var(--space-sm); }
.street-bus { position: relative; width: var(--touch-standard); height: var(--touch-standard); }
.street-bus img { width: 100%; height: 100%; border: var(--stroke-ring) solid var(--color-marker-outline);
  border-radius: var(--radius-md); box-shadow: var(--elevation-floating); }
.street-bus.is-historical img { filter: grayscale(1); }
.street-bus-label { position: absolute; bottom: calc(100% + var(--space-sm)); left: 50%; transform: translateX(-50%);
  padding: var(--space-xs) var(--space-sm); border-radius: var(--radius-sm); background: var(--color-surface);
  color: var(--color-text-primary); border: var(--stroke-hairline) solid var(--color-border-strong);
  font: inherit; font-weight: var(--font-weight-semibold); width: max-content;
  max-width: calc(var(--touch-standard) * 5); text-align: center; white-space: normal; box-shadow: var(--elevation-floating); }
.street-bus.is-historical .street-bus-label { color: var(--color-text-secondary); }
.street-stop { display: block; width: var(--space-xl); height: var(--space-xl); border-radius: var(--radius-pill);
  background: var(--color-assigned-stop); border: var(--stroke-ring) solid var(--color-surface);
  box-shadow: var(--elevation-floating); }
.street-figure .swatch-route { background: var(--color-route); }
.street-figure .swatch-stop { background: var(--color-assigned-stop); border-color: var(--color-surface);
  box-shadow: 0 0 0 var(--stroke-hairline) var(--color-border-strong); }
.route-map { width: 100%; height: auto; display: block; background: var(--color-surface-muted);
  border-radius: var(--radius-md); }
.route-line { fill: none; stroke: var(--color-text-secondary); stroke-width: 4; stroke-linecap: round;
  stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.route-line.gap { stroke: var(--color-status-aging); stroke-dasharray: 10 10; }
.review-map-stack { gap: var(--space-sm); }
.review-street-map { height: 26rem; min-width: 0; border-radius: var(--radius-md); background: var(--color-surface-muted); z-index: 0; }
.review-street-map .leaflet-control a { background: var(--color-surface); color: var(--color-text-primary); }
.review-street-map .leaflet-control-attribution { background: var(--color-surface); color: var(--color-text-secondary); }
.review-street-map .leaflet-control-attribution a { color: var(--color-text-primary); }
.review-street-map .leaflet-control-zoom a { min-width: 44px; min-height: 44px; line-height: 44px; }
.review-street-map .leaflet-control a:focus-visible, .review-street-map:focus-visible { outline: 3px solid var(--color-brand); }
.review-street-map .review-draft-line { stroke: var(--color-route); stroke-width: 4; stroke-opacity: 1; }
.review-street-map .review-gap-line { stroke: var(--color-status-aging); stroke-width: 4; stroke-dasharray: 10 10; stroke-opacity: 1; }
.review-approved-line { stroke: var(--color-text-secondary); stroke-width: 5; stroke-dasharray: 2 8; stroke-opacity: 1; fill: none; }
.review-approved-stop { stroke: var(--color-text-secondary); fill: var(--color-surface); fill-opacity: 1; }
.review-street-map .review-stop-marker { display: grid; place-items: center; border: 2px solid var(--color-text-primary); border-radius: var(--radius-sheet);
  color: var(--color-text-primary); background: var(--color-surface); font: inherit; font-weight: var(--font-weight-bold); }
.review-focus-pin { fill: none; stroke: var(--color-route); stroke-width: 3; vector-effect: non-scaling-stroke; }
.review-compare { flex-direction: row; align-items: center; gap: var(--space-sm); }
.review-locations { gap: var(--space-sm); }
.review-location { gap: var(--space-xs); }
.review-stop-list { margin: 0; padding-left: var(--space-lg); display: grid; gap: var(--space-sm); }
.review-stop-list .btn { width: 100%; text-align: left; }
.review-comparison summary { cursor: pointer; min-height: 44px; }
.track-grid:has(.review-locations) > * { min-width: 0; }
.stop-pin { fill: var(--color-surface); stroke: var(--color-text-primary); stroke-width: 3; vector-effect: non-scaling-stroke; }
.stop-number { fill: var(--color-text-primary); font-size: 22px; font-weight: 700; }
.bus-pin { fill: var(--color-brand); stroke: var(--color-on-brand); stroke-width: 2; vector-effect: non-scaling-stroke; }
.bus-pin.dim { fill: var(--color-status-unknown); opacity: 0.6; }
.facts { display: grid; grid-template-columns: auto 1fr; gap: var(--space-xs) var(--space-lg); margin: 0; }
.facts dt { color: var(--color-text-secondary); }
.facts dd { margin: 0; }
.switcher { display: flex; gap: var(--space-sm); flex-wrap: wrap; }
.chip { min-height: 44px; padding: var(--space-sm) var(--space-lg); border-radius: var(--radius-sheet);
  border: 1px solid var(--color-border); background: var(--color-surface); color: var(--color-text-primary); cursor: pointer; }
a.chip { display: inline-flex; align-items: center; text-decoration: none; }
.chip[aria-current="page"],
.chip[aria-pressed="true"] { background: var(--color-text-primary); color: var(--color-surface); border-color: var(--color-text-primary); }
/* Staff tasks keep their existing deep links; the rail collapses on narrow screens. */
.staff-workspace { display: grid; gap: var(--space-xl); min-width: 0; }
.staff-navigation, .staff-content { min-width: 0; }
.staff-content { overflow-wrap: anywhere; }
.staff-menu-toggle { display: flex; justify-content: space-between; align-items: center; width: 100%; gap: var(--space-md); text-align: left; }
.staff-sections { display: none; padding-top: var(--space-md); gap: var(--space-lg); }
.staff-sections.is-open { display: grid; }
.staff-nav-group { display: grid; gap: var(--space-xs); }
.staff-nav-label { font-weight: var(--font-weight-semibold); padding: var(--space-xs) var(--space-md); }
.staff-nav-group a { display: flex; align-items: center; min-height: var(--touch-standard); padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-sm); text-decoration: none; }
.staff-nav-group a:hover { background: var(--color-surface-muted); }
.staff-nav-group a[aria-current="page"] { background: var(--color-brand-wash); color: var(--color-brand-text); font-weight: var(--font-weight-semibold); }
.staff-review-grid { display: grid; gap: var(--space-xl); }
.staff-review-grid h3 { font-size: var(--font-size-caption); }
.staff-overview-list { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-md); }
.staff-overview-list li + li { border-top: 1px solid var(--color-border); padding-top: var(--space-md); }
.trip-context-filters .row { min-width: 0; }
.trip-context-filters .btn { max-width: 100%; overflow-wrap: anywhere; }
.trip-context-filters .staff-overview-list { grid-template-columns: minmax(0, 1fr); }
.attendance-history td[data-label="State"] .badge { white-space: nowrap; }
.attendance-history td[data-label="School date"] { overflow-wrap: normal; }
.staff-content a.btn { display: inline-flex; align-items: center; }
@media (min-width: 64rem) {
  .staff-workspace { grid-template-columns: calc(var(--space-xxl) * 6) minmax(0, 1fr); align-items: start; }
  .staff-navigation { position: sticky; top: var(--space-lg); max-height: calc(100dvh - var(--space-xxl)); overflow-y: auto; }
  .staff-menu-toggle { display: none; }
  .staff-sections { display: grid; padding-top: 0; }
  .staff-review-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
.legend { display: flex; gap: var(--space-lg); flex-wrap: wrap; font-size: 0.875rem; color: var(--color-text-secondary); }
.legend span { display: inline-flex; gap: var(--space-xs); align-items: center; }
.swatch { display: inline-block; width: var(--space-md); height: var(--space-md); border-radius: 50%; }
.swatch-bus { background: var(--color-brand); }
.swatch-bus.dim { background: var(--color-status-unknown); opacity: 0.6; }
.swatch-stop { background: var(--color-surface); border: 2px solid var(--color-text-primary); }
.swatch-line { width: var(--space-lg); height: var(--space-xs); border-radius: var(--radius-sm); background: var(--color-text-secondary); }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: var(--space-sm) var(--space-md); border-bottom: 1px solid var(--color-border); vertical-align: top; }
th { color: var(--color-text-secondary); font-weight: 600; font-size: 0.875rem; }
.badge { display: inline-block; padding: var(--space-xxs) var(--space-sm); border-radius: var(--radius-sm);
  background: var(--color-surface-muted); font-size: 0.8125rem; font-weight: 600; }
.env-badge { margin-left: var(--space-sm); letter-spacing: 0; }
.secret-panel { border-color: var(--color-status-aging); }
.secret { width: 100%; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.875rem; }
.add-device summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; word-break: break-all; }
.run-actions summary, .maintenance summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; }
.row { display: flex; gap: var(--space-md); align-items: center; flex-wrap: wrap; }
.spread { justify-content: space-between; }
.service-exception-fields { border: 0; padding: 0; margin: 0; min-width: 0; }
label { display: flex; flex-direction: column; gap: var(--space-xs); }
input, select, textarea { font: inherit; min-height: 44px; padding: var(--space-sm) var(--space-md);
  border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface);
  color: var(--color-text-primary); }
.error-text { color: var(--color-status-stale); }
/* Searchable staff inventories retain command state in their hidden detail panels. */
.staff-inventory { display: grid; gap: var(--space-xl); min-width: 0; }
.staff-inventory-list, .staff-inventory-detail { min-width: 0; }
.staff-inventory-options { display: grid; gap: var(--space-xs); list-style: none; margin: 0; padding: 0;
  max-height: 50dvh; overflow-y: auto; overflow-wrap: anywhere; }
.staff-inventory-options button { display: grid; gap: var(--space-xs); width: 100%; text-align: left;
  min-height: var(--touch-standard); padding: var(--space-md); border: 1px solid var(--color-border);
  border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text-primary); cursor: pointer; }
.staff-inventory-options button[aria-pressed="true"] { border-color: var(--color-brand-text); background: var(--color-brand-wash); }
.staff-inventory-panel[hidden] { display: none !important; }
.staff-inventory-detail > .btn { justify-self: start; }
@media (min-width: 78rem) {
  .staff-inventory { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); align-items: start; }
  .staff-inventory-list { max-height: calc(100dvh - var(--space-xxl)); overflow-y: auto; }
}
/* A one-time invitation code, large enough to read aloud or type. */
.code-display { font-family: ui-monospace, monospace; font-size: var(--font-size-headline);
  font-weight: var(--font-weight-semibold); letter-spacing: 0.05em; margin: 0; overflow-wrap: anywhere; }
.flush { margin: 0; }
/* One-time invitation handoff: the QR keeps a light quiet zone in both appearances. */
.invitation-handoff h3, .invitation-handoff p { margin: 0; }
.invitation-qr { display:block; width:calc(var(--space-xxl) * 8); max-width:100%; height:auto; }
.invitation-web-link { overflow-wrap:anywhere; }
/* Our own email-code sign-in (live/SignInScreen.tsx); no Clerk prebuilt UI. */
.sign-in { max-width: 28rem; margin: var(--space-xl) auto 0; }
.stack-sm { display: flex; flex-direction: column; gap: var(--space-sm); }
.code-input { font-family: ui-monospace, monospace; font-size: var(--font-size-headline);
  letter-spacing: 0.3em; font-variant-numeric: tabular-nums; }
.btn-link { border-color: transparent; background: transparent; padding-left: 0; padding-right: 0;
  text-decoration: underline; }
.check-row { flex-direction: row; flex-wrap: nowrap; align-items: center; gap: var(--space-sm); }
.check-row input { min-height: auto; width: auto; flex: none; padding: 0; }
/* A radio or checkbox with its text on one line, left aligned, 44px tall. */
label.choice { flex-direction: row; align-items: center; gap: var(--space-sm); min-height: 44px; }
label.choice input { min-height: auto; width: auto; margin: 0; flex: none; }
@media (max-width: 40rem) {
  .responsive-table thead { display: none; }
  .responsive-table tr { display: block; border-bottom: 1px solid var(--color-border); padding: var(--space-sm) 0; }
  .responsive-table td { display: flex; gap: var(--space-md); border: none; padding: var(--space-xs) 0; }
  .responsive-table td::before { content: attr(data-label); color: var(--color-text-secondary); min-width: 7rem; }
}
`;

export function installStyles(): void {
  const style = document.createElement("style");
  style.textContent = `${tokensCss()}\n${appCss}`;
  document.head.append(style);
}
