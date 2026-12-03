# 09 — Enrollment, QR codes, student management, and attendance

**I.T.S.S.B. — Intelligence Transportation System for School Buses**

This document defines the shared workflows used by the Pi, iOS app, backend, and school staff. These are proposed application rules to implement. The exact wire names and result envelopes belong to [data contracts](08_DATA_CONTRACTS_AND_API.md); client screens are listed in [driver touchscreen](05_DRIVER_TOUCHSCREEN.md) and [iOS app](06_IOS_SWIFT_APP.md).

## 1. Four relationships that must stay separate

An authenticated account establishes who signed in. A student route assignment establishes which transportation service that student may use. A guardian relationship establishes whose information an adult may view. A check-in records a particular event or claim during a run.

One record must not automatically imply the others. A verified email does not approve a stop. A scanned route invitation does not approve a guardian relationship. A guardian looking at a student's bus cannot remotely certify the student's boarding.

The school's adopted approval procedure determines how identity and transportation eligibility are verified. The software should record the decision and enforce it consistently instead of quietly treating a matching name as sufficient proof.

## 2. The two QR purposes

| Property | Route enrollment invitation | Trip check-in challenge |
|---|---|---|
| Driver screen | D15 — Route enrollment QR. | D16 — Trip check-in QR. |
| iPhone flow | I05 → I06 → I07 or I08. | I17 → I18. |
| Purpose | Request an approved route/stop assignment. | Submit a check-in claim for an active run. |
| Scope | Organization, route, direction, eligibility policy. | One active `runId`, challenge validity, eligible students. |
| Identity | Signed-in applicant, verified further by school policy. | Signed-in eligible student, derived from session. |
| Result | Pending request or permitted approval. | Accepted, already recorded, rejected, or locally uncertain/pending. |
| Sensitive contents | Opaque temporary reference only. | Opaque temporary challenge only. |
| Physical proof | Does not prove residency or school membership. | Does not independently prove physical boarding. |

The Pi should label these **Join this route** and **Check in for this trip**. A mode selector under **Show QR Code** is appropriate. Do not present one unlabeled generic code whose meaning changes without explanation.

Device pairing in D03 is a third, administrator-facing process. Its code is not a student enrollment invitation and must never grant family tracking access.

## 3. Invitation contents and validation

Use a scoped opaque token resolved by the backend. Keep raw addresses, student lists, notes, and permanent tracking credentials out of the QR payload. Store only what the service needs to validate the invitation: purpose, scope, issue/expiry time, issuer, revocation state, and policy parameters. A hash of a sufficiently random secret token is a reasonable storage design; the implementation should use appropriate cryptographic randomness rather than predictable route-number codes.

A conceptual link might use `https://example.invalid/join?token=example-token`. The `.invalid` domain and token are documentation placeholders, not an operating service. Production requires your actual controlled domain and routing configuration.

The client performs basic parsing: allowed HTTPS host/path, bounded length, supported purpose, and expected encoding. The backend then verifies authenticity/reference, expiration, revocation, intended scope, and caller eligibility. The client never grants access just because a QR decoded successfully.

Native Join and Link offer purpose-labelled invitation scanning and typed/pasted code entry. Scanning only fills a draft: Join still requires Check code and route review; Link still requires the guardian's name and an explicit submission. A mismatched link purpose, unknown host or malformed payload leaves the previous code unchanged. Camera denial, missing hardware and capture failure retain manual entry; leaving the screen or locking an unanswered command cancels camera entry. Bare codes carry no visible purpose, so the server remains authoritative. A scanned invitation never records attendance.

The iOS build's `ITSSB_INVITATION_LINK_HOSTS` contains exact controlled HTTPS hosts, comma-separated, without schemes or paths. The documentation host remains available for fictional fixtures. An empty configuration supports bare school codes; it does not trust arbitrary websites. This setting validates scanned links and links opened by the app. Native website handoff also needs the signed app and website association.

If the system supports Universal Links, configure the corresponding website/app association. Incoming link parameters still require validation. Apple's guidance specifically warns against allowing incoming links to perform sensitive actions without appropriate handling. [Universal Links](https://developer.apple.com/documentation/xcode/supporting-universal-links-in-your-app).

