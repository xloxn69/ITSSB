import { tokensCss } from "@itssb/ui";

/**
 * Every color, size, and radius comes from @itssb/ui tokens (Crosswalk,
 * docs/18). The driver screen maps the shared type roles and touch sizes to
 * its own scale: a seven-inch panel read at arm's length, in gloves and sun.
 */
export const css = `${tokensCss()}
:root {
  --font-size-large-title: var(--driver-font-glance); --font-size-title: var(--driver-font-title);
  --font-size-headline: var(--driver-font-headline); --font-size-body: var(--driver-font-body);
  --font-size-callout: var(--driver-font-callout); --font-size-caption: var(--driver-font-min);
  --touch-driver: var(--touch-driver-control); --touch-driver-primary: var(--touch-driver-action);
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  font-family: var(--font-family); font-size: var(--font-size-body); line-height: 1.35;
  background: var(--color-background); color: var(--color-text-primary);
  -webkit-user-select: none; user-select: none; overflow: hidden;
}
#app { height: 100vh; display: grid; grid-template-rows: auto 1fr; }
button { font: inherit; color: inherit; }
button:focus-visible { outline: var(--space-xs) solid var(--color-text-primary); outline-offset: var(--space-xxs); }
button { transition: outline-color var(--motion-fast) ease-out; }
button:active:enabled { outline: var(--stroke-driver-border) solid var(--color-text-primary); outline-offset: calc(var(--stroke-driver-border) * -1); }

.bar { display: flex; align-items: center; gap: var(--space-md); padding: var(--space-md) var(--space-xl);
  background: var(--color-surface); border-bottom: var(--space-xxs) solid var(--color-border); }
.bar .who { flex: 1; min-width: 0; }
.bar .title { font-size: var(--font-size-headline); font-weight: var(--font-weight-bold); }
.bar .env { margin-left: var(--space-md); padding: var(--space-xxs) var(--space-md); border-radius: var(--radius-pill);
  font-size: var(--font-size-caption); vertical-align: middle; background: var(--color-surface-muted); color: var(--color-text-primary);
  border: var(--stroke-driver-border) solid var(--color-border-strong); font-weight: var(--font-weight-semibold); }
.bar .sub { font-size: var(--font-size-caption); color: var(--color-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.chips { display: flex; gap: var(--space-sm); }
.chip { display: flex; align-items: center; gap: var(--space-sm); min-height: calc(var(--touch-driver-control) - var(--space-lg));
  padding: 0 var(--space-md); border-radius: var(--radius-md); background: var(--color-surface-muted);
  border: var(--stroke-driver-border) solid transparent; cursor: pointer; text-align: left; }
.chip.lv-ok { background: var(--color-status-fresh-wash); }
.chip.lv-warn { background: var(--color-status-aging-wash); border-color: var(--color-status-aging); }
.chip .k { font-size: var(--font-size-caption); color: var(--color-text-secondary); display: block; }
.chip .v { font-size: var(--font-size-callout); font-weight: var(--font-weight-semibold); display: block; white-space: nowrap; }

/* Status marks are shapes, not only colors, so they survive glare and color blindness:
   ✓ ok, ▲ warning, ✕ problem, ? unknown, – off. */
.dot { width: var(--space-xxl); height: var(--space-xxl); border-radius: 50%; flex: none; display: inline-grid; place-items: center;
  border: var(--stroke-driver-border) solid transparent; color: var(--color-surface); font-size: var(--driver-font-min);
  font-weight: var(--font-weight-bold); line-height: 1; }
.dot::before { content: ""; }
.lv-ok .dot, .dot.lv-ok { background: var(--color-status-fresh); }
.lv-ok .dot::before, .dot.lv-ok::before { content: "✓"; }
.lv-warn .dot, .dot.lv-warn { background: var(--color-status-aging); border-radius: var(--radius-sm); }
.lv-warn .dot::before, .dot.lv-warn::before { content: "▲"; }
.lv-problem .dot, .dot.lv-problem { background: var(--color-status-stale); border-radius: var(--radius-sm); }
.lv-problem .dot::before, .dot.lv-problem::before { content: "✕"; }
.lv-unknown .dot, .dot.lv-unknown { background: transparent; border-color: var(--color-status-unknown); color: var(--color-status-unknown); }
.lv-unknown .dot::before, .dot.lv-unknown::before { content: "?"; }
.lv-off .dot, .dot.lv-off { background: var(--color-status-unknown); }
.lv-off .dot::before, .dot.lv-off::before { content: "–"; }
.chip.lv-problem { border-color: var(--color-status-stale); background: var(--color-status-stale-wash); }

.page { padding: var(--space-md) var(--space-xl); display: grid; gap: var(--space-md); align-content: start; overflow-y: auto; min-height: 0; }
h1 { font-size: var(--font-size-title); margin: 0; }
h2 { font-size: var(--font-size-headline); margin: 0; }
p { margin: 0; }
.muted { color: var(--color-text-secondary); }

.actions { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-lg); }
.action { min-height: calc(var(--touch-driver-action) + var(--space-xxl)); border-radius: var(--radius-card);
  border: var(--space-xxs) solid var(--color-border); background: var(--color-surface);
  padding: var(--space-lg) var(--space-xl); text-align: left; display: grid; gap: var(--space-xs); align-content: center; cursor: pointer; }
.action .name { font-size: var(--font-size-title); font-weight: var(--font-weight-bold); }
.action .why { font-size: var(--font-size-callout); color: var(--color-text-secondary); }
.action:enabled { background: var(--color-brand); color: var(--color-on-brand); border-color: var(--color-brand); }
.action:disabled { cursor: not-allowed; }
.action:disabled .name { color: var(--color-text-secondary); }

.row { display: flex; flex-wrap: wrap; gap: var(--space-lg); align-items: center; }
.row > .btn { flex: none; white-space: nowrap; }
.row > .banner { flex: 1 1 calc(var(--touch-driver-action) * 3); }
.btn { min-height: var(--touch-driver); min-width: var(--touch-driver); padding: 0 var(--space-xl); border-radius: var(--radius-md);
  border: var(--stroke-driver-border) solid var(--color-border-strong); background: var(--color-surface); cursor: pointer;
  font-weight: var(--font-weight-semibold); }
.btn.back::before { content: "‹"; margin-right: var(--space-sm); font-size: var(--driver-font-headline); line-height: 0; }
.btn.primary { background: var(--color-brand); color: var(--color-on-brand); border-color: var(--color-brand); }
.btn:disabled, .btn.primary:disabled { background: var(--color-surface-muted); color: var(--color-text-secondary);
  border-color: var(--color-border); cursor: not-allowed; }

.card { background: var(--color-surface); border-radius: var(--radius-card); padding: var(--space-lg) var(--space-xl);
  border: var(--space-xxs) solid var(--color-border); display: grid; gap: var(--space-sm); align-content: start; }
.checks { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-sm) var(--space-xl); }
.check { display: grid; grid-template-columns: auto 1fr; gap: var(--space-xs) var(--space-md); align-items: start; align-content: start; padding: var(--space-xs) 0; }
.check .dot { margin-top: var(--space-xs); }
.check .k { font-weight: var(--font-weight-semibold); }
.check .d { grid-column: 2; font-size: var(--font-size-callout); color: var(--color-text-secondary); }

.drive { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-lg); align-items: start; }
.drive .checks { grid-template-columns: 1fr; }
.big { font-size: var(--font-size-large-title); font-weight: var(--font-weight-bold); line-height: 1.15; }
.kv { display: grid; grid-template-columns: auto 1fr; gap: var(--space-xs) var(--space-lg); font-size: var(--font-size-callout); }
.kv dt { color: var(--color-text-secondary); }
.kv dd { margin: 0; font-variant-numeric: tabular-nums; }
.banner { border-radius: var(--radius-md); padding: var(--space-md) var(--space-lg);
  background: var(--color-status-aging-wash); border-left: var(--space-sm) solid var(--color-status-aging); }
.banner.lv-problem { border-left-color: var(--color-status-stale); background: var(--color-status-stale-wash); }

.split { display: grid; grid-template-columns: 1fr 1.4fr; gap: var(--space-lg); align-items: start; }
/* Unlock sits under the driver choices: keep it clearly apart so it never reads as another driver. */
.split .choice + .btn.primary, .split .choice + .btn { margin-top: var(--space-lg); }
.choice { min-height: calc(var(--touch-driver-control) - var(--space-lg)); padding: 0 var(--space-xl); border-radius: var(--radius-md); text-align: left;
  border: var(--space-xxs) solid var(--color-border); background: var(--color-surface-muted); font-weight: var(--font-weight-semibold); cursor: pointer; }
.choice.selected { border-color: var(--color-brand); background: var(--color-brand); color: var(--color-on-brand); }
.pin { font-size: var(--font-size-title); letter-spacing: var(--space-sm); text-align: center; min-height: calc(var(--touch-driver-control) - var(--space-xxl));
  display: grid; place-items: center; border-radius: var(--radius-md); background: var(--color-surface-muted); }
.keypad { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--space-md); }
.keyboard { display: grid; gap: var(--space-sm); }
.keys { display: flex; gap: var(--space-sm); }
/* Keys, choices and fields are 80 px (9.6 mm; keyboard keys 72 px but wider): forms must fit the
   720 px screen without scrolling. Buttons stay 96 px. */
.key { flex: 1; min-height: calc(var(--touch-driver-control) - var(--space-lg)); border-radius: var(--radius-sm); border: var(--space-xxs) solid var(--color-border);
  background: var(--color-surface); font-size: var(--font-size-headline); font-weight: var(--font-weight-semibold); cursor: pointer; }
.key.wide { flex: 4; }
.keyboard .key { min-height: calc(var(--touch-driver-control) - var(--space-xl)); }
.field { min-height: calc(var(--touch-driver-control) - var(--space-lg)); padding: var(--space-md) var(--space-lg); border-radius: var(--radius-md);
  border: var(--space-xxs) solid var(--color-brand); background: var(--color-surface-muted); font-size: var(--font-size-headline); }
.list { gap: var(--space-xs); }
.item { display: flex; align-items: center; justify-content: space-between; gap: var(--space-lg); min-height: calc(var(--touch-driver-control) - var(--space-lg));
  padding: var(--space-sm) var(--space-lg); border-radius: var(--radius-md); background: var(--color-surface-muted);
  border: var(--space-xxs) solid transparent; text-align: left; cursor: pointer; }
button.item { flex-direction: column; align-items: flex-start; justify-content: center; gap: var(--space-xxs); }
.item .name { font-weight: var(--font-weight-semibold); }
.item.confirm { border-color: var(--color-status-stale); }
.item .row { gap: var(--space-sm); flex-wrap: nowrap; }
.pill { display: inline-flex; align-items: center; min-height: var(--touch-driver); padding: 0 var(--space-lg);
  border-radius: var(--radius-pill); background: var(--color-surface-muted); color: var(--color-text-secondary); font-weight: var(--font-weight-semibold); }
.pill.lv-ok { background: var(--color-status-fresh-wash); color: var(--color-status-fresh); }
.map { padding: var(--space-sm); place-items: center; }
svg.route { width: 100%; height: auto; max-height: calc(var(--touch-driver-action) * 2.5); display: block; }
.one-line { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
svg.route .measured { fill: none; stroke: var(--color-text-primary); stroke-width: 4; stroke-linejoin: round; stroke-linecap: round; }
svg.route .gap { stroke: var(--color-status-aging); stroke-width: 3; stroke-dasharray: 8 8; }
svg.route .stop { fill: var(--color-brand); stroke: var(--color-on-brand); stroke-width: 2; }
svg.route .stop-n { fill: var(--color-on-brand); font-size: var(--font-size-caption); font-weight: var(--font-weight-bold); }
.stops { margin: 0; padding: 0; list-style: none; font-size: var(--font-size-callout); }
.check-line { font-size: var(--font-size-callout); }
.checks-1 { gap: var(--space-xs); }
.banner { display: flex; gap: var(--space-sm); align-items: baseline; }
.banner::before { content: "▲"; color: var(--color-status-aging); font-weight: var(--font-weight-bold); }
.banner.lv-problem::before { content: "✕"; color: var(--color-status-stale); }
.banner.lv-ok::before { content: "✓"; color: var(--color-status-fresh); }
.banner.lv-unknown::before, .banner.lv-off::before { content: "?"; color: var(--color-status-unknown); }
.banner.lv-ok { border-left-color: var(--color-status-fresh); background: var(--color-status-fresh-wash); }
.banner.lv-warn { border-left-color: var(--color-status-aging); background: var(--color-status-aging-wash); }

/* D15-D19: QR codes and the roster */
.qr-wrap { display: grid; grid-template-columns: auto 1fr; gap: var(--space-xl); align-items: start; }
.qr-box { width: calc(var(--touch-driver-action) * 3); height: calc(var(--touch-driver-action) * 3); }
/* Dark modules on a light field in both themes, so every scanner reads it. */
svg.qr { width: 100%; height: 100%; display: block; border-radius: var(--radius-md); }
svg.qr .qr-light { fill: var(--color-brand); }
svg.qr .qr-dark { fill: var(--color-on-brand); }
.typed { font-size: var(--font-size-title); font-weight: var(--font-weight-bold); letter-spacing: var(--space-xxs); font-variant-numeric: tabular-nums; }
.countdown { font-variant-numeric: tabular-nums; }
.qr-blank { min-height: calc(var(--touch-driver-action) * 2.5); align-content: center; }
.student .who { display: grid; gap: var(--space-xxs); }
.student.gone .name { color: var(--color-text-secondary); }
.sync { font-size: var(--font-size-callout); font-weight: var(--font-weight-semibold); }
.sync.lv-ok { color: var(--color-status-fresh); }
.sync.lv-warn { color: var(--color-status-aging); }
.sync.lv-problem { color: var(--color-status-stale); }
.btn.danger, .btn.destructive { border-color: var(--color-status-stale); color: var(--color-status-stale); margin-left: var(--space-xl); }
.btn.danger:disabled, .btn.destructive:disabled { background: var(--color-surface-muted); color: var(--color-text-secondary); border-color: var(--color-border); }
.card.confirm { border-color: var(--color-status-stale); }
button.field { display: grid; gap: var(--space-xxs); text-align: left; border-color: var(--color-border); cursor: pointer; font-size: var(--font-size-body); }
button.field.active { border-color: var(--color-brand); }

/* D13 driving view: what the driver checks while moving, readable in a one-second glance. */
.glance { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: var(--space-md); }
.tile { display: grid; gap: var(--space-xs); align-content: start; padding: var(--space-md); border-radius: var(--radius-card);
  background: var(--color-surface); border: var(--stroke-driver-border) solid var(--color-border); }
.tile.lv-ok { background: var(--color-status-fresh-wash); border-color: transparent; }
.tile.lv-warn { background: var(--color-status-aging-wash); border-color: var(--color-status-aging); }
.tile.lv-problem { background: var(--color-status-stale-wash); border-color: var(--color-status-stale); }
.tile .head { display: flex; align-items: center; gap: var(--space-sm); font-size: var(--driver-font-callout); font-weight: var(--font-weight-semibold); }
.tile .v { font-size: var(--driver-font-glance); font-weight: var(--font-weight-bold); line-height: 1.1; }
.tile .d { font-size: var(--driver-font-min); line-height: 1.25; }
.drive-notes { display: grid; grid-template-columns: 1fr 2fr; gap: var(--space-md); }
.empty { display: grid; justify-items: start; gap: var(--space-md); padding: var(--space-xl); }
@media (prefers-reduced-motion: reduce) { button { transition: none; } }
`;
