# 05 — Driver touchscreen

**I.T.S.S.B. — Intelligence Transportation System for School Buses**

This document specifies the seven-inch driver's interface you will build. It is a product and implementation guide, not a claim that the software is installed. For the physical assembly and operating system, start with [hardware assembly](02_HARDWARE_ASSEMBLY.md) and [Pi setup](03_RASPBERRY_PI_SETUP.md). For the background processes, read [Pi software](04_RASPBERRY_PI_SOFTWARE.md).

## 1. What runs on the screen

Use a lightweight web interface served by the local device service at `http://127.0.0.1:8765`. Chromium opens that local address in kiosk mode. The app's HTML, CSS, JavaScript, icons, fonts, and essential layouts live on the Pi. Starting the driver's interface must not depend on downloading a remote website.

The target interface is **1280 × 720 landscape** after rotating the Touch Display 2. The manufacturer's native panel resolution is 720 × 1280; verify both display rotation and touch alignment on the actual unit. [Raspberry Pi display documentation](https://www.raspberrypi.com/documentation/accessories/touch-display-2.html).

The browser presents information and requests actions. The Python device service owns actual run state, authorizations, persistence, and synchronization. Closing or refreshing Chromium must not end the trip. The driver should not need a terminal during ordinary operation.

A suitable starting frontend has a page shell, reusable large buttons, a status bar, a map panel, a route/roster list, confirmation dialogs, and an API client. Use a framework only if it helps development; this display does not need a desktop-sized dashboard framework or a collection of heavy animation libraries.

## 2. The four main actions

Preserve the original dashboard actions exactly:

| Action | Meaning |
|---|---|
| **Show QR Code** | Choose route enrollment or current-trip check-in, with the purpose written clearly. |
| **Record Route** | Create a proposed path and ordered stops for review. |
| **Start Route** | Start an approved passenger-service run after preflight. |
| **Show Students** | Open the roster the current driver is authorized to use. |

The dashboard also shows the bus, selected route and direction, active run status, GPS status, last cloud contact, and pending changes. Keep these separate: a valid GPS fix does not imply internet access, and internet access does not imply a successful authorized backend connection.

The four actions may be unavailable in some states. For example, a driver cannot start a second run while one is active, show a valid trip challenge for a completed run, or open another driver's roster merely by changing a URL.

## 3. State and interaction rules

The operational run states are `scheduled`, `active`, `completed`, and `cancelled`. GPS quality, internet availability, driver authorization, and motion are independent attributes. An active run can simultaneously have a valid fix and no internet.

Use a driver-confirmed safely stopped state for complex actions. The **Parked** badge means that the driver has confirmed a safely stopped context and available motion information does not contradict it. It does not mean the device has read the transmission gear. GPS speed alone cannot prove parking; the purchased equipment has no gear or ignition interface.

During GPS loss, D13 keeps the motion lock and replaces the map with read-only recovery guidance: the locally active trip ID, configured bus label/transport-office channel, and the age/time of the last usable fix (or none since restart). Missing contact configuration is explicit. New positions require GPS recovery; queue counts describe saved work separately and never prove family receipt. Stale local-service responses cannot assert an active trip. Stop safely before contacting dispatch; there is no manual motion override.

During motion, show D13. Complex actions stay unavailable. When motion is unknown, do not silently unlock the roster or keyboard. An authorized recovery procedure can resolve the state while safely stopped. Avoid an easy permanent override that defeats the intended protection.

Route recording can continue automatically while driving. Adding a stop, editing a name, changing a note, or reporting an issue happens when safely stopped. The physical screen should be mounted for the approved operating procedure, with usability checked on the actual display.

## 4. Complete screen inventory

These 24 named screens match the visual atlas. Each screen also owns its loading, empty, permission, error, and confirmation variations.