Avoid logging the full token in analytics, request logs, or screenshots. When a token expires, show an understandable rescan/code-entry action. An expired invitation must not become a permanent fallback link merely because the bus loses internet.

## 4. Student enrollment from start to finish

### Step 1 — Sign in

The applicant completes the configured account verification flow. On native iOS, sign in first, then open Join a route or Link a student and scan or enter the school code. On an associated website, an external route or guardian link opens a native review. If sign-in is needed, the invitation stays in memory until the user signs in during that launch. Choosing Use invitation fills the existing draft and leaves the send action to the applicant. An unanswered request retains its original code and details. Signing out drops the pending link. On an unassociated website, use the existing web journey or enter the code in the app. School website links use the web entry flow, which retains the intended invitation through sign-in. Typed school codes remain the complete native fallback. Every submission revalidates the invitation on the server because it may have expired during sign-in or review. A code problem (invalid, expired, wrong kind, already used, unavailable) names the next step for that kind of code: a new guardian code from the school, a current route code from the school or driver, or the current code on the bus screen (or the driver recording the student). It never suggests another kind of code, and "unavailable" states no cause. If checking a code or loading a check-in trip fails, the screen offers Retry with the entered code kept; retrying a read never resends a request.

Before collecting the child profile, choose **I'm a student joining my route** or **I'm a parent or guardian requesting my child's enrollment**. Guardians who already have a school-issued child code use **Connect to your child** instead. A guardian uses their own sign-in and gives their own name separately. These choices express requested relationships; only school approval grants access. Show available signed-in account context, with explicit unknown/verification wording when claims are unavailable.

### Step 2 — Review the intended service

Show the route label, morning/afternoon context, school, and a limited explanation of what access is being requested. Do not show the current bus location, route roster, or another family's private data before approval.

### Step 3 — Enter private details

Collect the requested student name and address. Explain the purpose: identifying the appropriate transportation assignment and eligible pickup/drop-off options. Validate required fields without echoing private details into public URLs or diagnostics.

Allow corrections. A failed network submission should preserve the user's draft for the current session rather than forcing repeated typing, but persistent storage of sensitive drafts requires the agreed protection/expiry policy. Keep unnecessary copies out of generic caches.

### Step 4 — Suggest eligible stops

Geocoding produces a candidate address location. The route system then considers approved stops, direction, eligibility, and practical pedestrian access. Straight-line proximity alone is not a suitable final rule: barriers, road crossings, route direction, and school policy can change the appropriate stop.

Show only eligible choices. If geocoding is ambiguous, allow correction or an authorized manual review path. If no permitted stop fits, submit a review request rather than silently creating an unapproved home stop. The backend independently validates the chosen `stopId`; a modified client must not select an arbitrary stop.

### Step 5 — Submit once

Submit through the proposed `enrollment:request` function with a stable `requestId`, invitation reference, private details, and chosen stop. Before sending, freeze that identity and the exact payload in session memory. Reuse both after a timeout, whether the first call reached the server or not. Lock the code and private-detail controls while sending or awaiting confirmation, explain why, and offer **Retry sending this request**. A double tap should not create several enrollment requests. Keep the pending command through ordinary in-app navigation; never persist the sensitive draft in generic storage. A definitive refusal permits corrections as a new command with a new identity; an accepted receipt ends the submission.

The server records the request and returns the applicable outcome. **Request sent** means the backend accepted the request. A local unsent form should say it is still waiting, not pretend that staff have it.

### Step 6 — Approve and activate

Staff verify the sign-in, child and requested relationship against school records before approval. A declared guardian request cannot be approved as a student's own account. Older requests without declared intent require an explicit verified relationship decision. Staff deliberately select an existing school child through indexed name search (never automatically match by name), or explicitly create a separate record. Each match shows the record's short reference, as the Students page does, marks a route the child has left as Removed, and says how many other matches look alike (the same sign-in, routes, stops and guardians); that is advice, never a block. A chosen record shows its full record ID, which no other record shares, with only its current routes and guardians counted. It stays current from live data by that ID: if its routes, guardians or sign-in change, the new details replace the old and the identity check must be ticked again. The identity check staff tick is described by that record, and the approval confirmation names it. Guardian approval creates or reapproves the guardian relationship and leaves the child's personal account separate. A student may claim an existing no-account school record after verification, preserving its assignments, guardians and history. Conflicting existing student sign-ins are refused. If the sign-in already owns a child record, staff must explicitly select that record; choosing a separate record is refused rather than silently reusing the child. Existing same-version assignments retain their stop; changing that stop uses a separate reviewed assignment workflow. Until approved, the user remains in I07 without live tracking access.

