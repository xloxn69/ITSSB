# I.T.S.S.B. — Crosswalk design system

Crosswalk is the visual language of the iOS app, the Pi driver screen and the
web apps. Its job is the product's job: show a family where the bus is **and
how old that is**, and show a driver the state of the bus in one glance. A
screen that looks live when it is not is a defect, however good it looks.

The tokens live in two files that a test keeps identical:

| Platform | Source | Used by |
|---|---|---|
| iOS | `apps/ios/Packages/ITSSBDesignSystem` (`AppColors`, `AppFonts`, `AppSpacing`, `AppRadius`, `AppStroke`, `AppElevation`, `AppMotion`, `AppSymbols`, `StatusTone`, components) | the iPhone app |
| Web | `packages/ui/src/tokens.ts` (CSS custom properties from `tokensCss()`) | the driver screen (`apps/driver-ui`) and `apps/web` |

`packages/ui/src/parity.test.ts` fails when a color differs between them (spacing,
radii and type are kept in step by hand);
`contrast.test.ts` fails when a text or status color drops below WCAG AA.
SwiftLint rejects literal colors, paddings and radii outside the package.

## 1. Rules

1. **Truth before polish.** Every position shows its age next to it; every
   estimate shows when it was made; every check-in shows its source. Nothing
   pulses or animates to suggest movement.
2. **Color never works alone.** A status is a color, a symbol and words.
3. **Yellow is a fill.** Brand yellow fills the live bus marker and primary
   buttons, with ink on top. As text or tint it is `brandText`.
4. **Yellow means "the bus is here now".** A stale or no-GPS bus marker is grey
   with a badge and a "Last known" chip, never yellow.
5. **One way to do each thing on each surface**: one card, one primary button, one banner, one
   empty state, one header pattern.
6. **Text grows.** iOS uses Dynamic Type text styles only; ages and names wrap
   rather than truncate.

## 2. Color

All values are light / dark. Contrast is measured as text on `surface` / on
`background` / on the tone's own wash (light theme; dark is in the test).

### Surfaces and text

| Token | Light | Dark | Use |
|---|---|---|---|
| `background` | #F7F7F5 | #121314 | Every page, lists included |
| `surface` | #FFFFFF | #242527 | Cards |
| `surfaceRaised` | #FFFFFF | #2B2D30 | Cards and controls over the map |
| `surfaceMuted` | #EEEEEA | #292C30 | Inputs, disabled fills, quiet chips |
| `border` | #DEDED8 | #33373C | Hairlines around cards |
| `borderStrong` | #858A91 | #6B7078 | Edges of fields and secondary buttons (3:1) |
| `textPrimary` | #16181B | #F2F3F5 | Body text |
| `textSecondary` | #5C6168 | #A3A9B1 | Supporting text (6.24:1) |
| `textTertiary` | #63686F | #8E949C | Footnotes (4.7:1 on `surfaceMuted`) |
| `brand` | #F2B300 | #FFD13C | Fills only: live bus marker, primary buttons |
| `onBrand` | #16181B | #16181B | Text on `brand` (9.5:1) |
| `brandText` | #7A5600 | #FFD13C | Links, selected tab, pickers (6.65:1) |
| `brandWash` | #FFF1BF | #3A2F0A | Selected row or tab background |
| `route` | #2F6FDE | #75A1FF | The approved route line |
| `assignedStop` | #16181B | #F2F3F5 | The family's own stop on the map |
| `markerOutline` | #16181B | #16181B | Outer ring on map markers |

### Status

| Tone | Light | Light wash | Dark | Dark wash | Contrast (light) | Symbol |
|---|---|---|---|---|---|---|
| fresh (live) | #176B3A | #E3F4EA | #54C98B | #163322 | 6.56 / 6.12 / 5.75 | `location.fill` |
| aging | #8A5200 | #FFEBD2 | #F0A23B | #3A2810 | 6.39 / 5.96 / 5.50 | `clock` |
| stale | #B3261E | #FBE4E2 | #FF625C | #3D1C1A | 6.54 / 6.09 / 5.38 | `exclamationmark.triangle.fill` |
| no GPS | #46549E | #E6E9F7 | #8FA2F0 | #1F2545 | 6.95 / 6.48 / 5.75 | `location.slash.fill` |
| offline | #505866 | #ECEEF1 | #B3BBC8 | #262A30 | 7.17 / 6.68 / 6.17 | `wifi.slash` |
| unknown | #62676E | `surfaceMuted` | #8E949C | `surfaceMuted` | 5.70 / 5.31 / 4.90 | `questionmark.circle` |

