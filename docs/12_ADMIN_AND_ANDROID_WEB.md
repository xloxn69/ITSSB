# I.T.S.S.B. — School administration and Android web

**Intelligence Transportation System for School Buses**  
Status: proposed web scope using the same backend rules as the Pi and iOS app. [Documentation index](README.md).

## 1. Why a web application is part of the system

The backend needs an authorized human workflow for approving routes, assignments, and guardian relationships. Without that workflow, a pending request has no reliable destination and a driver cannot know which route version is approved. Staff also need a way to correct cancellations, replacements, and operational issues without editing database rows manually.

A responsive family website provides Android access to the same transportation records. The staff and family interfaces can share a codebase while using separate navigation and permission checks. The backend remains the authority for both. A browser path named `/admin` is not an access-control mechanism.

The existing visual atlas covers the 24 driver and 28 iPhone screens. The web views described here are additional implementation requirements; their layouts were not included among those 52 concepts.

## 2. Suggested web structure

Use a maintained web stack that the implementer can support, such as React with an appropriate build tool or Next.js if its server features are needed. The framework choice is provisional. Build static client assets once during release rather than using a development server as the production service.

Recommended boundaries are family views, staff views, shared authentication, domain data adapters, common status components, and an API/repository layer. Keep the backend query names and response semantics aligned with [08_DATA_CONTRACTS_AND_API.md](08_DATA_CONTRACTS_AND_API.md).

After sign-in at the default URL, resolve active staff access through the existing server-authorized routes query: staff open their workspace; other accounts open family tracking. Explicit staff, family and purpose-specific invitation links keep their destination through sign-in. Accounts with active staff access can switch between **Staff workspace** and **Family trips**; family selection and unfinished Join/Link forms remain mounted across that switch. Unanswered school-student commands belong to the signed-in session, so hiding staff forms during a failed or denied access check cannot replace their retry identities. They remain inaccessible until staff access returns. Sign-out discards both workspaces and these commands. Staff pages and forms stay unmounted until staff access is confirmed, and a later denial or read failure removes them. An unavailable access check offers retry and an explicit family destination rather than guessing that the account lacks staff access. These are navigation decisions; the server continues to authorize every read and write independently.

Native SwiftUI views cannot simply be copied into an Android browser. Share contracts, permission rules, copy, and acceptance cases across the clients; implement platform-appropriate views separately.

## 3. Staff workflows

| Workspace | What staff do | Required feedback |
|---|---|---|
| Organization and access | Authorize staff/drivers and review membership | Current role, scope, who changed it, effective status |
| Devices and buses | Enroll or revoke a device, associate a vehicle, inspect health | Pairing state, last contact, software version, queue/fix age |
| Route library | Find drafts, approved versions, and retired routes | Direction, version, effective dates, reviewer |
| Route review/editor | Review recorded path, stops, ordering, gaps, instructions | Draft changes, validation results, explicit approval action |
| Enrollment queue | Review private details and eligible stop choices | Pending/approved/declined state and reason |
| Guardian links | Verify the intended relationship | Evidence/workflow status, scope, revocation action |
| Service exceptions | Record no-service days and late starts | Affected school date, configured time zone, all-route scope and family notice preview |
| Run supervision | See current permitted runs and their information quality | Position age, GPS/network health, route version, replacement history |
| Reports and corrections | Review driver reports and append office attendance corrections during active trips, with current same-route approval | Family-status preview, required reason and confirmation; exact-target conflict detection, safe retry, original and correction author/source/times in history |
| Delivery and maintenance | Inspect alert failures, exports, retention, and restore readiness | Job state, limited diagnostics, authorization and confirmation |

Show operational uncertainty directly. A device that has not reported for several minutes should not appear as a normally moving bus. A GPS-derived possible delay should not be presented as a confirmed mechanical problem.

## 4. Route review and publication

A driver-recorded route arrives as a draft. Staff should inspect the geometry and stop order, especially gaps, loops, parallel streets, accidental pauses, and direction-specific access. Review stop labels and pickup instructions as operational information, not merely map decoration.