The assignment records route, direction, stop, effective dates, and status. The active run uses a frozen route version. A future assignment change does not retroactively alter earlier trip history. Once approved and effective, the app refreshes access and opens the appropriate authorized route.

## 5. Guardian linking

A guardian starts from the dashboard's **Link a student** flow. Use a school-approved invitation or verification process. Do not expose a searchable list of students or accept a known name/student identifier as sufficient proof of a relationship.

The relationship has its own status and audit history. Pending linking shows a limited result. Approval allows the specific student's authorized transportation data. Revocation stops future protected reads and future alert delivery for that relationship.

Staff review guardian links to the same identity standard as route enrollment. The request keeps the signed-in account's verified claims (sign-in name and verified email, or explicit "unavailable") beside the typed guardian name, which stays a claim. Staff check the sign-in, the child's school record and the relationship against school records and confirm that check before approving; the server refuses an approval without it, and refuses any request without a recorded verified email (older requests included): staff reject those with a reason and issue a new guardian code. Approval links the requesting sign-in, never whoever matches the typed name, and the confirmation names that account.

Staff and drivers can use their existing sign-in for a guardian link. A different active staff member makes the decision. Approval leaves the employee's work access as it was, and deactivating staff access leaves independently approved guardian links in place. In the web app, active staff use **Family trips** for their family workspace.

Guardian-link submissions use the same immutable retry rule as enrollment: capture the request identity, code and guardian name before sending, lock edits until an uncertain result is reconciled, and retry that exact command.

A guardian with multiple students can switch contexts, but each query rechecks the selected relationship. The backend should not return every child's information and depend on a client filter. When a relationship changes, the app cancels obsolete subscriptions and clears known restricted state. Offline caches remain subject to limited lifetime because they cannot detect new remote changes immediately.

## 6. Trip check-in at the bus

The driver opens D16 while safely stopped during an authorized active run. The device requests or displays an authorized temporary challenge with `expiresAtMs`. It visibly refreshes according to the configured policy, and becomes unusable when expired or when the run ends.

The same displayed challenge must support several legitimate students. Do not consume it globally after the first scan. The backend deduplicates each student's record for the run and applicable boarding phase.

The phone flow is:

1. Open I17 from the eligible active trip.
2. Request camera access if needed. Keep Cancel and Enter code available in the scanner; explain setup or interruption failures and fall back to manual entry or the driver.
3. Read and parse one expected challenge.
4. Stop capture before delivering one code, fence late permission/capture callbacks after dismissal, and debounce repeated frames while submitting.
5. Call the proposed `checkIns:record` with a stable `requestId`, `runId`, and challenge token.
6. Show I18 only after interpreting the actual result.

The server derives student identity from the authenticated session. It validates the approved assignment, run state, challenge purpose, expiration/revocation, and duplicate record. It must not accept a submitted `studentId` as permission to check someone else in.

An accepted result creates a check-in with provenance. An already-recorded result refers to the existing logical record. A rejected request explains a safe recovery action, such as scanning the current trip code. A timeout after submission leaves the outcome uncertain until the same request is reconciled; it does not justify an automatic second check-in.

### Expected riders and historical attendance

On the first accepted online start, the backend copies the route version's
currently approved assignments into a private, immutable run roster, in the
same transaction as the run. The boundary is server acceptance, not a
backdated device capture time. It saves assignment and student references,
student display name, stop label, seat label and driver note as they were
then. Even an empty roster has an explicit capture time. An exact start retry
returns the original receipt without taking another snapshot.

