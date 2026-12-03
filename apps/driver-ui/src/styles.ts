import { tokensCss, driverTokensCss } from "@itssb/ui";

/**
 * Every color, size, and radius comes from @itssb/ui tokens (Crosswalk,
 * docs/18). The driver screen maps the shared type roles and touch sizes to
 * its own scale: a seven-inch panel read at arm's length, in gloves and sun.
 */
export const css = `${tokensCss()}
${driverTokensCss()}
:root {
  --color-background: var(--driver-color-background); --color-surface: var(--driver-color-surface);
  --color-surface-muted: var(--driver-color-surface-muted); --color-border: var(--driver-color-border);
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
#app, .gallery-shell { height: 100vh; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
#app.has-navigation, .gallery-shell.has-navigation { grid-template-rows: auto minmax(0, 1fr) calc(var(--driver-navigation) + var(--stroke-driver-border)); }
button { font: inherit; color: inherit; }
button:focus-visible { outline: var(--space-xs) solid var(--color-text-primary); outline-offset: var(--space-xxs); }
button { transition: outline-color var(--motion-fast) ease-out; }
button:active:enabled { outline: var(--stroke-driver-border) solid var(--color-text-primary); outline-offset: calc(var(--stroke-driver-border) * -1); }

.bar { display: flex; align-items: center; gap: var(--space-md); padding: 0 var(--space-xl);
  min-height: var(--driver-header); background: var(--driver-color-navy); color: var(--driver-color-on-navy); border-bottom: var(--stroke-driver-border) solid var(--driver-color-navy); }
.bar .who { flex: 1; min-width: min-content; }
.bar .title { display: flex; align-items: center; gap: var(--space-sm); white-space: nowrap; }
.bar .title > .icon { color: var(--color-brand); width: var(--driver-brand-icon); height: var(--driver-brand-icon); }
.bar .title { font-size: var(--font-size-headline); font-weight: var(--font-weight-bold); }
.bar .env { margin-left: var(--space-md); padding: var(--space-xxs) var(--space-md); border-radius: var(--radius-pill);
  font-size: var(--font-size-caption); vertical-align: middle; background: transparent; color: var(--driver-color-nav-muted);
  border: var(--stroke-hairline) solid var(--driver-color-nav-muted); font-weight: var(--font-weight-semibold); }
.bar .sub { contain: inline-size; font-size: var(--font-size-caption); color: var(--driver-color-nav-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.chips { min-width: 0; display: flex; align-items: center; gap: var(--space-lg); }
.chip { display: inline-flex; align-items: center; gap: var(--space-sm); min-height: var(--touch-driver-control);
  padding: 0 var(--space-sm); border-radius: var(--radius-sm); background: transparent; color: var(--driver-color-on-navy);
  border: var(--stroke-driver-border) solid transparent; cursor: pointer; text-align: left; }
.chip .k { display: none; }
.chip .v { font-size: var(--driver-font-min); font-weight: var(--font-weight-semibold); display: block; }
.chip .icon { flex: none; width: var(--space-xl); height: var(--space-xl); }
.chip.lv-ok { color: var(--driver-color-on-navy); }
.chip.lv-warn { color: var(--color-brand); }
.chip.lv-problem, .chip.lv-unknown { color: var(--driver-color-nav-muted); border-color: var(--driver-color-nav-muted); }
.clock { white-space: nowrap; font-size: var(--driver-font-body); font-weight: var(--font-weight-semibold); margin-left: var(--space-md); }
.brand-banner { height: var(--driver-brand-icon); width: auto; display: block; }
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


.page { padding: var(--space-md) var(--space-xl); display: grid; gap: var(--space-md); align-content: start; overflow: hidden; min-height: 0; }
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

.action:disabled { cursor: not-allowed; }
.action:disabled .name { color: inherit; }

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
.draft-review .drive > .card:not(.map) { padding: var(--space-md); gap: var(--space-sm); }
.draft-review .banner { padding: var(--space-sm) var(--space-md); font-size: var(--driver-font-min); line-height: 1.2; }
.draft-review .kv { font-size: var(--driver-font-min); }
.draft-review > .row { flex-wrap: nowrap; }
.draft-review > .row h1 { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: var(--driver-font-headline); line-height: 1.15; }
.draft-feedback { min-width: 0; font-size: var(--driver-font-min); overflow-wrap: anywhere; line-height: 1.2; }
.drive .checks { grid-template-columns: 1fr; }
.big { font-size: var(--font-size-large-title); font-weight: var(--font-weight-bold); line-height: 1.15; }
.kv { display: grid; grid-template-columns: auto 1fr; gap: var(--space-xs) var(--space-lg); font-size: var(--font-size-callout); margin: 0; }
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
.keyboard-entry { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: var(--space-sm); align-items: center; }
.keyboard-keys { display: grid; gap: var(--space-sm); }
.keyboard-meta { display: grid; gap: var(--space-xs); font-size: var(--driver-font-min); }
.keyboard-count { color: var(--color-text-secondary); }
.keyboard-input { width: 100%; min-width: 0; min-height: calc(var(--touch-driver-control) - var(--space-lg));
  font: inherit; color: var(--color-text-primary); background: var(--color-surface-muted); padding: var(--space-sm);
  border: var(--stroke-driver-border) solid var(--color-brand); border-radius: var(--radius-sm); user-select: text; }
.keyboard-actions .key { font-size: var(--driver-font-min); }
select.field { width: 100%; color: var(--color-text-primary); font: inherit; }
.keys { display: flex; gap: var(--space-sm); }
/* Keys, choices and fields are 80 px (9.6 mm; keyboard keys 72 px but wider): forms must fit the
   720 px screen without scrolling. Buttons stay 96 px. */
.key { flex: 1; min-height: calc(var(--touch-driver-control) - var(--space-lg)); border-radius: var(--radius-sm); border: var(--space-xxs) solid var(--color-border);
  background: var(--color-surface); font-size: var(--font-size-headline); font-weight: var(--font-weight-semibold); cursor: pointer; }
.key.wide { flex: 4; }
.keyboard .key { min-height: calc(var(--touch-driver-control) - var(--space-xl)); }
.text-entry-layout { grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); }
.text-entry-layout > .card { min-width: 0; padding: var(--space-md); gap: var(--space-xs);
  font-size: var(--driver-font-callout); line-height: 1.2; }
.text-entry-layout .field { min-width: 0; min-height: calc(var(--touch-driver-control) - var(--space-xxl));
  padding: var(--space-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.text-entry-layout button.field span { overflow: hidden; text-overflow: ellipsis; }
.text-entry-layout :is(button, select).field { min-height: calc(var(--touch-driver-control) - var(--space-lg)); }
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
.qr-page { display: flex; flex-direction: column; }
.qr-page > .row { flex-shrink: 0; }
.qr-page .trip-identity { flex: 1; }
.qr-page .qr-wrap { flex: 1; min-height: 0; grid-template-rows: minmax(0, 1fr); }
.qr-page .qr-box { height: 100%; max-height: calc(var(--touch-driver-action) * 3); }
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
.glance:has(> .tile:nth-child(5)) .v { font-size: var(--driver-font-title); }
.tile .d { font-size: var(--driver-font-min); line-height: 1.25; }
.drive-notes { display: grid; grid-template-columns: 1fr 2fr; gap: var(--space-md); }
.drive-notes .card { padding: var(--space-md); font-size: var(--driver-font-callout); line-height: 1.25; }
.empty { display: grid; justify-items: start; gap: var(--space-md); padding: var(--space-xl); }
/* Cockpit layout follows the bus display reference, with real device state only. */
.icon { width: var(--space-xxl); height: var(--space-xxl); flex: none; }
.cockpit { padding: var(--space-lg) var(--space-xl); gap: var(--space-lg); }
.cockpit-heading h1 { margin-right: auto; }
.cockpit-heading .driver-control { min-height: calc(var(--touch-driver-control) - var(--space-lg)); }
.cockpit-heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-lg); }
.eyebrow { font-size: var(--driver-font-min); font-weight: var(--font-weight-semibold); color: var(--color-text-secondary); }
.cockpit-heading h1 { min-width: 0; overflow-wrap: anywhere; line-height: 1.15; }
.motion-badge { display: inline-flex; gap: var(--space-sm); align-items: center; padding: var(--space-md) var(--space-lg);
  border-radius: var(--radius-pill); background: var(--color-surface-muted); color: var(--color-text-secondary); font-weight: var(--font-weight-semibold); }
.motion-badge.lv-ok { color: var(--color-status-fresh); background: var(--color-status-fresh-wash); }
.motion-badge .icon { width: var(--space-xl); height: var(--space-xl); }
.cockpit-grid { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: var(--space-lg); }
.cockpit .action { min-height: calc(var(--touch-driver-action) + var(--space-xl)); padding: var(--space-lg) var(--space-xl);
  align-content: center; justify-items: center; text-align: center; gap: var(--space-sm); border-color: var(--color-border-strong); }
.action .icon { width: var(--driver-action-icon); height: var(--driver-action-icon); }
.cockpit .action .name { font-size: var(--driver-font-headline); line-height: 1.15; }
.cockpit .action .why { font-size: var(--driver-font-min); line-height: 1.2; }
.action-primary { background: var(--driver-color-action); color: var(--driver-color-on-action); }
.action-primary .why { color: inherit; }
.action-recordRoute, .action-recordRoute:disabled { background: var(--color-brand); color: var(--color-on-brand); }
.action-recordRoute .why { color: inherit; }
.action:disabled { cursor: not-allowed; }
.action-recordRoute:disabled .icon, .action-recordRoute:disabled .why { color: var(--color-on-brand); }


.journey-panel { border-radius: var(--radius-card); background: var(--color-surface); border: var(--stroke-driver-border) solid var(--color-border);
  display: grid; grid-template-rows: minmax(0, 1fr) auto; min-width: 0; overflow: hidden; }
.gps-recovery { grid-template-rows: none; overflow-wrap: anywhere;
  padding: var(--space-md); font-size: var(--driver-font-callout); }
.gps-recovery h3 { margin: 0; font-size: var(--font-size-headline); }
.journey-title { padding: var(--space-lg); display: grid; gap: var(--space-xs); border-bottom: var(--stroke-hairline) solid var(--color-border); }
.journey-state { font-size: var(--driver-font-headline); font-weight: var(--font-weight-bold); }
.route-unavailable { background: var(--color-surface-muted); padding: var(--space-xl); display: grid; justify-items: center; text-align: center; align-content: center; gap: var(--space-md); }
.route-unavailable .icon { width: var(--driver-panel-icon); height: var(--driver-panel-icon); color: var(--color-text-secondary); }
.route-unavailable h2 { font-size: var(--driver-font-body); }
.route-unavailable p { font-size: var(--driver-font-min); }
.journey-fact { padding: var(--space-lg); display: flex; align-items: center; gap: var(--space-md); }
.journey-fact p { font-size: var(--driver-font-min); }
.home-controls { padding-top: var(--space-xs); }
.bottom-nav { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--space-lg); padding: 0 var(--space-xl);
  background: var(--color-surface); border-top: var(--stroke-driver-border) solid var(--color-border); }
.nav-item { min-height: var(--driver-navigation); background: transparent; border: 0; border-top: var(--stroke-banner-bar) solid transparent;
  display: flex; align-items: center; justify-content: center; gap: var(--space-md); font-size: var(--driver-font-body); font-weight: var(--font-weight-semibold); cursor: pointer; }
.nav-item.selected { color: var(--color-route); border-top-color: var(--color-route); background: var(--driver-color-action-wash); }
.nav-item:disabled { color: var(--color-text-secondary); cursor: not-allowed; }
.nav-reason { font-size: var(--driver-font-min); font-weight: var(--font-weight-regular); }
.nav-words { display: grid; gap: var(--space-xxs); }
.live-map-slot { position: relative; min-height: calc(var(--touch-driver-action) * 2 + var(--space-lg)); background: var(--color-surface-muted); overflow: hidden; }
.live-map { position: absolute; inset: 0; background: var(--color-surface-muted); font-family: var(--font-family); }
.map-placeholder { min-height: calc(var(--touch-driver-action) * 2 + var(--space-lg)); padding: var(--space-xl); display: grid;
  align-content: center; justify-items: center; text-align: center; gap: var(--space-md); }
.map-placeholder .icon { width: var(--driver-panel-icon); height: var(--driver-panel-icon); }
.map-placeholder h2 { font-size: var(--driver-font-headline); }
.map-stop { min-height: var(--touch-driver-control); display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: var(--space-md); padding: var(--space-lg); }
.map-stop p, .eta, .trip-identity-wide { font-size: var(--driver-font-min); overflow-wrap: anywhere; }
.journey-panel > .trip-identity-wide { padding: var(--space-md) var(--space-lg); }
.map-stop .eta { max-width: calc(var(--touch-driver-control) * 2); text-align: right; }
.map-bus { position: relative; width: var(--driver-brand-icon); height: var(--driver-brand-icon); }
.map-bus img { width: 100%; height: 100%; border: var(--stroke-ring) solid var(--color-marker-outline); border-radius: var(--radius-sm); }
.map-bus.old img { filter: grayscale(1); }
.map-bus span { position: absolute; bottom: calc(100% + var(--space-sm)); left: 50%; transform: translateX(-50%); white-space: nowrap;
  color: var(--color-text-primary); background: var(--color-surface); border: var(--stroke-ring) solid var(--color-border-strong);
  font-size: var(--driver-font-min); font-weight: var(--font-weight-semibold); padding: var(--space-xs) var(--space-sm); border-radius: var(--radius-sm); }
.live-map.leaflet-container .leaflet-control-attribution { font-size: var(--driver-font-min); background: var(--color-surface); color: var(--color-text-primary); }
.live-map.leaflet-container .leaflet-control-attribution a { color: var(--color-route); }
.tile-note { position: absolute; z-index: 500; top: var(--space-sm); left: var(--space-sm); max-width: calc(100% - var(--space-lg));
  background: var(--color-surface); color: var(--color-text-secondary); padding: var(--space-xs) var(--space-sm); border-radius: var(--radius-sm); font-size: var(--driver-font-min); pointer-events: none; }
.page:has(> .journey-panel) { grid-template-columns: 1fr 1fr; }
.page:has(> .journey-panel) > .journey-panel { grid-column: 2; grid-row: 1 / span 4; align-self: stretch; }
.page:has(> .journey-panel) > .trip-context { grid-column: 1; }
.page:has(> .journey-panel) .glance { grid-column: 1; grid-template-columns: 1fr 1fr; grid-auto-flow: row; }
.page:has(> .journey-panel) .glance.promoted { grid-template-columns: 1fr; }
.page:has(> .journey-panel) .tile .v { font-size: var(--driver-font-headline); }
.page:has(> .journey-panel) .drive-notes { grid-column: 1; grid-template-columns: 1fr; }
.page:has(> .journey-panel) .drive-notes > :last-child { display: none; }
.page:has(> .journey-panel) > .row { grid-column: 1; }

/* Navy frame and raised paper controls mirror the physical display reference. */
#app.has-navigation, .gallery-shell.has-navigation { padding: 0 var(--space-md) var(--space-md); background: var(--driver-color-navy); }
.has-navigation > .page { background: var(--color-background); border-radius: var(--radius-sheet) var(--radius-sheet) 0 0; }
.has-navigation > .bar { padding-inline: var(--space-lg); }
.has-navigation > .cockpit, .cockpit { background: linear-gradient(var(--color-surface), var(--driver-color-paper-end)); border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
  box-shadow: var(--driver-shadow-panel); padding: var(--space-md) var(--space-lg); grid-template-rows: auto minmax(0, 1fr); align-content: stretch; }
.cockpit-heading { gap: var(--space-sm); }
.cockpit-heading > .btn { font-size: var(--driver-font-min); padding-inline: var(--space-md); }
.cockpit-grid { min-height: 0; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: var(--space-lg); }
/* Home: the stage's lead task, the trip in progress, then the smaller actions. */
.cockpit .actions { min-height: 0; display: flex; flex-direction: column; gap: var(--space-lg); }
.cockpit .actions > .action-primary, .cockpit .actions > .home-info { flex: 1 1 0; min-height: var(--touch-driver-action); }
/* The smaller actions take the height their reasons need; the lead keeps the rest. */
.cockpit .actions > .secondary { flex: 0 0 auto; min-height: var(--touch-driver-action); display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: var(--space-lg); }
.home-info { display: grid; align-content: center; justify-items: center; text-align: center; gap: var(--space-xs); padding: var(--space-md);
  border-radius: var(--radius-sheet); border: var(--stroke-hairline) solid var(--color-border-strong); background: var(--color-surface-muted); }
.home-info h2 { font-size: var(--driver-font-headline); }
/* During a trip the trip card joins them, so the lead and tiles lay their icon beside the words. */
.cockpit .actions.with-trip { gap: var(--space-xs); }
.cockpit .actions.with-trip > .action-primary { flex: 1 1 auto; }
.cockpit .actions.with-trip .action { grid-template-columns: auto minmax(0, 1fr); justify-items: start; text-align: left;
  column-gap: var(--space-md); row-gap: var(--space-xxs); }
.cockpit .actions.with-trip .action .icon { grid-row: span 2; }
.cockpit .actions.with-trip > .secondary { min-height: var(--touch-driver-control); }
/* Explanations can need another line. Let those buttons use more of the row. */
.cockpit .actions.with-trip > .secondary:has(.why) { display: flex; gap: var(--space-sm); }
.cockpit .actions.with-trip > .secondary:has(.why) > .action { flex: 1 1 0; min-width: 0; }
.cockpit .actions.with-trip > .secondary > .action:has(.why) { flex-grow: 2; }
.cockpit .actions.with-trip > .secondary > .action { min-height: var(--touch-driver-control); padding: var(--space-sm) var(--space-md); }
.cockpit .actions.with-trip > .secondary > .action .name { font-size: var(--driver-font-body); }
.cockpit .actions.with-trip > .secondary > .action .icon { width: var(--space-xxl); height: var(--space-xxl); grid-row: auto; }
/* Give longer unavailable-action explanations room without shrinking the driver's lead action. */
.cockpit-grid:has(> .actions.with-trip > .secondary .why) { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
.cockpit:has(.actions.with-trip > .secondary .why) { row-gap: var(--space-sm); }
.cockpit:has(.actions.with-trip > .secondary .why) .cockpit-heading h1 { font-size: var(--driver-font-headline); }
.cockpit:has(.actions.with-trip > .secondary .why):has(.trip-identity-wide) .cockpit-heading h1 {
  font-size: var(--driver-font-body);
}
.cockpit .actions.with-trip > .secondary > .action .why { grid-column: 1 / -1; line-height: 1.2; }
.cockpit .actions:not(.with-trip) > .secondary:has(.why) > .action {
  grid-template-columns: auto minmax(0, 1fr); justify-items: start; text-align: left;
}
.cockpit .actions:not(.with-trip) > .secondary:has(.why) .action .icon { width: var(--space-xxl); height: var(--space-xxl); }
.cockpit .actions:not(.with-trip) > .secondary:has(.why) .action .name { font-size: var(--driver-font-body); }
.cockpit .actions:not(.with-trip) > .secondary .action .why { grid-column: 1 / -1; }

.trip-context { display: grid; gap: var(--space-xxs); padding: var(--space-sm) var(--space-lg); overflow-wrap: anywhere; }
.cockpit .trip-context { padding-block: var(--space-xs); }
.trip-context strong { font-size: var(--driver-font-body); line-height: 1.2; }
.trip-context .muted, .trip-context .eyebrow { font-size: var(--driver-font-min); }
.cockpit .action { min-height: var(--touch-driver-action); padding: var(--space-md); border-radius: var(--radius-sheet); border-width: var(--stroke-hairline);
  background: linear-gradient(var(--color-surface), var(--driver-color-paper-end)); box-shadow: var(--driver-shadow-tile); }
.cockpit .action-primary { background: linear-gradient(var(--driver-color-action-top), var(--driver-color-action)); border-color: var(--driver-color-action); color: var(--driver-color-on-action); }
.cockpit .action-recordRoute { background: linear-gradient(var(--driver-color-record-top), var(--driver-color-record)); color: var(--driver-color-on-record); border-color: var(--driver-color-record); }
.cockpit .action .name { font-weight: var(--font-weight-semibold); }
.cockpit .action .why { font-size: var(--driver-font-min); }
.cockpit .action:disabled .icon { width: var(--space-xxl); height: var(--space-xxl); }
.cockpit .action-recordRoute:disabled .icon, .cockpit .action-recordRoute:disabled .why { color: var(--driver-color-on-record); }
.cockpit .live-map-slot { min-height: 0; }
.cockpit .map-placeholder { min-height: 0; height: 100%; padding: var(--space-md); gap: var(--space-sm); }
.cockpit .journey-panel { border-radius: var(--radius-sheet); box-shadow: var(--driver-shadow-tile); }
/* A long trip caption can leave a shallow map. The bus is centered, so the
   label can use the left half of the map, less the marker and its gap. */
.cockpit .journey-panel > .trip-identity-wide { padding: var(--space-xs) var(--space-sm); line-height: 1.2; }
.cockpit .journey-panel:has(> .trip-identity-wide) .live-map { container-type: inline-size; }
.cockpit .journey-panel:has(> .trip-identity-wide) .map-bus span {
  bottom: auto; top: 50%; left: auto; right: calc(100% + var(--space-xs)); transform: translateY(-50%);
  width: max-content;
  max-width: min(calc(var(--touch-driver-control) * 2), calc(50cqw - 50% - var(--space-xs) - var(--space-xxs)));
  white-space: normal; overflow-wrap: anywhere; line-height: 1.15;
}
/* On shallow maps, keep the tile status beside the bus and above the credit. */
.tile-note.compact {
  left: auto; right: var(--space-xs); top: var(--space-xs);
  max-width: calc(50% - var(--driver-brand-icon) / 2 - var(--space-sm));
  line-height: 1.15;
}
.bottom-nav { border-radius: 0 0 var(--radius-sheet) var(--radius-sheet); background: linear-gradient(var(--color-surface),var(--driver-color-paper-end)); gap: 0; }
.nav-item { border-top: 0; }
.nav-item.selected { background: transparent; }
.nav-item .icon { width: var(--space-xxl); height: var(--space-xxl); }
.choices { display: grid; }
.pager { display: flex; gap: var(--space-md); align-items: center; justify-content: space-between; grid-column: 1 / -1; }
.pager .btn { min-width: calc(var(--touch-driver-control) + var(--space-xxl)); }
.measurements { display: grid; gap: var(--space-sm); align-content: start; }
.diagnostics-page .kv { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); overflow-wrap: anywhere; }

.map-stop { align-items: center; }
.live-map .leaflet-tile-pane { filter: saturate(.55) brightness(1.04); }
@media (prefers-color-scheme: dark) {
  .live-map .leaflet-tile-pane { filter: grayscale(.82) invert(.9) brightness(.68) contrast(.9); }
}
.student-form .card { padding: var(--space-md); gap: var(--space-xs); }
.student-form .field { padding: var(--space-sm); font-size: var(--driver-font-callout); line-height: 1.25; }
.student-form .split > .card { font-size: var(--driver-font-callout); line-height: 1.25; }
.student-form .confirm .row { display: grid; grid-template-columns: 1fr 2fr; gap: var(--space-md); }
.student-form .confirm .row .btn { padding-inline: var(--space-sm); min-width: 0; white-space: normal; margin-left: 0; }
.report-reasons { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--space-lg); }
.report-page, .report-delay { gap: var(--space-sm); }
.report-heading { flex: 1; min-width: 0; }
.trip-identity { min-width: 0; overflow-wrap: anywhere; }
h2.trip-identity { font-size: var(--driver-font-body); line-height: 1.2; }
.report-heading .trip-identity { font-size: var(--driver-font-min); }
.report-delay { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); column-gap: var(--space-lg); }
.report-delay > h2 { grid-column: 1 / -1; }
.report-delay > .card { padding: var(--space-sm) var(--space-lg); gap: var(--space-xs); }
.report-minutes { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--space-md); }
@media (prefers-reduced-motion: reduce) { button { transition: none; } }

.draft-library .btn, .draft-library .pill { min-height: calc(var(--touch-driver-control) - var(--space-lg)); }
.draft-library { gap: var(--space-sm); }
.draft-library > .card { padding: var(--space-sm) var(--space-lg); gap: var(--space-xs); }
.library-filter { min-width: 0; max-width: calc(var(--touch-driver-control) * 4); flex: 1;
  font: inherit; color: var(--color-text-primary); }
.draft-library-rows .item { flex: 1; min-width: 0; }
.draft-library-rows .row { flex-wrap: nowrap; }

.preparation-page { gap: var(--space-sm); }
.preparation-page .card { padding: var(--space-md); gap: var(--space-sm); min-width: 0; grid-template-columns: minmax(0, 1fr); }
.preparation-page .split { min-width: 0; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); }
.preparation-page .list { min-width: 0; }
.preparation-page .row .btn { white-space: normal; padding-inline: var(--space-sm); flex: 1; }
.preparation-page > .row .btn { flex: none; padding-inline: var(--space-xl); }
.preparation-page .item { min-width: 0; padding: var(--space-sm); }
.preparation-page .who { min-width: 0; flex: 1; }
.preparation-page .who > * { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preparation-page .choice { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preparation-detail { overflow-wrap: anywhere; }
.roster-page { grid-template-columns: minmax(0, 1fr); }
.roster-page .student .who { min-width: 0; flex: 1; }
.roster-page .student .who > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.roster-page .student > .row { flex: none; }
.roster-page, .roster-filters, .roster-search, .roster-undo { gap: var(--space-sm); }
.roster-heading { flex-wrap: nowrap; gap: var(--space-md); }
.roster-heading > .row { margin-right: auto; gap: var(--space-md); }
.roster-heading .btn, .roster-page .student .btn { padding-inline: var(--space-md); }
.roster-meta { font-size: var(--driver-font-min); display: grid; gap: var(--space-xxs); overflow-wrap: anywhere; }
.roster-meta .banner { padding: var(--space-xs) var(--space-md); }
.roster-page .student { padding: var(--space-sm) var(--space-md); }
.roster-page .student .who { font-size: var(--driver-font-min); }
.roster-page .student .name { font-size: var(--driver-font-body); }
.roster-filters .card { gap: var(--space-sm); padding: var(--space-md); }
.roster-filters .choice { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.roster-filters .list { display: grid; gap: var(--space-sm); }
.roster-undo .card { overflow-wrap: anywhere; }
.student-form > .row { flex-wrap: nowrap; }
.student-form { gap: var(--space-sm); }
.student-form .card h2 { font-size: var(--driver-font-callout); overflow-wrap: anywhere; }
.roster-details .card { overflow-wrap: anywhere; min-width: 0; }
.roster-details .card h2 { font-size: var(--driver-font-headline); }
.roster-details .card { font-size: var(--driver-font-callout); }
.editing-student-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;