Approval creates or activates a version with an effective date. Keep the current run pinned to the version it started with. For an active detour, use an explicit run amendment/report and appropriate family message rather than silently changing the reusable route behind every client.

A draft save, submission, approval, rejection, and retirement are distinct actions. Preserve who performed each action and its time. Avoid a generic Save button that unexpectedly publishes a route to families.

## 5. Student assignment and address review

The Students directory uses bounded pages of 25 records with Previous/Next controls and indexed name search across the whole directory. Page counts are returned records, not school totals. Newest records lead an unfiltered directory; search results use relevance. Changing the name search resets the page. Staff can still open a newly saved child directly from its receipt. An older backend without the directory endpoint shows an explicit load failure instead of a silently incomplete fallback.

The enrollment queue shows the requested private name/address information only to appropriate reviewers. The reviewer verifies the school relationship and eligible stop selection, resolves geocoding ambiguity, and approves or declines with a useful reason.

Keep the geocoding provider's data flow explicit: entering an address may send it to the configured provider. Decide and document that provider, permitted fields, and retention before pilot use. A manual approved-stop selection path should remain available when automatic geocoding fails.

Staff should not approve a stop solely because it is nearest by straight-line distance. Route direction, actual pedestrian access, road crossings, and school transportation rules determine eligibility. The software can present candidates and distances; staff retain the approval responsibility.

An assignment has effective dates and direction applicability. Removing it preserves the student's account and relevant history. A driver-initiated removal is displayed with its reason and source. Reinstatement creates an authorized recorded change rather than deleting the original removal event.

## 6. Guardian verification

An adult account cannot establish a relationship by searching a name. Use the school's approved verification process and issue a scoped invitation or approved link. Display pending and revoked relationships clearly.

On revocation, future backend reads and alert jobs must fail their relationship check. Known client state should be cleared. The [security guide](11_SECURITY_PRIVACY_AND_ACCESS.md) explains the unavoidable limitation for an already cached offline view.

## 7. Cancellations and replacement buses

Cancel a scheduled service/run explicitly and record who acted and why. The live/family interfaces should receive a cancellation state and relevant notice, not an empty map that looks like a technical error.

A replacement vehicle may serve the same approved route. **Arrange replacement** cancels the original trip and records a selected bus as a plan. It checks that the selected device exists, is not revoked and has no active trip; it does not contact a driver, acknowledge dispatch, verify a grant or route installation, check GPS readiness, or start a trip. Staff must contact the driver separately. Show the selected bus and aged device contact alongside explicit unknown driver, access and departure stages. Recent contact is not readiness. A normal authorized driver start checks access and links the real replacement trip. Preserve one clear active assignment and ordering history. A second device cannot claim an active run simply by supplying its ID.

Late starts and special-day service belong in the service exceptions or scheduled-run configuration. Authorized staff explicitly configure the school IANA service time zone; browser settings never choose service-day boundaries. Existing exceptions keep their recorded zones, including after a school setting changes. Store service zones separately from UTC event timestamps.

## 8. Android/family features

The first responsive family site should provide sign-in, approved assignments, tracking, stop details, alerts, enrollment, guardian linking, eligible check-in, and account management. Use the same meanings as the iPhone app for fresh/stale data, pending actions, accepted check-in, and completed/cancelled runs.

Track leads with the selected child, trip direction, current status and its age before the route drawing. A usable arrival estimate keeps its generation age beside it; a stale, disconnected or no-fix position never gains an estimate. Current school notices stay beside the trip answer. Completed, cancelled and no-service states explain the next step without repeating a preference form. **Alert settings** is a separate destination (`#/alert-settings`) for the selected assignment, with **Back to Track** and the same child/trip selection. Track keeps a compact last-confirmed preference, any unconfirmed-save warning and the in-app alert list. The same tracking and preference-command owner survives settings, other family tasks and browser back navigation.