Dark-theme fresh, aging, stale, no-GPS and offline colors are 5.4:1 or better
on every surface and wash; dark unknown is 4.9:1 on `surfaceMuted`.
Primary text on any wash is 12:1 or better. Freshness runs green → amber →
red; "can't get data" (no GPS, offline) uses cool hues so it never reads as
merely old. These are attributes, not run states (docs/08).

## 3. Type

iOS uses system text styles, so Dynamic Type scales everything. Caption is the
smallest style used.

| Token | Style (default size) | Use |
|---|---|---|
| `largeTitle` | Large Title bold (34) | Screen titles |
| `title` | Title 2 semibold (22) | Section titles, empty-state titles |
| `statusTitle` | Title 3 semibold (20) | The status line on a card |
| `headline` | Headline (17 semibold) | Row titles, button labels |
| `body` | Body (17) | Text |
| `callout` | Callout (16) | Supporting text |
| `subheadline` | Subheadline (15) | Pill labels, secondary lines |
| `age` | Subheadline semibold, monospaced digits | Every age ("Updated 11s ago") |
| `footnote` | Footnote (13) | Notes ("Estimates can change") |
| `caption` | Caption (12) | Map chips only |

The driver screen is a 1280×720 seven-inch panel (about 0.12 mm per px) read
at arm's length, in gloves, often in sunlight. Its scale (`driverType`, px):
`hero` 56 and `glance` 44 for what is read while moving, `title` 34,
`headline` 28, `body` 22, `callout` 20, and `min` 20. Nothing is smaller.
(Body was 24 in the first draft; at 24 the parked-only forms no longer fit
the 720 px screen, and a scrolling form hides its Send button.)
The system font only, so the Pi needs no downloaded fonts.

## 4. Space, shape, elevation, motion

- **Spacing:** 4-point scale `xxs` 2, `xs` 4, `sm` 8, `md` 12, `lg` 16, `xl` 24,
  `xxl` 32, `xxxl` 40. Screen inset 16 on iOS, 24 on the driver screen.
- **Radii:** `sm` 8, `md` 12 (buttons, fields, banners), `card` 16, `sheet` 24,
  capsules for pills and chips.
- **Strokes:** hairline 1, ring 2, banner bar 4; driver borders 2.
- **Elevation:** `flat` (list cards: hairline, no shadow), `floating` (cards and
  buttons over the map: raised surface plus a soft shadow), `overlay` (sheets,
  toasts). The Pi cockpit uses a navy frame and raised tiles with local gradient and shadow tokens; forms keep clear borders.
- **Motion:** `fast` 150 ms (press, chips), `base` 200 ms ease-out (cards,
  banners, status changes), `slow` 350 ms (map camera, sheets). Under Reduce
  Motion: a 150 ms crossfade and no camera glide. Nothing pulses, ever.
- **Touch:** iOS 44 pt minimum, buttons 52 pt. Driver buttons 96 px (11.6 mm);
  keys, choices and fields 80 px (keyboard keys 72 px, but wider) so forms fit
  the screen; status-bar chips 80 px; primary actions 128 px or more (`driverAction`).
  Separate controls are at least 16 px apart and destructive ones 24 px or more; keys
  inside one keypad or keyboard are 8–12 px apart, as one target grid.

## 5. Iconography

SF Symbols on iOS, one name per meaning (`AppSymbols`): bus `bus.fill`, stop
`figure.stand`, check in `qrcode.viewfinder`, checked in
`checkmark.circle.fill`, cancelled `xmark.circle`, completed
`checkmark.circle`, no access `lock.fill`, signed out
`person.crop.circle.badge.exclamationmark`, failed `exclamationmark.icloud`,
plus the status symbols above. The driver screen uses shapes that survive
glare and color blindness: ✓ ok, ▲ warning, ✕ problem, ○ unknown.

## 6. Components

| Component | iOS | Driver CSS | Notes |
|---|---|---|---|
| Card | `.cardStyle()`, `.floatingCardStyle()` | `.card` | Sheet tiles use `.cardStyle()`; floating only over the map |
| Status pill | `StatusPill(label, tone:, age:, symbol:)` | `.pill.lv-*` | Symbol + words + age; wraps at large text; `symbol` for non-position states (✓ approved, hourglass pending) |
| Primary button | `.buttonStyle(.primary)` | `.btn.primary` | Full width, brand fill, ink label |
| Secondary button | `.buttonStyle(.secondary)` | `.btn` | Surface, hairline, ink label |
| Destructive | `.buttonStyle(.destructive)` | `.btn.destructive` | Stale-red label, kept apart from other controls |
| Map control | `.buttonStyle(.mapControl)` | — | 44 pt glass circle (raised circle before iOS 26) |
| Banner | `Banner(title, message:, tone:)` | `.banner.lv-*` | Wash, leading bar, symbol; in reading order, not over the map |
| Empty / error | `EmptyStateView(title, symbol:, detail:, action:)` | `.empty` | One template for empty, error and no access |
| Bus marker | `BusMarkerView(tone:)` | — | Yellow for fresh/aging, grey + badge otherwise, double ring |
| Freshness chip | `FreshnessChip(text, tone:)` | — | Above the marker: "Bus 12 · 11s", "Last known · 5 min" |
| Stop marker | `StopMarkerView()` | — | 28 pt ink circle; the map is framed below the Follow control |
| List page | `.crosswalkList()` | — | Lists and forms on `background` |
| Fit or scroll | `FitOrScroll { … }` | — | Centers an empty state; scrolls it at large text so its action is never cut off |