| ID | Screen | Content, action, and result |
|---|---|---|
| D01 | Startup and self-check | Checks application, device pairing, receiver detection, valid fix, network, backend authorization, and local storage. Continue only into supported operation. |
| D02 | Device setup and network | Authorized Wi-Fi, display rotation, brightness, timezone, and other device settings. Protect passwords and restrict disruptive changes to maintenance. |
| D03 | Pair device with school | Shows a device enrollment code and pending/approved/expired state. Staff associate the device with the intended organization and bus. |
| D04 | Driver unlock | Shows the identified driver and masked PIN input, switch-driver action, and recovery instructions. Rate-limit failures. |
| D05 | Driver dashboard | Leads with the one task the driver's stage permits now: Set up shift (no driver shift on the bus) or Unlock driver; Start Route (prepare, then start); Continue recording; Resolve last-trip issue (the school refused the last trip's end); At this stop (parked during a trip); Shift ended · End trip. When no task is permitted, it says what is true instead of showing a disabled action. During a trip, the route, next stop and progress age come before Show QR Code, Show Students and End run. A locked trip whose shift ended says the office must act, never "unlock first". Beside it: bus, map, run status and independent health indicators. |
| D06 | Saved routes | Lists recordings retained on this bus, with direction, draft/review state and cache status. This is separate from the approved trip choices used when starting a run. |
| D07 | Record a new route | Names the draft, chooses direction, checks GPS/storage, and explains automatic sampling and stopped-only editing. |
| D08 | Recording a route | Shows elapsed recording, actual collected path, fix quality, marked stops, and stopped-state Mark Stop/Finish controls. |
| D09 | Add or edit a stop | Edits stop name, coordinate, order, and instructions; confirms destructive draft changes. |
| D10 | Review recorded route | Reviews ordered stops, geometry, gaps, and direction; saves the draft or submits it for review. Queued submission remains visibly pending. |
| D11 | Route awaiting approval | Shows the submitted version, review status, and requested changes. Approval does not rewrite an active run. |
| D12 | Start-trip preflight | Confirms driver, bus, approved route version, roster freshness, fix, storage, and cloud authorization before starting one run. |
| D13 | Driving view | Read-only: the trip's route, next stop and progress age beside the map. Normal GPS, internet and server health stay in the compact status bar; only a failure the driver must report (positions not saving, the school server refusing this bus) is promoted onto the screen, and GPS loss shows its recovery panel. No enabled complex controls. |
| D14 | Stopped at a bus stop | Shows the relevant stop, expected students, recorded check-ins, and limited authorized actions. Implemented: "Stopped near <stop>" when the device's own fresh fix is within 75 m of an approved stop of the run's route (stops come with the roster, docs/08 §9.2), otherwise "not near a stop" or "position unknown"; never an arrival, which only the server computes. Names only while unlocked and parked. Links to Show QR, Show Students and Report a delay. Opens after the driver confirms Parked during a run. |
| D15 | Route enrollment QR | Displays **Join this route**, route/direction, expiring invitation, and an accessible alternative code. No private roster appears behind it. |
| D16 | Trip check-in QR | Displays **Check in for this trip**, the active run, and a temporary challenge. Expired/unavailable states explain the fallback. |
| D17 | Student roster | Shows authorized names, assigned stops, seats where applicable, and record-based statuses. Supports stopped-state search/grouping. |
| D18 | Student detail and seat note | Edits permitted seat information and notes; includes **Remove from route**, confirmation, reason, and pending/accepted results. |
| D19 | Attendance correction | Identifies student and run, shows the exact record being corrected (status, source, time), collects a correction/reason, and preserves its audit history. If a newer record arrives while the form is open, Save is replaced by **Review the new record**; the typed reason is kept. |
| D20 | Report a delay or issue | Selects a predefined category (traffic, mechanical problem, weather, student incident, other) and an optional expected delay in minutes; there is no free-text explanation, so no student name can be typed into a notice families see. Previews the sentence families will read, saves it on the device, and shows "waiting to send" until the school server accepts it (docs/08 §9.4). Parked only. |
| D21 | GPS and device diagnostics | Shows receiver/fix age, cloud contact, queue depth, disk state, temperature, app version, and restricted maintenance controls. |
| D22 | Offline bus operation | Explains which records are saved locally, when the backend last heard from the bus, and what cannot currently be confirmed. |
| D23 | End-trip confirmation | Confirms the intended run, highlights unsynchronized/unresolved records, and saves completion once. |
| D24 | Trip summary | Shows start/end, stop progress, record counts, reported issues, and Completed locally versus Synced. A run the school cancelled shows "Cancelled by the school" with the time, never "Completed" or "End synced". |
| D25 | Route preparation | Unlocked and parked before a trip: choose an approved route, read direction, assigned students, stops, seats and operational notes; refresh its age-labelled roster or open its separate enrollment code. Search by name or seat, or filter by assigned stop and operational notes. Two rows per page keep matches reachable without scrolling. Details reveal full labels and notes. No boarding or attendance action. |

## 5. First setup and a normal shift