The selected assignment shows its read-only check-in record, distinguishing a student's scan, a staff record and a correction. Recorded and school-received times remain separate; a record does not establish current custody, and a missing record does not mean absent. **Recent trip records** pages through captured approved rosters, at most ten trips at a time, retaining their frozen student, route and stop labels. Switching child, page or data source discards delayed answers from the previous selection. Hiding Track, switching to the staff workspace, or hiding the browser document stops these reads; reopening starts fresh reads. Retry only reads records and never submits attendance. The server authorizes each query. Deploy the receipts endpoint and indexes before releasing this client.

**My requests** shows server-provided submission dates, school status and decision reasons. A failed list offers **Try again**, which restarts both reads without sending a new application. Empty history links to route and guardian code entry. Approved records lead to choosing an approved trip; request history has no assignment IDs and must not guess a child's trip from a display name. School-help details belong to the selected request only, remain selectable if copying fails, and are shared through the family's usual school contact; no school contact directory or approval deadline is invented.

For camera scanning, provide an explicit user action, explain the permission, and keep a compatible manual invitation-code alternative. A trip check-in fallback must preserve authorization and the distinction between pending and accepted records. Students without phones use the authorized staff procedure.

Approaching-alert controls show the last confirmed preference. A lost save response does not prove that the old or requested choice is in effect: show the exact requested change separately, retain its identity across child/trip navigation, and lock editing until **Retry save** receives an acknowledgment. Subscription updates reconcile the shown saved choice, including changes made elsewhere; an older acknowledgment cannot replace a newer subscribed choice. A definite first validation refusal permits a new edit, while a refusal after uncertainty retains the original command. Sign-out and confirmed assignment removal clear protected state. Failed alert reads expose retry and restart on reconnect or foreground return, retaining unanswered writes.

A browser tab may be hidden, suspended, or closed. Do not promise that a web page remains a continuous background tracking process. A visible live subscription and a notification delivery channel are separate features. Validate browser notifications on the actual supported devices before promising parity with iOS.

## 9. Mapping

MapKit JS is a possible Apple Maps implementation for the website. Apple's documentation supports web embedding across platforms including Android, with annotations and overlays; it also specifies Maps-token authorization for initialization and certain API calls. See [MapKit JS](https://developer.apple.com/documentation/mapkitjs).

That setup is separate from native SwiftUI MapKit. Configure the chosen web mapping provider and its credentials, domain restrictions, terms, and usage limits deliberately. Do not put a private signing key in browser JavaScript.

Draw the approved school route. A generic fastest-driving route does not automatically match an ordered school-bus route. If the map cannot load, show the textual stop, trip status, last update time, and appropriate ETA state. Map rendering failure should not hide all useful transportation information.

## 10. Accessibility and small screens

Family views need large controls, readable text, meaningful focus order, and text alternatives to the map. Staff tables need usable filtering, pagination, clear empty states, and detail views that avoid squeezing every field into a phone-width grid.

Use names and words as well as status colors. A stale position, pending enrollment, and cancelled trip should have distinct explanations and recovery actions. Retain the selected student/run context while navigating into a notice or stop detail.

Family tracking announces meaningful status, stop progress, arrival estimate and driver-report changes through polite live regions. Position age, estimate generation age and report age remain readable alongside them but outside those regions, so the one-second freshness clock does not repeatedly announce the card. Browser regressions advance the clock on a mounted page; VoiceOver/NVDA acceptance still requires an actual assistive-technology session.

Staff Students also supports school-created children without phone accounts: create the child and first route/stop atomically, add another route/direction on the same card, then issue a guardian invitation for separate school approval. Unanswered writes keep their exact command across staff section navigation and access denials. A denial cannot prove whether an earlier attempt saved; restore access and retry the same request before starting another; confirmed receipts require an explicit new request before another creation. The receipt links directly to the saved student through a staff-gated lookup independent of the bounded directory. That card shows current assignments and guardian relationships.

## 11. Staff audit and support tools

Provide a limited diagnostic view with run IDs, device contact age, queue depth, schema/application version, and delivery/error codes. Do not default to exporting full payloads, private addresses, or authentication tokens.