Staff attendance uses those saved riders and labels, including riders with
no record. Revoking an assignment or approving a later enrollment does not
change them or the expected count, during or after the run. Live assignment
authorization remains separate: historical membership never restores tracking
or recording access after revocation. For an active trip, a staff attendance
row targets the currently approved assignment for the same student and route
version when one exists, including a replacement approval after removal. Its
saved labels and expected membership stay unchanged. Without current approval,
recording remains refused; the mutation rechecks it even after the query. A
completed trip retains the saved assignment reference. The driver's operational
roster still uses current approved assignments and current seat notes.

An authorized attendance event for a student outside the saved roster remains
visible with its source and time; it does not add an expected rider. Its
student/stop/note labels are current fallback labels, not a historical
membership claim. Explicit manifest adjustments are not implemented; assignment
removals retain their separate audit events. Corrections change the current
attendance record and its recorded total, never the expected roster. A null
record means **no record**, not absence or physical presence. Counts of
`boarded` records include student claims and adult entries; they are not
occupancy or verified boarding totals. `recordedByName` identifies the author,
while a driver entry retains its device reference internally.

**Legacy runs:** a run without a saved roster has unknown historical
membership. The backend does not backfill it from today's assignments,
approval timestamps or check-ins. Both staff queries remain `ready`:
`runAttendance` returns only students with recorded events, including their
current record, full correction history and run history. Event labels use
current fallback labels, not a claim of historical membership. Legacy trips
with no events return no student rows, which means no records, not no riders.

Both responses add optional `expectedRosterAvailable`: `true` only for a
captured roster, `false` for legacy membership. Older servers omit it, which
clients must also treat as unknown. `recentRuns.assignedCount` stays a required
number for compatibility; when availability is `false`, its value is `0` as a
placeholder and **does not mean zero expected riders**. A missing marker also
makes any numeric denominator untrustworthy. `boardedCount` still counts
actual current attendance records, with corrections applied. Staff web shows
the recorded count with “expected count unavailable”, preserves each trip's
link, and hides all unknown denominators. On a legacy or older-server detail
response it shows only rows with recorded events and labels the expected
roster unavailable. New captured trips keep their known counts even when
listed beside legacy trips. No migration or production backfill is provided.

## 7. What a check-in proves

A scan proves that an authenticated account submitted a valid challenge under the implemented rules. A screenshot can still be shared while valid. GPS near the stop, phone location, or a short token lifetime do not independently establish that a particular child boarded the bus.

Use explicit source labels such as **student QR claim**, **staff recorded**, and **staff correction** in the data model and audit view. The precise stored enum names are an implementation detail to keep consistent with the contract. Public-facing wording should avoid implying more certainty than the record supports.

The system has no purchased door, seat, or passenger-count sensor. A roster count, assigned seat, bus-stop arrival, and trip completion are different facts. If the school requires staff verification, model that as its own recorded step instead of renaming a student scan “verified boarding.”

## 8. No-phone and offline workflows

Students without phones remain supported. An authorized driver/staff member can record the applicable attendance action while safely stopped, using the intended student and run. That action records who performed it and when.

V1 supports continued operation of an already authorized active run during a bus-network outage. Staff-recorded actions can be saved locally and queued, with **Pending sync** clearly visible. The backend rechecks applicable authority when reconciling them; it does not accept any historical claim merely because it came from a device queue.

An iPhone that cannot reach the backend cannot truthfully display an accepted check-in. The simplest first version asks the student to use staff assistance rather than building a separate offline phone challenge-verification system. If a request was already sent when the response was lost, reconcile it using the same request identity when connectivity returns.

If the Pi is offline, only an unexpired, appropriately authorized cached challenge can be displayed under an explicitly implemented policy. Do not mint unlimited new cloud-authorized challenges locally. The conservative fallback is staff-recorded attendance, with clear synchronization state.

## 9. Corrections, seat notes, and removal

D17 and D18 preserve the requested student-management features. The authorized driver can review relevant students, assign or update permitted seat information, and record appropriate operational notes. Keep notes scoped to their route/student context and visible only to the authorized staff or expressly permitted family fields.