During initial setup, staff pair the device, associate it with a bus, and authorize drivers. In the first prototype, an authorized administrator provisions the credential through the documented root-owned configuration file; systemd passes it to the service. D03 shows pairing status and the designed enrollment interaction, but automatic installation of a new credential requires a later narrowly scoped provisioning mechanism. Do not give the browser or general application unrestricted sudo to implement pairing. Pairing credentials are not the same as route invitations. The driver unlocks their own approved session and selects an available route.

The first version starts a new run online. This lets the backend verify the assignment and issue the canonical `runId`. A future offline-start feature needs a separately designed, expiring authorization; a cached route by itself does not authorize a new run. Continuing an already authorized run offline is part of V1.

Before starting, D12 offers **Prepare route** when the local service supports it. D25 reads the selected authorized route's direction, stop assignments and seating notes without starting a trip. It shows roster age, labels an offline copy as saved, and removes expired or refused data. Enrollment is separate from boarding: before a trip only **Route enrollment code** is offered. During a trip, Show QR can also issue that trip's check-in challenge. The preflight snapshot itself does not report roster availability, so D12 retains **Not checked before start** and unknown availability, never a green check merely because preparation was opened. Starting uses a stable `requestId` for that logical action. A double tap or timeout retry returns the same run instead of creating a duplicate. The service also reconciles an unanswered saved start in the background, including after shift expiry and restart, using the original command bytes. This does not unlock an expired PIN or create a replacement command. An unknown answer keeps replacement setup blocked; a definitive refusal clears the saved-start guard, while an accepted active trip must still be finished or cancelled explicitly before replacement.

After an accepted start, the current backend includes the run roster in the same response. The Pi saves both atomically and opens Show Students, explicitly saying whether the roster was saved. Immediate loss of internet still leaves the saved roster reachable after restart. Older backend responses without a prepared roster remain supported and show a warning. Preparation does not replace shift authorization. On Driver unlock, **Set up shift** opens D26: choose and confirm a PIN, save the pairing request and give its code to staff. Staff approve the expected bus, named driver, routes and expiry. The bus shows saved, awaiting approval, downloaded, installed, expired, revoked and connection/clock-check states without claiming installation early. Installed shifts expose their original expiry, aged server check and every authorized route through paging. Daily renewal, relief/reassignment and forgotten-PIN recovery use a new request before the trip, without file editing or a service restart. Finish/cancel an existing trip explicitly first. New shifts require internet; an installed offline shift retains only its original bounded lifetime. Once local expiry is observed by shift sync or an ordinary dashboard, session, PIN or protected-action request, it is saved before that request returns and remains terminal across clock changes and restarts; a new staff-approved request is required. PIN verification and queued draft writes recheck authority after their wait. Explicit Lock only removes the page session and stays immediate even when another request is waiting for SQLite. Legacy files never become fallback authority after managed setup.

Once active, all recording continues automatically. At each stop the driver can use D14 if safely stopped. Ending on D23 records the intended run's completion and produces D24.

When the school supplies an accepted trip name, the screen keeps the same approved route, direction, bus label, service date and school start time on Home, the stopped view, check-in QR, delay reports, trip closeout, the ended summary and GPS recovery. The service date is labeled separately from the start. If the start falls on a different school-local day, its date is shown too. The name survives a Pi restart without needing map data or internet, unless the school has refused that driver's grant. An older start with no saved name says it is unavailable. Device diagnostics holds the opaque support IDs. GPS recovery shows the active ID as read-only support text. The name does not confirm that the bus is moving, has reached a stop, or has synced its records.

Shift time is visible before and during the trip. D12 shows when the unlocked driver's shift ends and how long is left; under an hour it warns that the trip may outlast the shift and suggests renewing with the office while parked. It never blocks a start. During the trip, a notice appears in the last 30 minutes, on Home and as read-only text in the driving view (D13). If the shift ends while the trip is active, Home offers **Shift ended · End trip**: D04 explains that only this trip can still be ended, with the shift PIN, while stopped. Nothing else unlocks, and the school accepts that end only within its completion window (docs/08 §6). A withdrawn shift cannot do even this: the screen says the office must end the trip. The school answers first: the trip ends on the bus only once the school accepts the end, and until then it stays active and keeps reporting, so families never see a trip that stopped moving on its own. The end leaves the bus only while it is parked with a fresh fix, checked right before it is sent; nothing sends it on its own. D04 shows what the school answered for this trip from the device's polled state, not from one reply: saved but not sent yet, no answer yet (stop safely and try again; the same end is sent again), a refusal and what to do, or, once the trip ended, a receipt read from that trip's own summary. A timeout on this screen gives way as soon as the device reports the school's answer, or reports that the end was not sent because the bus moved or its fix went stale ("Not sent: … stop safely and end again"); a refusal before sending never reads as sent or as a school answer. If the office withdraws the shift after an end was sent without an answer, D04 offers only **Send saved end**: the same saved end, with the shift PIN, so a trip the school already ended can finish on the bus; nothing new is sent and nothing unlocks. It never claims a confirmation it has not received. Switching drivers or buses during a run requires an explicit authorized reassignment, not a local identity edit.