Every sensitive mutation needs server-side authorization and an audit event. Confirmation is especially useful for cancellation, route publication, assignment removal, device revocation, and data exports. These are product confirmations for the authorized human workflow, not a reason to stop building the documentation.

Support staff should have a clear way to distinguish a failing receiver, a disconnected router, a rejected credential, an outdated app, and a server problem. Follow the [troubleshooting guide](16_TROUBLESHOOTING.md) and link to the relevant evidence rather than guessing from a single icon.

## 12. Acceptance and related sources

Verify that the same account receives equivalent authorized trip meaning in iOS and web. Check wrong-organization URLs, stale browser state after revocation, multiple-student switching, camera denial, closed tabs, expired invitations, route-version changes, and notification links after completion. Confirm that staff actions produce the expected audit history and family state.

- [Convex authentication in functions](https://docs.convex.dev/auth/functions-auth).
- [Convex React client](https://docs.convex.dev/client/react).
- [Apple MapKit JS](https://developer.apple.com/documentation/mapkitjs).
- [Data contracts](08_DATA_CONTRACTS_AND_API.md), [security](11_SECURITY_PRIVACY_AND_ACCESS.md), [testing](13_TESTING_AND_ACCEPTANCE.md).

The page grouping and school workflow above are recommended product design choices, to be finalized with the responsible transportation staff.

## 13. What is built now

`apps/web` is React with Vite, built to static files. Hash routes are used, so no server routing is needed.

- **Family tracking (`#/`).** Our own email-code sign-in (Clerk headless, no Clerk prebuilt screens), then the same states and words as the iPhone app: loading, live, waiting for an update, last known location (stale), waiting for the first position, GPS unavailable (no fix or no receiver), trip completed or cancelled (including today's run after it ended, and a pending replacement bus), today's service-calendar notice, no trip, tracking not available, signed out, and error. The age advances every second without a new update. Nothing is called fresh until verified server time arrives (docs/08 §8.1), and it is measured again whenever the tab becomes visible. A child selector groups assignments by the optional authorized `studentId`, followed by a direction/route/stop trip selector for that child. Equal names never establish identity. Distinct equal-name records get numbered record labels; duplicate trip descriptions get numbered trip labels. Legacy responses retain separate assignments and unknown direction. If the selected assignment disappears, clear its trip and require an explicit choice of current trips; never silently open another child. Family task pages always offer Track, and the brand returns to the current family or staff home. Returning from a task preserves the selected assignment; visited Join/Link drafts remain in memory for browser Back. Tracking remains mounted after its first visit until sign-out; opening a task directly does not start tracking in the background.
- **Route and alert details (family).** Under the trip, "My route and stop" opens the approved route diagram (with no bus), the student, route and stop, and a walking-directions link to Google Maps. Each alert in the inbox opens to its stop, estimate times and send time, and says whether the trip has ended, has a newer estimate, or still uses this one. While the connection is lost it says it can't confirm.
- **Map.** No map provider is configured yet, so the approved path, assigned stop and bus position are drawn as a simple diagram, with a text summary beside it (§9).
- **Staff overview (`#/staff/overview`, also `#/staff`).** Default staff entry and the staff brand home open an overview of service exceptions on the server snapshot's service day, active trip records and pending enrollment, guardian-link and route reviews. Each section shows its server timestamp and advancing receipt age; a snapshot is not proof of a reporting bus or normal service. Active trips and request counts describe a first page, with `+` when continuation exists; route-review counts show `100+` at the legacy response limit. Links lead to the existing task pages. Overview, Trips, People, Routes and Administration group the same labelled destinations in a desktop rail and a collapsible phone menu; existing detail and filtered audit links still work. Device/driver inventory search and master-detail redesign are not part of this navigation change.
- **Staff (`#/staff/…`).** Routes (approved version, approver, stops), route review (waiting and decided drafts, path, ordered stops, checks, approve with confirmation, reject with a required reason; a revision of a route with enrolled children first asks where each enrolled stop's children go, suggesting a same-name or nearby stop, or removes them with a reason, and waits while a trip runs on the current version), buses and devices (contact age that turns to "not reporting" past the stale cutoff, family-facing bus name, add a device and replace its credential with the secret shown once, revoke with confirmation; [credential runbook](runbooks/device-credentials.md)), and drivers. The server checks active staff access on every call (docs/08 §11).
- **Drivers (`#/staff/drivers`).** Add a named driver person (no app sign-in). The driver chooses and confirms a local PIN under **Set up shift** on the safely stopped bus. Staff select **Approve a shift on the bus**, confirm the bus and its 10-character code, then approve that driver, approved routes and 4–16 hours. Approval, download and installed acknowledgement are separate receipts with original expiry and aged last bus check; a response sent to the bus is never labelled installed. An unanswered approval retries its exact saved scope; changing details requires an explicit new approval. Routine renewal, relief/reassignment and forgotten PINs use a new bus request, without file edits or restarts. Finish the trip first, or staff cancel/arrange replacement under Buses & devices. Revocation is enforced by the server immediately and by an offline bus when it reconnects; the original expiry still applies. Telemetry for an authorized run remains device-authorized. Technical provisioning of a legacy file grant remains secondary compatibility, with its secret shown once and never used as managed-mode fallback.
- **Staff (`#/staff/team`).** The directory lists active/inactive access separately from invitations. V1 active staff all have the same administrative capability. Deactivate or explicitly reactivate with a reason and exact-name confirmation; the directory shows who changed access, when, why and the staff website source. The server protects the last usable active administrator and rejects deactivated staff on every staff call, including an existing session or receipt retry. Identity and independently approved family relationships remain. Last-use time is not inferred. Single-use invitation codes admit new people only: revocation blocks future redemption, leaving existing accounts active; redemption never reactivates an account. The first account still comes from the internal bootstrap command (backend README).
- **Enrollment and guardian request history.** Both review queues open at Waiting for review and page through all retained matching requests, at most 10 per page, newest submission first. Apply Approved/Rejected status and inclusive UTC submission dates; enrollment also filters by route. Clear/apply filters starts at the newest matching page. Newest/Newer/Older controls report returned rows, not totals. Loading, failure and denied access remove private review cards; failed reads offer Retry history. Approval/refusal and identity verification are unchanged. Deploy the new staff queries and enrollment route/status index before updated staff web.
- **Invitation expiry.** Route, guardian and staff invitation lists show the absolute deadline. Validity waits for the existing uncached server-time endpoint, then advances using elapsed monotonic/wall time, without relying on a cached query timestamp or the browser's clock offset. Expired codes never become valid again from an older sample or query replay. Returning to a visible tab or reconnecting checks time again; a failed or timed-out check says “Expiry unconfirmed” and offers Refresh expiry. Known used/revoked/expired states stay explicit. The server still enforces redemption and revocation independently of these labels.
- **Invitation handoff.** Immediately after issuance, route, guardian and staff invitations offer Copy code, Copy invitation link and Print QR. The receipt identifies the intended route/person and purpose, shows the absolute deadline and keeps the code selectable when clipboard access fails. Printed output contains only that invitation. Links use the current website's `/join`, `/link` or `/join-staff` entry point, retain the code through sign-in and remove it from the address bar when the signed-in task opens; they never submit or grant access automatically. These are web links, without a claim of native Universal Link support. Raw codes remain in page memory only; later recovery means revoking the previous invitation and explicitly creating another. Do not log or store the code or link in analytics.
- **Inventory search and detail.** Buses & devices, Drivers and per-device Diagnostics use a named list plus one selected detail. Search matches only the current returned snapshot (up to 500 records per endpoint), not all retained inventory or grant history; this limit stays visible. Device filters distinguish active runs, missing contact and revocation. Driver filters describe listed grants without claiming that an omitted grant proves the bus has no permission. Switching selection or filtering keeps command drafts and one-time results in attached hidden panels; only the selected panel is accessible. A removed selection does not silently open another person or bus. Existing loading, error and no-access states clear the inventory. Keyboard activation moves to the selected detail and a labelled return button restores focus to the list. Full traversal beyond these endpoint limits remains outstanding.
- **Diagnostics (`#/staff/diagnostics`).** Backend release and environment, contract version, raw-GPS retention and its last cleanup, and per device: contact age (latest heartbeat or position receipt), software version and upload queue from its heartbeat, active run ID, most recent run, and the newest driver delay report on it (reason, minutes, driver, and when it was made and received) (§11). No positions, addresses or credentials.
- **Attendance history.** Pages through all retained trips in bounded groups of 10, newest server-created trips first; start times are separate bus capture facts. Filter by scheduled, running, finished or cancelled state; changing the filter starts at the newest matching page. Older/newer/newest controls preserve exact trip-detail links. A page count is not a total; empty, loading, failure and no-access answers never imply missing attendance. Expected counts come only from the captured roster; legacy membership remains unknown. Deploy `checkIns:tripPage` and its state index before the updated staff UI.
- **Audit (`#/staff/audit`).** History is paged, at most 25 records per page, newest server receipt first. Displayed times and date filters use UTC. Filter by exact record type/ID and inclusive UTC receipt dates; the bus capture date remains separately labelled. Newer/Older/Newest controls retain the applied filters. Page counts are returned rows, not totals. `#/staff/audit/<type>/<id>` opens a record scope; student, assignment and trip pages link to their own recorded actions. A student-record scope is not the history of every related assignment: each assignment has its own link. Audit rows also link to their own scope. The existing latest-N API remains for older clients. Deploy the new backend query and indexes before the updated staff UI.
- **Run attendance (`#/staff/attendance/<run>`).** Also lists the driver's delay and issue reports on that run, newest first, with the reason, minutes, driver, and when each was made on the bus and received (docs/08 §9.4). A report is a category the driver chose, not a staff-confirmed incident.
- **Service exceptions (`#/staff/calendar`).** No-service days and late starts (1 to 240 minutes), one entry per date, today and later only, for all routes. Staff configure the school IANA time zone before saving; each form shows the affected date/zone and a preview of the family wording. Older exceptions retain their recorded zones and require explicit removal before replacement in a new zone; past announcements stay unchanged. A new exception is refused if its actual service-day interval overlaps a retained exception that has not expired, including an adjacent date in another zone; resolve the older exception explicitly first. This list does not verify a recurring schedule. Family apps show the current-day notice on the trip screen (docs/08 §8 `serviceNotice`) when opened or refreshed, until that day ends. Saving does not queue a push notification; use the school's usual channel for proactive delivery.
- **Cancellation and replacement.** On an active run: cancel with a required reason, or cancel and record a planned replacement using a non-revoked bus with no active trip. A new original run clears the previous form, and a selected bus becoming unavailable blocks submission. The server checks availability again at the write. The replacement driver starts the same approved route normally; that start is linked to the cancelled run (`replacesRunId` / `replacedByRunId`). A cancelled run stops accepting positions, and the old bus's Pi ends it locally and shows the driver "Run cancelled by the school" ([04 §10](04_RASPBERRY_PI_SOFTWARE.md#10-trip-lifecycle)). Family apps show "Trip cancelled" for the rest of that service day, with fixed wording and never the staff reason; with a replacement selected, they say the school is arranging a replacement bus, and they track it once it starts (docs/08 §8 `endedRun`).
- **Maintenance windows.** Per device, at most 12 hours, no overlaps, not starting now on a bus that is running. The Pi update tool independently refuses to switch during an active run.
- **Also built:** staff enrollment, guardian links, invitations, students, attendance and audit pages (#39), and the family pages to join a route, link a student, check in and see request status (#42); the alerts inbox and arrival estimate (#45).
- **Not built:** organization scoping. V1 serves one organization by decision (`lib/staff.ts`), so staff see every run.

Every page shows a **Development** or **Staging** badge unless built with `VITE_ITSSB_ENVIRONMENT=production`; hovering it shows the release and commit ([release runbook](runbooks/release.md)).

Fictional screens for every state are under `?fixture=` in development only. `bun run screenshots` in `apps/web` captures them.