### Welcome and first-use setup (iOS)

Welcome leads with the brand mark, one heading and the location explanation. Alerts, school-controlled access and estimate limits stay in supporting text. Get started is the primary action; Sign in remains a separate, plainly styled action. At accessibility text sizes, actions scroll with the introduction.

Sign-in keeps one step per screen: email entry, then Check your email with the destination address beside the code field. Email, Apple sign-in, resend cooldown, different-email recovery, errors and school-approval wording remain available. The mark and environment badge share a compact top row. First-use setup keeps the current request decision above invitation choices; each choice contains its own audience explanation. A request is never presented as approved tracking access.

### Layout (iOS, signed in)

Map-first with a persistent sheet. The map fills the screen behind
everything; a bottom sheet that never closes holds the three tabs and their
navigation. It rests at three heights:

| Height | Shows | Map |
|---|---|---|
| Collapsed | The Track header (student · route, status, age) and the tab bar, with `sheetInset` above and below the header. Sized from the measured header, so it fits any text size, and never lower than `sheetCollapsedMinimum` | Framed above it |
| Medium (default for Track) | Compact child/trip identity, status and age, arrival estimate with its generation age, stop and check-in. Longer warnings and school notices remain scrollable | Framed in the top half |
| Large (required for My Route and Alerts) | Track becomes a trip overview with stop, check-in and details, followed by the same truthful route/stop/bus map in a noninteractive preview. The preview is omitted at accessibility text sizes to prioritize text. Other tabs show their full task page | The background map is covered below its toolbar row; Track includes an overview |

Route, Follow, compass and Account stay anchored to the background map at every sheet height and are never moved into the sheet. The full-height sheet stops below that toolbar row (`AppSpacing.mapToolbarReserve`), so the controls stay visible and reachable on every tab and at every text size. While Account is open, the map's Account button is hidden. Follow keeps reduced-motion preferences and says Show last position when the marker is historical. Account opens a dismissible sheet. The sheet, its header, task pages and navigation footer share `AppColors.background` in light and dark appearance; cards keep the separate surface token. The three bottom tabs are Track, My Route and Alerts. Switching from Track to My Route or Alerts expands to large, and those task pages cannot be collapsed. Track uses three sheet heights at standard text sizes and compact/full heights at accessibility sizes, where its compact summary can exceed the system middle stop. Its smallest height includes the measured summary and navigation space without subtracting the screen inset. The tab bar reserves layout space below every page, so the final list row remains reachable above it. Changing tabs keeps form and navigation state mounted. Mounted is not visible: approved-route and Alerts reads run only for the selected page while the app is foreground and Account is closed. Returning rechecks access before showing those reads; selecting an already selected failed tab retries its reads. Shared tracking remains at the signed-in shell so the map and its ages keep updating. A pushed check-in retains its run subscription until popped, even offscreen, so a changed run invalidates an unanswered command. Hidden form keyboards and camera entry close without discarding drafts or unanswered commands. Inactive pages remove native text editors and the first-use scroll surface; the form models, bound drafts and navigation remain mounted. Returning recreates editors without restoring keyboard focus.

Track measures the intrinsic compact summary independently of scroll position and expanded content, so scrolling or expanding the estimate cannot inflate the collapsed height. Collapsing returns the summary to the top. Empty/error states center in the available expanded space and scroll when needed.

The compact guardian overview names the first two authorized school records, counts any others and puts View trips on the right. The whole row opens the trip list. At narrow widths and accessibility text sizes the action stacks below the names. It never substitutes a selected bus's status for another student. Medium height shows each student's direction, route, status and complete freshness/estimate detail; full height adds stop context. The compact header is measured separately and returns to the top after scrolling.

The selected trip uses one identity/status header, a plain stop row and a check-in action. Explanatory detail is plain text; school notices retain a separate surface. Full height adds the route map after the trip facts. The map stays drawn on every tab, so the bus
marker and its age chip keep their meaning while Alerts or Account is open.
The map uses Apple's muted standard style, with points of interest hidden. No color overlay changes the map, route line or freshness colors.