## 6. Recording routes properly

A recording consists of real observations plus explicitly marked stop candidates. Save each accepted point with its actual capture time. If GPS becomes unavailable, mark a quality gap. The review may draw a visually distinct connector between known points, but it must not describe that connector as measured travel.

Route lines are drawn as straight segments between recorded points and are never snapped to roads, so the line is only where the bus actually drove. The recorder therefore saves a point at least every 25 m of travel and whenever the heading changes by more than about 20°, keeping the last fix before a turn as the corner. It saves nothing while stopped. A draft holds at most 2,000 points (`MAX_ROUTE_PATH_POINTS`). Past that, only straight runs are thinned (Douglas-Peucker, a few metres' tolerance, no segment over 90 m); corners and the edges of GPS gaps are never removed.

Stops have stable identifiers and an ordered position within a route version. Give each a useful public label and restricted staff instructions only where needed. A route that passes a stop twice must retain direction/order context so the first nearby pass does not falsely serve it.

Finishing a recording creates a draft. Review its direction, endpoint, stop sequence, missing sections, and accidental detours. Submission and approval are separate events. A locally saved draft can survive loss of internet; **Submitted** means the server accepted the submission. Students continue using their existing approved assignments until an authorized version becomes effective.

On the Pi, how submission works today (docs/08 §7.1):
- **D10, Submit for review.** Needs an unlocked driver with an operating grant, the bus parked, a finished recording and at least one stop. The draft is saved on the device first and reads **Waiting to send … Not submitted yet** (with the number of tries) until the school server accepts it.
- **Refused.** A refusal shows the reason and offers **Submit again**.
- **Frozen after Submit.** Once Submit is pressed the stops can't be changed. The original remains immutable. After staff rejection, **Create revision** copies its measured path and stops into an unsubmitted, editable successor. Stop names and order can be corrected there; **Original review** retains access to the rejected record and its complete school-feedback panel. Feedback is not parsed into an inferred stop or coordinate. Positions and invalid path segments require **Record new path**, with real GPS capture. Each successor gets its own submission command and review; approval never implies it has been assigned to this driver/device. **Start trip** lists actual assigned choices.
- **D11, review status.** Shows **Awaiting approval**, **Approved**, or **Rejected** with staff's reason. Each comes with when the device last read it from the server, re-read about every 30 s while the screen is open and on **Check again**.
- **Route library (D06).** Each draft shows the same state in one line.

Do not use a generic fastest road route as a silent replacement for the recorded school route. Approved transportation routes can contain deliberate sequences that ordinary navigation would avoid.

## 7. Student information and attendance wording

The roster is scoped to the driver's authorized route/run. It should not download every student in the organization. Use name, approved school identifier where necessary, assigned stop, and permitted seat/operational details. Home addresses normally do not belong in the operating roster when stop assignment is sufficient.

Roster polling keeps the same first visible student when changes occur earlier in the list. The pager shows the visible row range and total. A pressed attendance control must keep its student and action identity across updates; if that student or action disappears, the press cancels without recording another child. Touch-generated clicks must match the original pressed control. A run, driver-session or device-service restart invalidates held student controls. Paging keeps every authorized row reachable without scrolling.

From D14, **Show students** opens the assigned current stop when the device has identified one; **All students** removes that stop filter. Otherwise the roster opens at all students. **Find / filter** offers parked-only name search, assigned-stop selection, **Needs record** and **Needs attention** (pending, rejected and removed rows). Rows stay in stop order, with the stop repeated on each row so a page beginning halfway through a group stays clear. Filter changes reset paging; polling preserves its existing student anchor. The summary counts attendance records, never people physically onboard. **Record boarding** is a driver report; **Student checked in** identifies a student-origin record. Full source, record/receipt times and local change history stay in Details. No phone is needed for a driver record.

For twenty seconds after a driver's tap, once that exact record is accepted, **Undo tap** opens an explicit confirmation of the opposite attendance status. Confirming adds a correction with a reason and retains the original. It does not erase the record or infer whether a student boarded. Pending and rejected records cannot be undone as accepted attendance. A changed or removed record disables this shortcut; the server also checks the optional exact-current-record guard when the correction syncs. If a local acknowledgement is lost, **Retry same correction** retains the original request and target even after the shortcut expires. General corrections remain in Details afterward. The full correction form pins the record the driver reviewed when it opened and sends it as the exact-current-record guard; a newer staff, scan or device record is never corrected unseen. Once sent, its status, reason and target are frozen until the device answers, and **Retry same correction** resends that identical command. The frozen command stays with its student and driver: opening another student, locking and unlocking as the same driver, or a parked, lock or session refusal (which the device gives before it looks at the request) keeps it; another driver never sees it. While one correction for a student waits to sync, the device refuses a different one for that student (`CORRECTION_PENDING`).

Distinguish **Expected**, **Check-in recorded**, and a separately defined staff-recorded status. A count of 22 check-ins is not an occupancy-sensor reading. A seat assignment is not evidence that someone is sitting there. Ending the digital run is not confirmation that every student exited.

For a note edit, display the current value and save the change with its author and time. Reject unauthorized changes on the local service and backend. If two authorized devices modify the same record, use the documented version/conflict rule rather than silently discarding one edit.

For removal, show the student, route, and exact effect before confirmation. Collect a reason, preserve history, and submit the scoped assignment change. While offline, show **Removal pending sync**. The local view may reflect the pending change, but the cloud can still permit access until it receives and accepts the request. See [enrollment and attendance](09_ENROLLMENT_QR_AND_ATTENDANCE.md).

## 8. Local frontend implementation

These are proposed source responsibilities to build, not files already installed:

| Suggested module | Responsibility |
|---|---|
| App shell and router | Select D01–D24 based on authoritative state and permitted navigation. |
| Device-state store | Holds the latest local service snapshot and update age. |
| Local API client | Reads status and sends authenticated commands with stable request IDs. |
| Status components | Represent receiver, fix, network, cloud, storage, and pending-record state. |
| Route/stop components | Render simplified geometry and ordered stops without repeatedly loading full history. |
| QR component | Renders the server-authorized invitation or challenge and remaining validity. |
| Roster components | Display only authorized fields and show pending changes. |
| Confirmation/feedback components | Distinguish local save, pending upload, server acceptance, and rejection. |

The local API is `127.0.0.1:8765`; its proposed endpoints are documented with the [device implementation](04_RASPBERRY_PI_SOFTWARE.md) and [contracts](08_DATA_CONTRACTS_AND_API.md). Keep browser assets and API under the same origin. Bind the server to loopback, validate origin/host, protect state-changing requests from cross-site request forgery, and enforce driver permissions in the service. A hidden button is not access control.

Subscribe to compact local state updates through the transport chosen in the implementation, or poll a compact status endpoint initially. Do not have browser JavaScript read the serial port or SQLite file. A refresh should request a fresh snapshot, discover the active run, and resume the correct view.

## 9. Layout, map availability, and touch behavior

Use the established navy, blue, teal, amber, and off-white palette. Give primary controls generous targets, approximately 80 pixels high as an initial design choice, then test on the real seven-inch panel. Use text with icons, sufficient contrast, large labels, and visible focus. Avoid hover-only behavior.

Keep the moving view short. A large next-stop label matters more than an intricate chart. Do not place a scrollable roster behind a translucent QR code; switch to a dedicated QR page so private content is not visible.

The local route line and stop coordinates can render without online map tiles. Night mode darkens the street tiles while keeping the route, stops, GPS age and provider attribution legible. If some street tiles fail, label the street layer incomplete. If none are available after a failure, label it unavailable and name the route or GPS overlays that remain visible. Do not claim offline map support unless the provider permits caching and the chosen tile data is actually stored. Maps and QR patterns in the visual atlas are illustrative, not credentials or production mapping assets.

Stopped text editors use a native editable field with an application keyboard: upper/lowercase letters, numbers and punctuation, accented letters, cursor movement and deletion at the selection. The remaining-length count follows the field's existing limit. Clearing more than a seat-length draft requires a second confirmation; typing, changing keyboard mode or moving the cursor cancels that confirmation. Physical and alternative text input remain available, including composition across status polls. Attendance corrections offer common reasons and an editable Other reason. Long draft previews can shorten visually; the editable field retains the complete text.

Test that the editor does not cover Save/Cancel at 1280×720, retains text and selection across polling and save failures, and disappears when motion or locking ends the stopped workflow. Do not rely on a hardware keyboard in ordinary bus operation.

## 10. Errors and recovery

A failed command must preserve understandable state. If the service times out after a save, ask for the same command result using its original `requestId`; do not manufacture a new action every retry. **Saved on this device**, **Awaiting confirmation**, **Accepted by server**, **Refused**, and **Unknown** are different outcomes. The location queue covers all trips on this bus, not student changes, reports, drafts or trip status. Zero waiting locations does not prove acceptance; refused locations remain an issue. D23 asks for the active trip's persisted position, student-change and report outcomes. Missing counts stay unknown. Review delivery separates accepted, waiting and refused locations for this trip from the bus-wide queue. D24 uses the ended trip's own totals; omitted acceptance or refusal counts remain unknown. Unknown storage never confirms saving or readiness. An active route recording blocks Start until it is finished. Bus identity, service date and direction are not supplied by the preflight snapshot; the screen must not invent them.

If Chromium crashes, restart the browser and fetch authoritative state. If the device service restarts, recover its durable run and queue before displaying success. If storage cannot accept another event, show a blocking or degraded state according to the documented policy; a green **Recording** badge would be misleading. Built: a failing save shows "Not saving" and blocks starting a run; low space or a long queue adds a **Recording** chip to the status bar ("Space low", "Queue long", or "Saving less" with the numbers), as in [04 §8](04_RASPBERRY_PI_SOFTWARE.md#8-database-durability-and-bounded-storage).

When staff cancel the bus's run, or send a replacement bus, the Pi ends it locally as cancelled ([04 §10](04_RASPBERRY_PI_SOFTWARE.md#10-trip-lifecycle)). The dashboard then shows "Run cancelled by the school at HH:MM. This bus stopped recording it." until another run starts, locked or not, and the status bar no longer says the run is active. This is the recovery when the driver cannot end the run (for example, GPS lost so the bus can't be confirmed parked).

A queued issue report is not an emergency call, and cloud acceptance is not confirmation that a dispatcher read it. Use the school's existing urgent communication procedure when needed; the interface should accurately describe only the communication it performed.

## 11. Acceptance checklist

- Every D01–D24 view can be shown with fictional fixtures.
- The dashboard preserves the four original actions.
- Display rotation and touch coordinates agree.
- Moving/unknown-motion states do not expose complex editing.
- A browser reload preserves the underlying active run.
- New V1 runs cannot start from an unauthorized offline cache.
- Expired QR content is visibly unusable and cannot be accepted server-side.
- A student scan and staff correction have distinct provenance.
- Double taps do not duplicate starts, check-ins, removals, or endings.
- A failed upload leaves a visible pending state.
- Local and cloud statuses recover independently.
- No secret, private address, or route-wide roster appears on public QR screens.
- Long names, large text, sunlight, glare, and imperfect touch are checked on the actual panel.

Continue with [iOS implementation](06_IOS_SWIFT_APP.md), [QR workflows](09_ENROLLMENT_QR_AND_ATTENDANCE.md), and [integration tests](13_TESTING_AND_ACCEPTANCE.md).

## Sources and status

- Raspberry Pi, Touch Display 2 hardware/resolution/rotation: https://www.raspberrypi.com/documentation/accessories/touch-display-2.html
- OWASP, cross-site request forgery prevention: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html

Screen organization, module names, action rules, and operating procedures are proposed I.T.S.S.B. engineering choices. The source links establish platform behavior; they do not implement these application rules automatically.

### Saved route library

D06 lists the complete on-bus library with two rows per page and an explicit filtered total. Previous/Next fetch bounded pages; status checks refresh the selected page instead of replacing it with the legacy latest-20 response. A labelled filter picker separates All saved, Needs attention (refused uploads, rejected reviews, or unknown server records), Draft, Waiting (pending upload or staff review, labelled separately on each row), Approved, Not approved and Archived. An active recording keeps a Continue recording action. Read failures offer Retry without claiming the library is empty. Home, Saved routes, Report delay and Device keep their navigation bar on destination roots; editing and confirmation steps keep their Back action.

Archive is an explicit, reversible device-only preference for finished drafts with no unresolved submission. Archived originals are retained indefinitely on this bus, including measured path/stops and exact saved submission commands; there is no automatic deletion or cloud withdrawal. Unresolved work returns to the active library even if its original was archived. Restore returns a recording to All saved. Both actions require an unlocked driver and a confirmed safe stop, rechecked under the SQLite write lock.