A correction identifies the exact current record, intended student/run, new status, required reason, author, and event time. Preserve the original row and its source, author and timestamps. Office corrections use server-assigned event time. Office staff can append corrections only while a trip is active and the student has current approval on the same route; captured roster membership alone is not authority. Reapproval can provide a new assignment ID without changing the run snapshot. Two office commands against the same target cannot both append: the later one is refused and must be reviewed against the latest record. An exact lost-response retry reconciles its original receipt without another event, including after trip end; it does not authorize a new post-run correction. The office form previews the family-facing status before confirmation, retains reasons after refusal, and locks uncertain commands for exact retry. History remains reachable beside every recorded status. See docs/08 §9 for command identity and compatibility.

**Remove from route** revokes one assignment through the proposed `routes:removeAssignment` operation. Before confirming, show the affected student, route/direction, and effect. Require a reason and verify current driver or administrator authorization. The action does not delete the student's global account, unrelated assignments, guardian relationships, or historical attendance.

An offline removal may hide the student locally and queue a request, but it remains **Removal pending sync**. It does not instantly revoke cloud tracking. If authorization changed during the outage, the server may reject or route the request for review. The Pi must show that result rather than continuing to claim success.

## 10. Audit and practical acceptance cases

The audit record should support answering who requested or changed what, under which route/run, at what capture and receipt times, and with what result. Use the canonical `*AtMs` timestamps and preserve source references. Do not put raw QR secrets or unrestricted private address data in broadly accessible audit streams.

Before pilot use, demonstrate these cases with fictional records:

| Case | Required result |
|---|---|
| Expired enrollment QR | Rejected; rescan/manual-entry recovery; no tracking access. |
| Enrollment QR used as check-in | Wrong purpose rejected. |
| Check-in QR used as enrollment | Wrong purpose rejected. |
| Address geocoding fails | Correction/manual review available; no fabricated approved stop. |
| Client changes chosen stop ID | Backend eligibility validation rejects it. |
| Guardian knows a student's name | No relationship/access is granted from the name alone. |
| Two students scan one valid run challenge | Both eligible students can record their own check-in. |
| One student scans repeatedly | One logical check-in; existing result returned. |
| Screenshot shared | System does not claim physical verification from the scan alone. |
| Phone loses response after acceptance | Retry with same request identity returns the existing result. |
| Student has no phone | Authorized staff workflow remains available. |
| Driver removes another route's student | Server rejects unauthorized scope. |
| Removal queued offline | Clearly pending until acceptance; history/account preserved. |
| Run ends while a challenge is visible | Backend rejects new invalid check-ins; display expires/updates. |

## Sources and related documents

- Apple, Universal Links and incoming-link validation: https://developer.apple.com/documentation/xcode/supporting-universal-links-in-your-app
- Convex, authenticated identity in functions: https://docs.convex.dev/auth/functions-auth
- Apple, QR/camera metadata output: https://developer.apple.com/documentation/avfoundation/avcapturemetadataoutput

The workflow, permission scope, invitation lifetime, review policy, and attendance semantics are I.T.S.S.B. design choices that require implementation. Continue with [backend](07_BACKEND_AND_DATABASE.md), [access control](11_SECURITY_PRIVACY_AND_ACCESS.md), and [acceptance tests](13_TESTING_AND_ACCEPTANCE.md).

## School-created records without student accounts

Staff can add a child from Students by entering their name and selecting an approved route, direction and stop. Saving creates the child record and assignment together, without a placeholder email, user or student login. Check the existing list before creating a child; matching names alone never merge identities. The same card can add another approved route/direction, and its guardian invitation action begins the existing separately approved linking flow. The school decides who receives that invitation; a name search is never a family credential.

After a lost response, the form retains the exact name, route version, stop and request identity and offers Retry same request. Staff section navigation preserves that command. A confirmed acceptance shows a receipt and the current student card; Start another request deliberately begins a new identity. A refusal retains the attempted details for review and requires starting a new request. A changed current route refuses the old attempt, preventing a background revision from silently selecting a different stop. Browser reload recovery is limited to checking existing school records before creating another child.

Children without accounts use the same authorized driver/office attendance fallback as other riders. Guardian approval grants guardian reads only and does not turn the parent's account into the student's own account. Existing trip roster snapshots and attendance provenance remain immutable. A later student account claim requires a separately verified school workflow and is not created by adding an assignment.