Tracking makes a
valid arrival estimate the largest value, paired with its generation age;
no-fix, stale or disconnected states suppress that estimate. Stop proximity
wording and check-in emphasis use the same verified, connected, fresh
location policy as the marker. An old at-stop status becomes historical and
shows the last location update time; it does not imply the bus is still
there. A neutral student check-in action remains available for an active trip.
The map initially
frames the bus and assigned stop with annotation padding. My Route frames the
approved path and stop, opens directly to the route, and exposes walking
directions, student check-in and enrollment actions. Alerts separates Activity
from Preferences. Account shows profile, approved assignments and settings;
full build diagnostics are debug-only, and the version remains visible.
The current contract has no scheduled pickup, AM/PM metadata or ordered full
stop list; those controls, counts and timelines are not invented.

### Driver cockpit

The driver extension (`driverColors`, `driverLayout`, `driverTokensCss()` in
`packages/ui`) uses navy chrome, a blue Start Route action, yellow Record
Route, and neutral QR and student actions. It has its own cool surfaces in
light and dark; the family-map palette stays separate. Status tones keep
their existing meanings. Disabled actions keep a visible reason, rather than
using color alone. All vectors are local and the screen works without a
font or image download.

Home matches the bus cockpit layout: the existing brand banner, compact
GPS/network/server/sync indicators and local clock above a bus heading,
parked status, daily trip actions, live map and Home / Saved routes /
Report delay / Device navigation. Saved routes opens recordings retained on
this bus; new recording is secondary inside that library, while an in-progress
recording keeps a Continue recording action. Device opens diagnostics. Report delay opens the outbound report
form and visibly names the missing prerequisite while unavailable: an
unlocked driver, active trip or confirmed safe stop. The bar remains on all
four destination roots, highlights the current destination, and retains the
saved-route page and unfinished report choices when returning. Recording,
student details and confirmation steps use their existing Back controls;
the moving view keeps its restricted controls.
Every driver screen fits the 1280×720 panel without scrolling. Long rosters,
recordings, stops, diagnostics and histories use Previous/Next pages. Reports
separate reason selection from delay selection and history; detailed student
changes and run notices have their own pages. PIN and detail screens retain
Back controls. The screenshot job fails on overflowing content or clipped
controls, including every list page in both appearances.

Next-stop progress keeps the server telemetry measurement time; fetching a cached route never resets its age. Tab pages stay mounted on iOS so switching tabs preserves unfinished forms.

The map draws OpenStreetMap street tiles, the approved path in blue, approved
stops, and the Pi's own GPS position. It never substitutes a route point for
a missing fix. The position's age keeps advancing locally; after five seconds,
a failed map update, or a no-fix status, its marker is last-known and grey.
A no-fix report removes the marker when the next map response arrives. Route
and GPS layers keep working if street tiles cannot load, with an explicit
street-tiles-unavailable label. Street tiles require internet and send the
viewed area to OpenStreetMap; no student data or credential is sent. The small
© OpenStreetMap credit remains visible; the library badge is omitted. Tiles
use a muted color treatment so route and bus marks stand out. There is
no bulk tile download or offline tile cache beyond the browser's normal HTTP cache.

The map is read-only while driving. Local `/api/map` requires the kiosk
session and an unlocked driver, takes no run/route/coordinate arguments, and
returns no students, check-ins or credentials. Geometry uses the same
server-side device/run/grant checks as the roster. A cached route keeps its
age and is cleared on a known refusal. The server's next stop and estimate
are displayed only when provided; ETA keeps its generation time and expires
locally. Details and actions remain subject to the existing parked guards.

On the driver screen, status marks (`.dot`) are filled shapes, ✓ ▲ ✕ ? –, and
the driving view (D13) leads with GPS, internet, school server and sync tiles
at `glance` size, each with its age.

## 7. Accessibility

- AA for all text (4.5:1) and 3:1 for marks, in both themes (tested).
- At accessibility text sizes the status card scrolls and keeps a strip of
  map visible; ages, names and codes wrap.
- VoiceOver: status symbols are hidden (the words say it); the bus marker
  reads its bus label and age; ages read as words ("11 seconds ago").
- Reduce Motion is honored everywhere (§4).

## 8. How it was chosen

A design council reviewed every iOS state (56, light and dark, plus large
text) and every driver state (48, at 1280×720): one reviewer for family
trust (stale versus live), one for visual design and brand, and one for
accessibility and in-bus use. The decisions and their reasons are recorded
in docs/17 (record: Crosswalk design system).
