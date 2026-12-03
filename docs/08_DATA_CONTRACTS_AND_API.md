# I.T.S.S.B. — Data contracts and API

**Intelligence Transportation System for School Buses**  
**Status:** Canonical proposed version 1 contract for the documentation pack. These endpoint and function names must be implemented; they are not supplied by installing Convex or FastAPI.

Read alongside [Pi software](04_RASPBERRY_PI_SOFTWARE.md), [Swift app](06_IOS_SWIFT_APP.md), and [Backend](07_BACKEND_AND_DATABASE.md).

## 1. Why this document exists

A data contract is the agreement between independently written programs. Python, TypeScript, and Swift must agree on names, units, null values, identity, error handling, and acknowledgment. A field called `time` with an unspecified unit is not a sufficient contract.

This document deliberately clarifies earlier conceptual examples: all machine timestamps here use UTC epoch milliseconds and an explicit `Ms` suffix. Do not send an ISO date string under a millisecond field name. Screen times are formatted from these values in the relevant service timezone.

## 2. Shared conventions

| Field/convention | Required meaning |
| --- | --- |
| `schemaVersion` | Numeric protocol version, initially `1`. |
| `runId` | Opaque server-issued run identifier; never a route label or date. |
| `routeVersionId`, `stopId`, `assignmentId` | Opaque server-issued record identifiers. |
| `eventId` | UUID created once for a local observation/action and persisted before sending. |
| `requestId` | UUID reused across retries of one logical command. |
| `bootId` | Fresh UUID for each collector/application start, including a service restart; this is a software boot identifier. |
| `sequence` | Nonnegative safe integer ordered within that boot. |
| `runSequence` | Nonnegative safe integer persisted across restarts for telemetry in one assigned run stream. |
| `capturedAtMs` | Device capture timestamp in UTC epoch milliseconds. |
| `receivedAtMs` | Backend receipt timestamp assigned by the server. |
| `generatedAtMs`, `expiresAtMs` | Generation and expiration times, same units. |
| `latitude`, `longitude` | Decimal degrees in valid geographic ranges. |
| `speedMps` | Meters per second, or `null` when unavailable. |
| `headingDegrees` | Direction of travel in degrees, or `null`; unreliable at low movement. |
| `horizontalAccuracyM` | A defensible reported horizontal uncertainty in meters, or `null`. HDOP is not this field. |
| `fixMode` | `2` or `3` for an accepted coordinate-bearing fix. No-fix state uses health reporting. |

JavaScript numerical fields use `number`. Validate finiteness, range, and safe-integer requirements explicitly. For example, NaN is not a location, a negative sequence is not valid, and an enormous future timestamp must not advance the live-state watermark.

Reset `sequence` only when a new `bootId` is created. Persist `runSequence` across both service and operating-system restarts. Do not combine an unchanged kernel boot identifier with a per-process counter that resets to zero.

The Swift Convex transport DTO uses the documented floating-number wrappers for JavaScript numbers, including counters and timestamps. It can then map into internal `Int`, `Date`, and domain types after validation. JavaScript `number` and `BigInt` are different wire representations; do not silently decode one as the other. See [Swift and Convex type conversion](https://docs.convex.dev/client/swift/data-types).

For the version 1 response objects shown here, transmit listed nullable fields explicitly as `null` when unavailable. Do not inconsistently omit them and assume every Swift property-wrapper decoder treats an absent key the same way. Test future optional-field additions against the selected SDK version.

These examples use fictional opaque IDs and coordinates. Strings such as `demo_run_001` illustrate meaning and are not real Convex IDs to paste into a live request.

## 3. Transport boundaries

There are three distinct interfaces:

| Interface | Caller and location |
| --- | --- |
| Local device API | Kiosk browser to `http://127.0.0.1:8765`; never a public fleet API. |
| Device cloud HTTP API | Pi to configured HTTPS device endpoint; authenticated device credential. |
| Human client functions | Swift/web to authenticated Convex functions; signed-in person identity. |

The device API's default Convex HTTP-action origin is a deployment `.convex.site` URL. The Swift client uses its configured Convex client deployment URL. Obtain both from the actual deployment configuration; do not derive one by blindly replacing substrings in another. [Convex HTTP actions](https://docs.convex.dev/functions/http-actions) documents the routing model.

For device requests use `Content-Type: application/json`, a protected authorization header, and bounded body sizes. Credentials, addresses, and full request bodies must not appear in routine access logs. TLS verification remains enabled.

Proposed initial bounds are at most 50 observations and 128 KiB per telemetry request. These are application design limits to measure and adjust, not quoted platform limits. A large backlog is drained through multiple requests.

## 4. Telemetry upload

**Proposed endpoint:** `POST /device/v1/telemetry`.

The body contains selected observations. Inspecting GPS approximately once per second does not require publishing every raw point. The default proposal selects one cloud observation approximately every five seconds during an active run; route recording may retain a separate, denser local path.

```json
{
  "schemaVersion": 1,
  "events": [
    {
      "eventId": "5fe2a60d-7c11-45b9-995d-f50192adea42",
      "bootId": "3cd44c56-c96b-4b83-a970-5414990bc25a",
      "sequence": 42,
      "runSequence": 918,
      "runId": "demo_run_001",
      "capturedAtMs": 1795609085000,
      "latitude": 34.1,
      "longitude": -83.98,
      "speedMps": 7.2,
      "headingDegrees": 95.0,
      "horizontalAccuracyM": null,
      "fixMode": 3
    }
  ]
}
```

Device identity comes from verified credentials. A `deviceId` supplied by the caller must never override that identity. Sequence ordering belongs to the authenticated device assignment; a replacement device requires an explicit stream handover.

### Per-event response

```json
{
  "schemaVersion": 1,
  "serverNowMs": 1795609085400,
  "results": [
    {
      "eventId": "5fe2a60d-7c11-45b9-995d-f50192adea42",
      "status": "accepted",
      "receivedAtMs": 1795609085400,
      "liveStateApplied": true
    }
  ]
}
```

Each submitted event receives one result, unless a transport failure leaves the outcome unknown. Allowed statuses are:

| Status | Device action |
| --- | --- |
| `accepted` | Mark this exact event acknowledged after a local transaction. |
| `duplicate` | Prior matching event exists; mark this exact event acknowledged. |
| `rejected` | Preserve it in a bounded rejected/dead-letter record with reason; stop automatic retries for that payload. |
| `retryable` | Keep it pending and retry with bounded backoff. |

Accepted historical data can have `liveStateApplied: false`. It is still stored; it simply did not replace the latest live observation. A duplicate returns the original receipt identity/time where available, not a newly fabricated observation.

For rejected/retryable results include a stable `code`, a safe user/support message, and optional `retryAfterMs`. Example codes include `INVALID_COORDINATES`, `CLOCK_OUT_OF_RANGE`, `RUN_NOT_AUTHORIZED`, `RUN_CANCELLED`, `EVENT_CONTENT_CONFLICT`, and `TEMPORARILY_UNAVAILABLE`.

`RUN_CANCELLED` is sent only for the device's own run after staff cancelled it or sent a replacement bus. It adds `runState: "cancelled"` and `cancelledAtMs` (epoch ms, or `null` if unknown), so the Pi ends the run locally ([04 §10](04_RASPBERRY_PI_SOFTWARE.md#10-trip-lifecycle)). Another device's cancelled run still answers `RUN_NOT_AUTHORIZED`. Fixture: `fixtures/telemetry.response.runCancelled.json`. An older Pi reads it as an ordinary rejection.

An HTTP `200` means the batch was processed; it does not mean every element was accepted. Missing result IDs remain pending. Acknowledging the newest event must not delete older unsent records. If a request times out after the server may have committed it, retry the same event IDs.

## 5. Request-level failures

```json
{
  "schemaVersion": 1,
  "error": {
    "code": "UNSUPPORTED_SCHEMA_VERSION",
    "message": "This device protocol version is not supported.",
    "retryable": false
  }
}
```

| HTTP status | Meaning and response |
| --- | --- |
| `400` | Malformed envelope or unsupported version; do not loop unchanged forever. |
| `401` | Missing/invalid credential; pause protected uploads and enter a provisioning/recovery state. |
| `403` | Valid identity without current permission; retain local records for authorized review. |
| `409` | Conflicting request identity, active-run conflict, or incompatible transition. |
| `413` | Body too large; split bounded batches, preserving event identities. |
| `429` | Rate limit; respect retry guidance and retain pending records. |
| `5xx` / network error | Outcome may be unknown; retry the same identities with backoff. |

Do not expose whether an unrelated school's student or run exists through detailed denial messages. An internal correlation ID can help authorized support without leaking the denied resource.

## 6. Start and end a trip

**Implemented endpoint:** `POST /device/v1/trip-events`.

A start request needs current network access in V1. The Pi persists `requestId` before sending and reuses it after a timeout. The operating grant is a server-issued proof of an authorized driver session; it is not a PIN sent as cloud authority.

```json
{
  "schemaVersion": 1,
  "requestId": "64869872-aaf9-4e4f-99df-621722bbac06",
  "type": "startRun",
  "driverOperatingGrant": "EXAMPLE_ONLY_NOT_A_REAL_GRANT",
  "routeVersionId": "demo_route_version_003",
  "serviceDate": "2026-11-25",
  "serviceTimezone": "America/New_York",
  "capturedAtMs": 1795608000000
}
```

The backend derives and validates the bus/driver context, verifies the service date, and returns the same accepted result on a legitimate retry:

```json
{
  "schemaVersion": 1,
  "requestId": "64869872-aaf9-4e4f-99df-621722bbac06",
  "status": "accepted",
  "runId": "demo_run_001",
  "state": "active",
  "startedAtMs": 1795608000200,
  "endedAtMs": null,
  "serverNowMs": 1795608000200
}
```

For a previously scheduled run, an authorized start can refer to that server-issued run instead of creating a second one. The server enforces the single active-run rule in either case.

An end request carries the existing `runId`, its own persistent `requestId`, `type: "endRun"`, `driverOperatingGrant`, `capturedAtMs`, and `lastRunSequence` (the highest `runSequence` recorded for the run, or `null` if none):

```json
{
  "schemaVersion": 1,
  "requestId": "9b1f3c2e-5d4a-4e6b-8c7d-0a1b2c3d4e5f",
  "type": "endRun",
  "driverOperatingGrant": "EXAMPLE_ONLY_NOT_A_REAL_GRANT_0000000",
  "runId": "demo_run_001",
  "capturedAtMs": 1795611600000,
  "lastRunSequence": 1640
}
```

An accepted end returns the same shape as a start, with `state: "completed"` and `endedAtMs` set. Both responses always carry `endedAtMs`, `null` while the run is active. A retry with the same `requestId` and content returns the stored result unchanged; the same `requestId` with different content is a conflict, never the earlier run. Idempotency is per authenticated device.

An accepted start may additionally include `preparedRoster`, the §9.2 run-roster response, captured in the same server transaction. The Pi validates its run and route, then saves the roster and accepted local run in one SQLite transaction. A storage failure leaves the original start command unresolved for an exact retry. This makes the roster available if connectivity disappears immediately after starting, even if the driver never opened Show Students. Older backends omit the optional field; the Pi then warns that the roster is not yet saved. A retry preserves the original receipt fields but includes a fresh `preparedRoster` only while that run is active and the grant is currently authorized; expired-grant or ended-run receipt recovery never discloses fresh student data. `preparedRoster` is an operational download, not an immutable receipt field or proof of attendance.

An accepted start may also include `tripIdentity`: `routeVersionId`, the approved version's `routeLabel`, `direction` (`to_school`, `from_school`, or `null`), the device's configured `busLabel` (`null` if unset), `serviceDate`, `serviceTimezone`, and the server's accepted `startedAtMs`. The school saves these display facts with the start, and the same authorized receipt replay keeps them unchanged. Only start receipts include them. They confer no access and contain no roster, location, ETA or stop details. The Pi verifies command/date/route binding and saves the facts with the local run. Legacy receipts may omit the object. Older clients ignore it.

Version 1 implementation rules:

- **Grant.** `driverOperatingGrant` is an opaque server-authorized secret (32 to 512 URL-safe characters) bound to one device, one driver account, a set of route versions, and an expiry. The server stores only its hash. Routine shifts use `POST /device/v1/driver-session` (§7): the bus saves a candidate secret, staff approve its hash for an expected bus and named driver, and the bus acknowledges download and durable installation. Legacy administrator-issued file grants remain compatible; the internal `driverGrants:issue` remains for the command line. An exact retry of an already accepted request, presenting the same grant, is honored after that grant expires; an exact retry of an accepted end is honored even after the grant is withdrawn, so a bus whose answer was lost learns the trip ended. Any new start needs a current grant, and a new end needs a current grant except under the narrow completion rule below. A grant authorizes starting and ending, not each position: telemetry for an active run is authorized by the device credential and the run's device, so revoking a grant never hides a moving bus. To stop a device reporting, revoke its credential.
- **Request identity.** One `requestId` names one command per device: reusing it for a different operation, run or content is `REQUEST_ID_CONFLICT`. A retried start answers `active` with `endedAtMs: null` even if the run has ended since. With an invalid grant, an end request gets `GRANT_NOT_AUTHORIZED` before any run lookup.
- **Start.** The route version must be in the grant, `serviceDate` must be today (by server or capture time) in `serviceTimezone`, and `capturedAtMs` must lie within 6 hours before to 2 minutes after the server clock. A device or route version with an active run cannot start another.
- **End.** Only the run's own device, with a current grant covering its route version. `lastRunSequence` may not be below telemetry already accepted for the run.
- **Narrow completion after a shift expires.** A trip that began under a valid shift must still be able to finish. An expired grant may end exactly one run: the active run it started (`startGrantId`), on the same device, received no later than 6 hours after the grant's expiry (`END_AFTER_GRANT_EXPIRY_MS`, the same bound as the oldest accepted start capture). The end's `capturedAtMs` must still fall inside the run. A revoked grant, a grant whose driver is no longer a driver, another run, or a later end gets `GRANT_NOT_AUTHORIZED`; a run staff cancelled still answers `RUN_NOT_ACTIVE` with its cancellation. The expired grant authorizes nothing else: it cannot start a run, read a roster, record attendance or reports, or submit drafts. The accepted run records `endGrantExpiredAtMs` (that grant's expiry) and the audit action `runs.endAfterShiftExpiry` with the bus capture time, so history shows the trip was completed this way. While a grant can still end its trip this way, staff still see it in `driverGrants:listForStaff` and in its driver's `driverGrants:forDriver` and `fleet:pageDrivers` row (with `finishingTrip`) and can revoke it, which ends this permission. Outside this rule the office ends the trip by cancelling it.
- **Late telemetry after an end** is accepted as history (`liveStateApplied: false`) only if captured at or before the end's `capturedAtMs`, with `runSequence` at most `lastRunSequence`, and received within 24 hours of the end. Anything else for a completed run is `rejected` with `RUN_NOT_AUTHORIZED`. A completed run's live position never changes.

Trip-event failures use the request-level error body (§5):

| HTTP | `error.code` | Meaning |
| --- | --- | --- |
| `400` | `INVALID_REQUEST`, `MALFORMED_JSON`, `UNSUPPORTED_SCHEMA_VERSION` | Fix the request; do not resend it unchanged. |
| `400` | `CLOCK_OUT_OF_RANGE`, `SERVICE_DATE_OUT_OF_RANGE` | Capture time or service date implausible for the server clock or the run. |
| `401` | `UNAUTHENTICATED` | Device credential missing, unknown, or revoked. |
| `403` | `GRANT_NOT_AUTHORIZED` | Grant unknown, expired, revoked, another device's, or route outside it. |
| `403` | `RUN_NOT_AUTHORIZED` | Unknown run or another device's run (deliberately indistinguishable). |
| `409` | `REQUEST_ID_CONFLICT` | Same `requestId`, different content. |
| `409` | `ACTIVE_RUN_CONFLICT` | The device or route version already has an active run. |
| `409` | `RUN_NOT_ACTIVE` | The run was already ended by a different request, or staff cancelled it. For a cancellation the error adds `runState: "cancelled"` and `cancelledAtMs` (fixture `tripEvent.endRun.runCancelled.json`), so a Pi whose driver ended the run before hearing records it as cancelled by the school. |
| `413` | `BODY_TOO_LARGE` | Body above 8 KiB. |

Canonical fixtures: `packages/contracts/fixtures/tripEvent.*.json`. The iOS app does not call this endpoint. Before upload, atomically mark the local run completed, freeze its final sequence boundary, and persist its end command/outbox record using the serialized database writer. Telemetry insertion re-checks active state inside its own transaction. The backend verifies that the grant belongs to the authenticated device and authorized driver, covers the intended run and operation, and meets the applicable validity/revocation rules. A device credential alone does not authorize ending a run. The sequence boundary helps reconcile earlier captured telemetry that arrives later; it is checked against the authenticated stream and plausible timing.

Other trip-event types can cover driver delay reports, staff check-ins, and corrections. Each requires `driverOperatingGrant` as well as its own validated payload and operation-specific authorization rule. The same bound driver authorization is required for driver-initiated route drafts, QR issuance, roster access, seat notes, and assignment removal; endpoint-specific contracts must define how the grant is supplied. Never accept an arbitrary “patch this database row” event or a caller-provided `driverId` as authority.

During an outage, the Pi saves the action with its original grant reference and capture time. On reconnection the server revalidates the grant's device, driver, run, operation, validity, and revocation history under the adopted offline-reconciliation policy. The local capture time alone cannot establish permission or override a revoked/expired grant. If current or historical authority cannot be established, return an explicit review-required or rejected result and preserve the pending/audit record; do not silently accept the action using only the device credential. Do not silently substitute a newly signed-in driver's grant for the original action's author.

## 7. Device health

**Endpoint:** `POST /device/v1/health`, with the same bearer device credential as telemetry. Types and validation live in `packages/contracts/src/health.ts`; the canonical fixtures are `fixtures/health.report.withMetrics.json` (today's Pi), `fixtures/health.report.noFix.json` (a Pi from before the measurement fields) and `fixtures/health.accepted.json`. The iOS app does not decode this body (it reads `gpsStatus` from §8), so it has no Swift DTO.

Health tells "online without a GPS fix" apart from "no device contact." The Pi sends one report every 30 seconds (`HEALTH_INTERVAL_MS`), independently of the telemetry outbox. A failed report is not retried or queued, and it never changes outbox rows or the upload pause.

```json
{
  "schemaVersion": 1,
  "bootId": "3cd44c56-c96b-4b83-a970-5414990bc25a",
  "capturedAtMs": 1795609085000,
  "appVersion": "0.1.0",
  "runId": "demo_run_001",
  "gpsStatus": "no_fix",
  "lastValidFixAtMs": 1795609025000,
  "pendingCount": 3,
  "oldestPendingCapturedAtMs": 1795609020000,
  "uploadConsecutiveFailures": 2,
  "uploadRetriesSinceStart": 17,
  "lastUploadErrorClass": "http_503",
  "processRssBytes": 42225664,
  "memAvailableBytes": 1232457728,
  "cpuTemperatureC": 48.3,
  "databaseBytes": 3158016
}
```

| Field | Rule |
| --- | --- |
| `bootId` | UUID of the current collector process. |
| `capturedAtMs` | Device time of the report. More than 2 minutes in the future is refused. |
| `appVersion` | 1–32 characters. |
| `runId` | The run the Pi is recording, or `null`. Kept for diagnostics, and answered with that run's state (below). It never grants scope: the backend links health to runs through the credential's device. |
| `gpsStatus` | `valid`, `no_fix`, `receiver_missing`, or `unknown` (GPSD unreachable on the Pi). Never send fake coordinates to signal no fix. |
| `lastValidFixAtMs` | Capture time of the last valid fix this process saw, or `null`. |
| `pendingCount`, `oldestPendingCapturedAtMs` | Outbox rows not yet acknowledged, and the oldest one's capture time (or `null`). |
| `unconfirmedEndRunId` | Optional. The last run this Pi ended locally whose end the server has not accepted, or `null`. Sent only when `runId` is `null`, so the server can answer that run's state without a driver grant. An older backend refuses the key; the Pi then sends the base report. |
| `uploadConsecutiveFailures` | Optional. Telemetry requests that failed in a row; `0` after a success. Non-negative integer. |
| `uploadRetriesSinceStart` | Optional. Failed telemetry requests since the device software started (each is retried with the same `eventId`s). Resets on restart. |
| `lastUploadErrorClass` | Optional. Class of the last failure, kept after recovery: an exception class name (`OSError`) or `http_NNN`, at most 40 characters of letters, digits and `_`; never a message, host or path. `null` when none since start. |
| `processRssBytes`, `memAvailableBytes` | Optional. Resident memory of the device service (`/proc/self/status` VmRSS) and memory the kernel reports available (`/proc/meminfo` MemAvailable), in bytes; `null` when the device cannot read them. |
| `cpuTemperatureC` | Optional. SoC temperature from `/sys/class/thermal/thermal_zone0/temp`, °C with one decimal, between −40 and 150; `null` when absent or unreadable. Never estimated or clamped. |
| `databaseBytes` | Optional. SQLite database plus its write-ahead log, in bytes; `null` when it cannot be measured. |

The measurement fields are optional and additive: a Pi from before them omits all of them and is still accepted, and a later report without them clears the stored values. Because unknown fields are refused, a Pi that sends them to an older backend gets 400 `INVALID_REQUEST`; it then resends the base report at once and sends only the base keys for 30 minutes before offering the full report again, so contact and GPS status keep landing. Deploy the backend first anyway.

Unknown fields are refused. A health report never carries coordinates, secrets, student names or addresses. Bodies are at most 2 KB (`MAX_HEALTH_BODY_BYTES`).

The answer is `200 { "schemaVersion": 1, "status": "accepted", "receivedAtMs", "serverNowMs" }`, plus an optional `run: { runId, state, cancelledAtMs }` when the report's `runId` (else `unconfirmedEndRunId`) is this device's own run (`cancelledAtMs` is `null` unless `state` is `cancelled`). Another device's run, or an unknown one, gets no `run`. This is how a Pi with no GPS fix, which uploads no telemetry, learns that staff cancelled its run; it then ends the run locally ([04 §10](04_RASPBERRY_PI_SOFTWARE.md#10-trip-lifecycle)). Older backends never send `run`; older Pis ignore it. Fixture: `fixtures/health.accepted.runCancelled.json`. Request errors use the §5 body: 400 `INVALID_REQUEST`, `MALFORMED_JSON` or `UNSUPPORTED_SCHEMA_VERSION`; 401 `UNAUTHENTICATED`, including a device revoked before the commit; 413 `BODY_TOO_LARGE`.

The backend keeps the latest report per device and assigns `receivedAtMs`. The measurements are returned only to staff (`fleet:diagnostics`, §11); family queries read `gpsStatus` and contact time and nothing else from health. A report older than the stored one from the same `bootId` (a delayed report, or the Pi clock stepping back) still counts as contact but does not replace the stored status. If no later report arrives within `POSITION_STALE_AFTER_MS`, the stored status becomes `unknown`. A missed heartbeat does not prove whether the cause is cellular service, device power, or software failure.

### Configuration and staff-approved driver shifts

`GET /device/v1/config` remains proposed. Route drafts (§7.1), QR codes (§9.2), and the following shift exchange are implemented. Initial device credential provisioning remains a separate owner-controlled operation.

**`POST /device/v1/driver-session`** uses the same Bearer device credential and bounded JSON parsing as other device endpoints; maximum body 4096 bytes. It revalidates the same live device credential in the committing transaction. A local PIN is never cloud identity proof. A pairing code only locates a request: authenticated staff must confirm the expected bus, named driver, approved route versions and duration (positive, at most 16 hours).

Every request includes `schemaVersion: 1` and a stable `requestId` (1–64 URL-safe characters):

| `operation` | Additional fields | Meaning |
| --- | --- | --- |
| `prepare` | `candidateHash`, `pairingHash` (lowercase SHA-256 hex) | Register request material already saved durably on this bus. The random candidate secret and scrypt PIN hash remain only in protected device storage. The random 10-character code uses `23456789ABCDEFGHJKMNPQRSTVWXYZ`; staff entry ignores spaces/hyphens and case. Pairing expires after 10 minutes; at most five new requests per bus in that window. |
| `check` | None | Refresh this device's own request and record `lastCheckedAtMs`. |
| `acknowledge` | `grantId`, `stage: "downloaded" | "installed"` | Explicit device receipt, never inferred from transmitting a response. Installation requires a prior download receipt. |

All successful transport replies carry `schemaVersion`, `requestId`, fresh `serverNowMs`, and one status:

- `pending`, with `pairingExpiresAtMs`.
- `approved`, `downloaded` or `installed`, with `grant: { grantId, driverUserId, driverName, deviceId, routeVersions: [{ routeVersionId, label }], issuedAtMs, expiresAtMs }` plus nullable `downloadedAtMs`, `installedAtMs`, `lastCheckedAtMs`. Download/install timestamps appear only after their explicit acknowledgement. Fixture: `driverSession.installed.json`.
- `expired`, `revoked` or `superseded`, without a usable grant.
- `refused`, with `code` and actionable `message`. A refused mutation does not create or extend authority.

`driverSessions:approve` is a staff mutation taking `{ deviceId, pairingCode, driverUserId, routeVersionIds, ttlMs }`. `driverSessions:forStaff` is a staff-only delivery query taking `{ deviceId, requestId }`. Both return this receipt or the existing `access_unavailable` envelope. Neither returns candidate/pairing hashes, the candidate secret or a PIN. Retries of the same approval retain its exact driver, scope and original expiry; changed intent is refused. Candidate reuse is refused. A new bus request supersedes prior request receipts. A previously installed grant is retired only after its replacement's installed acknowledgement commits. A managed grant cannot authorize trip operations before installation. Legacy grants without a managed request remain compatible.

The backend refuses a new request, approval or first installation during an active trip. The bus also refuses setup/installation while moving, during a local active trip or with an unanswered saved start. A recording blocks setup unless the driver explicitly selects **Save recording and pair**: its exact draft ID is saved with the local request; after staff approval and while safely stopped, the bus finishes that recording without changing points, stops or its original author, before marking the new shift locally installed. A changed recording ID is refused. This recovers expiry or a forgotten PIN during recording without transferring any active trip. Before a trip, unknown GPS is allowed for indoor setup, as for unlocking; unknown motion never bypasses an active-trip restriction. Installation and local start/recording operations are serialized. Save request material before network I/O; save downloaded grant and installation intent before installed acknowledgement; expose the new driver only after the server confirms installation. Timeouts/crashes resend the original request and candidate, never issue a new grant implicitly. A known refusal clears local access and survives restart; it does not delete telemetry or outbox rows.

New shifts, renewal, relief/reassignment and forgotten-PIN recovery require a new request and office approval online, with no file edit or service restart. Finish the trip first; if the driver cannot end it, staff use the explicit cancel/replacement workflow. Never transfer an active trip by changing local identity. Existing installed offline authority ends at its original expiry, measured conservatively with a monotonic deadline. Restart subtracts elapsed wall time from the last server observation; a backwards clock requires a fresh server check. Refresh never extends an established monotonic deadline. Managed mode never falls back to a legacy file after expiry or revocation. Offline revocation is learned on reconnection; the screen retains the age of its last check and does not claim immediate offline knowledge. Telemetry for an already authorized run remains device-authorized independently of driver grant validity.

Credentials and operating secrets stay in protected headers/bodies, never URLs. Configuration refreshes must identify approved revisions; publication never overwrites an active run's pinned version. Neither an outage nor a cached route authorizes an invented run or unlimited replacement tokens.

### 7.1 Route-draft submission (implemented)

Types, limits and the shared validator: `packages/contracts/src/routeDrafts.ts`; fixtures `routeDraft.*.json`; device models `apps/device/src/itssb_device/route_draft_contracts.py`. Only the Pi and the backend use these. No iOS client decodes them, so there is no Swift DTO.

**One bounded upload.** A draft holds at most 2,000 points (`MAX_ROUTE_PATH_POINTS`) and 100 stops (`MAX_ROUTE_DRAFT_STOPS`). The largest one is about 280 KB, within `MAX_ROUTE_DRAFT_BODY_BYTES` (384 KiB). So one request carries a whole recording, with no chunks and no upload object (docs/17). Submitting creates a draft; it never updates one. To change a submitted route, the driver records it again.

| Endpoint | Who | Body | Result |
| --- | --- | --- | --- |
| `POST /device/v1/route-drafts` | device + grant current on arrival | `{ schemaVersion, requestId, driverOperatingGrant, deviceDraftId, capturedAtMs, label, direction, startedAtMs, finishedAtMs, path, stops }`. `path` holds 2–2,000 `{ latitude, longitude, capturedAtMs, gapBefore }` in travel order, with capture times strictly increasing. `stops` holds 1–100 `{ label, latitude, longitude, capturedAtMs }` in travel order. | `200` `{ requestId, status, draft, serverNowMs }` with `status` `accepted` (stored now) or `already_submitted` (stored before), and `draft` (`draftId`, `deviceDraftId`, `status`, `submittedAtMs`, `reviewedAtMs`, `decisionReason`, `routeVersionId`). Or `{ status: "rejected", code, message }` with `code` `grant_not_authorized`, `request_id_conflict` or `draft_conflict`. |
| `POST /device/v1/route-drafts/status` | device + current grant | `{ schemaVersion, driverOperatingGrant, draftIds }` (1–20 server draft ids) | `200` `{ drafts, serverNowMs }`: one review per distinct id, or `{ draftId, status: "not_found" }`. Another device's draft reads as `not_found`. |

**Rules.**
- **Never approved here.** A stored draft is always `submitted` with no route version. Only staff approval (`routes:approveDraft`, §11) creates a route version, and new runs pin it.
- **Credential rechecked at commit.** The submit and status functions recheck, in their own transaction, that the device is not revoked and its credential is still the one presented. A rotation or revocation landing mid-request refuses it with `401`.
- **GPS gaps kept.** The indexes of points with `gapBefore: true` are stored with the draft. Staff review shows them as the `gap_in_recording` warning and a dashed, labelled segment (§11), whatever the distance.
- **Idempotent.** The content is the recording itself, without the grant, `requestId` or `capturedAtMs`, compared by its SHA-256. The same `requestId`, or the same `deviceDraftId` with the same content, returns the stored draft (`already_submitted`). Different content under either one is rejected and never merged. Each device has its own drafts.
- **Validated.** Coordinates must be on the globe. Point and stop times must fall within the recording (start and finish allow `MAX_FUTURE_SKEW_MS` for GPS-versus-wall-clock difference), the finish may not be in the future, and labels are 1–60 characters. Stops are not time-ordered: the driver may reorder them.
- **Audited.** An accepted draft records the driver (from the grant), the carrying device and the capture time. A grant refusal is audited as denied.
- **Errors (§5).**
  - `400` `INVALID_REQUEST`, `MALFORMED_JSON` or `UNSUPPORTED_SCHEMA_VERSION`.
  - `401` `UNAUTHENTICATED`, including a revoked device.
  - `403` `GRANT_NOT_AUTHORIZED` (status read only).
  - `413` `BODY_TOO_LARGE`, `TOO_MANY_POINTS` or `TOO_MANY_STOPS`. The limits are explicit refusals, never truncation.

**On the Pi.** Submit saves the exact body in SQLite with its `requestId` before sending. Retries resend the same bytes until the server answers. The draft shows "pending" until the server accepts it, and its stops are frozen once Submit is pressed. Review status is read with the unlocked driver's grant and shown with the time it was read (docs/05 D10–D11). Each read asks about at most 20 awaiting drafts, least recently checked first, so successive reads reach every draft.

## 8. Authorized live snapshot

**Proposed Convex query:** `tracking:myRun` with `{ "assignmentId": "..." }`.

The signed-in identity is supplied through the authenticated client. The query verifies that this is the student's assignment or a permitted guardian relationship. It does not trust a caller-supplied role.

Three queries make up the family tracking contract. TypeScript types live in `packages/contracts/src/tracking.ts`; canonical fixtures are generated to `packages/contracts/fixtures/*.json` and decoded by the backend and Swift tests. The fixture route and the dev seed share one fictional demo path (`packages/contracts/src/demoRoute.ts`). Clients draw straight segments between path points and never snap them to roads, so the path is dense: 373 points at most 20 m apart along public roads. It was generated once from the public OSRM demo server; road data © OpenStreetMap contributors, Open Database License (ODbL 1.0).

| Query | Args | Returns |
| --- | --- | --- |
| `tracking:myAssignments` | `{}` | `ready` with the caller's own and approved-guardian-linked `assignments` (`assignmentId`, `relationship: "self" \| "guardian"`, `studentDisplayName`, `routeLabel`, `stopLabel`, optional `studentId` and `direction: "to_school" \| "from_school"`), or `access_unavailable`. `studentId` groups approved assignments for the same school child; never group by display name. Direction comes from the stable route, never its label; legacy versions without that route omit it. Absent identity keeps each legacy assignment separate and absent direction remains unknown. Optional `familyLabel` is the school-managed display context for an already authorized child. It is omitted when unset, does not change identity or access, and is never sent to the Pi roster. Clients may append it to the child's display name. |
| `tracking:myRun` | `{ assignmentId }` | The compact live envelope below. |
| `tracking:myRoute` | `{ assignmentId, readKey? }` | `ready` with `routeVersionId`, `routeLabel`, the approved `path` (ordered `{ latitude, longitude }`, at most 2000 points), and `assignedStop` (`stopId`, `label`, `latitude`, `longitude`, optional school-authored `instructions`), or `access_unavailable`. Geometry for a `routeVersionId` never changes, so clients cache the path by that ID. The assigned stop may change within the same version. Optional `stopChange` gives `previousStopLabel` and `effectiveAtMs` for the latest office change when it matches this exact assignment and current stop/version. Older responses omit the field. Missing or blank instructions mean no guidance has been supplied. Direction labels use the authorized assignment summary, with legacy direction left unknown. The optional `readKey` separates fresh subscriptions after reconnect and does not change the answer or authorize access. The Pi does not read the family route. |

Every envelope carries `schemaVersion` and `serverNowMs`.

```json
{
  "schemaVersion": 1,
  "status": "ready",
  "serverNowMs": 1795609085500,
  "assignmentId": "demo_assignment_001",
  "routeVersionId": "demo_route_version_003",
  "run": {
    "runId": "demo_run_001",
    "state": "active",
    "liveRevision": 27,
    "busLabel": "Bus 12",
    "lastDeviceContactAtMs": 1795609085400,
    "gpsStatus": "valid",
    "lastPosition": {
      "eventId": "5fe2a60d-7c11-45b9-995d-f50192adea42",
      "capturedAtMs": 1795609085000,
      "receivedAtMs": 1795609085400,
      "latitude": 34.1,
      "longitude": -83.98,
      "speedMps": 7.2,
      "headingDegrees": 95.0,
      "horizontalAccuracyM": null
    },
    "nextStopId": "demo_stop_003",
    "assignedStop": {
      "stopId": "demo_stop_003",
      "label": "Oak & Pine",
      "latitude": 34.105,
      "longitude": -83.975,
      "status": "upcoming"
    },
    "eta": {
      "arrivalAtMs": 1795609445000,
      "generatedAtMs": 1795609085450,
      "validUntilMs": 1795609145000,
      "lowerArrivalAtMs": null,
      "upperArrivalAtMs": null,
      "algorithmVersion": "baseline-v1",
      "sourceEventId": "5fe2a60d-7c11-45b9-995d-f50192adea42"
    }
  }
}
```

Field rules for `run`:

| Field | Rule |
| --- | --- |
| `liveRevision` | Nonnegative safe integer. `0` before any position; increases each time the live position is replaced. |
| `lastDeviceContactAtMs` | Last time the backend heard from the bus device during this run: the later of the last accepted telemetry receipt and the last health receipt (§7). `null` if neither has arrived since the run started. |
| `gpsStatus` | From the device's latest health report received since the run started: `valid`, `no_fix`, or `receiver_missing`. `null` when no report has supplied one, or when the Pi reported `unknown` (GPSD down). It is also `null` when a position captured after that report exists, because the fix is back. Never inferred from a missing position. The backend marks a status `unknown` once `POSITION_STALE_AFTER_MS` passes with no newer report. Between those writes a query result is not re-run as time passes, so clients also trust a non-`valid` status only while `lastDeviceContactAtMs` is younger than `POSITION_STALE_AFTER_MS` (§8.1). |
| `nextStopId` | First stop in travel order the bus has not departed, from route progress along the approved path (docs/10 §2). `null` before any matched position, when the route's stops have no travel order, or after the last stop. |
| `assignedStop.status` | `upcoming`, `at_stop`, `passed`, or `unknown` (no matched position yet, or the route's stops have no travel order). Arrival and departure are inferred from GPS progress, never a staff-confirmed action. |
| `reportedDelay` | Optional (older backends omit it; this backend always sends it). The newest driver delay report on this active run (§9.4), or `null`: `{ category, minutes, reportedAtMs, validUntilMs, source: "driver" }`. `category` is one of the fixed list, `minutes` whole minutes or `null`; no free text exists anywhere in the report. `reportedAtMs` is when the driver made it on the bus (never later than the server received it), so a report that sat offline never reads as just reported. `validUntilMs = reportedAtMs + REPORTED_DELAY_SHOWN_FOR_MS` (60 min): the server omits an older report. Clients show it only on verified server time (like `eta`), and hide it once that clock passes `validUntilMs`. A cached result read with an unverified device clock could otherwise show an expired report with an understated age. It is shown even when `eta` is `null`, and never as an arrival estimate (docs/10 §7). |
| `eta` | The baseline estimate for the assigned stop (docs/10 §3), or `null`. Non-null only when the run is active, the stop is `upcoming`, the newest live position matched the route (not off route or ambiguous), the estimate was made from that position (`sourceEventId` equals `lastPosition.eventId`), the position is not stale, and the server's time is before `validUntilMs`. `arrivalAtMs` is anchored to the position's `capturedAtMs`; `generatedAtMs` is when the server computed it; `validUntilMs = capturedAtMs + ETA_VALID_FOR_MS`. Clients hide it once their verified server clock reaches `validUntilMs`, without waiting for an update, and never show it before verified time exists. |
| `busLabel` | Family-facing bus name; a generic label when the device has none. |

The 60-second prediction validity is provisional configuration, not a measured accuracy guarantee. The current schema permits `lastPosition: null` and `eta: null`. Optional calibrated bounds stay null until evaluation supports them. Completed/cancelled runs cannot retain an actionable approaching countdown.

`status: "no_active_run"` returns `assignmentId`, `routeVersionId`, `run: null`, `endedRun`, and `serviceNotice`. Both `ready` and `no_active_run` carry `serviceNotice`.

- `endedRun` is today's most recent completed or cancelled run on the assignment's route version, or `null`. Its fields are `runId`, `state: "completed" | "cancelled"`, `serviceDate`, `endedAtMs` (when it finished or staff cancelled it, or `null`), `replacement`, and `validUntilMs`. "Today" is the run's own `serviceDate` in its own `serviceTimezone`; a run without one is never reported. `replacement` is `"pending"` when staff selected a planned replacement bus that has not started yet, otherwise `null`. Once the replacement starts, `myRun` returns it as the `ready` run. A replacement that is running is never reported here.
- An ended run has no position, GPS status, or estimate: its last point is never shown as current.
- Staff's free-text cancellation reason (docs/12 §7) is for staff and drivers and is never sent. Clients use fixed wording ("The school cancelled today's trip").
- `serviceNotice` is today's service-calendar entry (docs/12 §3), or `null`. Its fields are `serviceDate`, optional `timezone` (the recorded service zone; absent on older backends), `status: "no_service" | "late_start"`, `lateStartMinutes` (whole minutes for a late start, `null` otherwise), `notice` (the family-facing text staff wrote), and `validUntilMs`. The calendar is district-wide, so every route gets the same entry. An entry is today's when its `serviceDate` is the current local date in its own `timezone`.
- `validUntilMs` is the end of that service day in its time zone, from `endOfLocalDayMs`. That is the first instant whose local date is later, so it is right where local midnight is skipped or repeated. Legacy entries retain any zone `isValidTimeZone` accepts: IANA names and numeric offsets up to ±23:59. A stored calendar entry or run whose time zone can't be computed is dropped from `myRun` and logged; it never fails the query, so the live trip and the other field still render. A query is not re-run as time passes, so clients hide `endedRun` and `serviceNotice` once their server-aligned clock reaches `validUntilMs`. The opposite gap remains: a notice for a new day appears only when the query next re-runs, for example after reconnecting or on the next write the query reads.
- These fields were added after the first iOS release. The server always sends them, as explicit `null` when empty. Clients treat a missing key as `null`, and a present but malformed entry as a mapping error, never as "no trip". Fixtures: `myRun.cancelled`, `myRun.cancelledReplacementPending`, `myRun.completed`, `myRun.noService`, `myRun.lateStart`.
- The Pi never calls or decodes `tracking:myRun`.

`status: "access_unavailable"` contains only `schemaVersion`, `serverNowMs`, and a safe `reason`: `unauthenticated` (no verified identity at all: sign in) or `not_permitted` (a verified identity that is not linked to an approved person yet, and unknown, malformed, revoked, and forbidden assignments, all deliberately indistinguishable). A signed-in person is never told to sign in again. It has no protected route fields. Authentication/session failures can also surface as the SDK's typed error; the repository maps that error to the appropriate UI state. Distinguish an empty schedule from a failed query.

The app ages its freshness label locally between updates. It may estimate server clock offset from `serverNowMs`, but a server time field does not turn a reactive query into a clock. When no data changes, a subscription need not emit a fresh snapshot every second.

### 8.1 Freshness policy (provisional)

| Constant | Value | Meaning |
| --- | --- | --- |
| `POSITION_AGING_AFTER_MS` | `30000` | From this age the app says it is waiting for an update. |
| `POSITION_STALE_AFTER_MS` | `120000` | From this age the position is shown as a last-known location with its capture time; movement animation and any estimate stop. |
| `ETA_VALID_FOR_MS` | `60000` | An estimate is valid until its source position's `capturedAtMs` plus this. Shorter than the stale cutoff, so an estimate always disappears before its position is called stale. |

These are proposed values, owned by the open "Freshness and alert thresholds" decision in [17](17_DECISIONS_AND_SOURCES.md) and to be tuned from measured runs. They are exported from `packages/contracts` and mirrored in the Swift app; change both together.

Age is `now - capturedAtMs`, measured on a server-aligned clock. A query result can be served from cache, so its `serverNowMs` may be much older than the moment it arrives, and a phone clock can be wrong too; together they can make an old position look current. So:

- **Verified time.** The client calls the mutation `tracking:serverTime` (`{}` → `{ schemaVersion: 1, serverNowMs }`) when tracking starts. Mutations are never served from cache.
  - It pins the server's reading to the round trip's monotonic midpoint and adds half the round trip as uncertainty, so any error makes a position look older.
  - From then on it advances that reading by monotonic elapsed time, which counts through sleep and ignores changes to the phone's clock.
  - A sample whose round trip took longer than 5 seconds is rejected.
  - One request is shared by every subscription and retried while any is still waiting.
- **Until verified time exists** (or if it never arrives), the client uses the larger of the phone-clock age and the query-aligned age. It never classifies a position as fresh: at best it shows "waiting for an update".
- **Never negative.** The age shown is never negative.

`tracking:serverTime` needs no sign-in and reads no data; time is not protected.

## 9. Enrollment, QR, and app commands

| Proposed function | Important inputs | Result/rule |
| --- | --- | --- |
| `enrollment:request` | `requestId`, invitation token, private profile/address, selected eligible `stopId` | Pending/approved request; server verifies stop eligibility and invitation scope. |
| `checkIns:record` | `requestId`, challenge token, `runId` | Accepted/already-recorded/rejected; student identity derived from session. |
| `routes:removeAssignment` | `requestId`, assignment, reason, authorized driver/admin context | Scoped revocation and audit record; not global account deletion. |

### 9.1 Enrollment and guardian linking (implemented)

Types: `packages/contracts/src/enrollment.ts`; fixtures `enrollment.*.json`, `guardianLinks.*.json`. Family functions resolve the caller from the verified sign-in identity, which need not have an approved account yet; they answer `access_unavailable` (`unauthenticated`) when signed out. A pending request grants no tracking. Staff functions follow §11 (staff role, `access_unavailable` before any read, audited denials).

**Tokens.** 20 Crockford base32 characters, shown as `ABCD-EFGH-JKMN-PQRS-TVWX`, accepted in any case with or without dashes (`normalizeToken`). A scanned link must be `https://<allowed host>/join?token=…` (enrollment), `/link` (guardian) or `/checkin` (trip), with no other parameters (`parseScannedToken`). A token that is not accepted answers `status: "token_problem"` with `problem`: `invalid` (unknown, malformed or revoked, deliberately alike), `expired`, `wrong_purpose`, `already_used` (a single-use guardian invitation redeemed by another account) or `unavailable` (its route has no approved version).

| Function | Who | Args | Returns |
| --- | --- | --- | --- |
| `enrollment:previewInvitation` (query) | family | `{ token }` | `ready` with `routeLabel`, `direction`, `expiresAtMs`, `stops` (`stopId`, `label`, `sequence`, `instructions`), and optional `applicantAccount` (`displayName`, `verifiedEmail`, each nullable); or `token_problem`. No position, roster or other family's data. |
| `enrollment:request` (mutation) | family | `{ requestId, token, studentName, address, stopId \| null, note \| null, relationship?, applicantName? }` | `submitted` with `enrollmentRequestId`, `requestStatus`; `token_problem`; or `refused` (`invalid_details`, `stop_not_eligible`, `request_id_conflict`, `already_requested`, `already_enrolled`). `relationship: student \| guardian` expresses intent only; a guardian supplies their own `applicantName` separately. Omitted legacy intent requires explicit school verification. `requestId` is per applicant; a retry with the same content (including intent and applicant name) returns the stored result even after the invitation expires. `stopId: null` asks for manual review. |
| `enrollment:myRequests` (query) | family | `{}` | `ready` with `requests` (`enrollmentRequestId`, `routeLabel`, `direction`, `studentName`, `requestedStopLabel`, `status: pending \| approved \| rejected`, `submittedAtMs`, `decidedAtMs`, `decisionReason` for a rejection, optional `relationship` for the requested/approved relationship). Optional `requestedDirection` is the direction stored at submission or resolved from the still-existing route for an older request. It is omitted when that direction is unknown. Keep the original required `direction` for older clients. New clients use `requestedDirection` for display and sharing. Never the address. |
| `guardianLinks:request` (mutation) | family | `{ requestId, token, guardianName }` | `submitted` with `linkRequestId`, `requestStatus`; `token_problem`; or `refused` (`invalid_details`, `request_id_conflict`, `already_linked`). The server also records the signed-in account's verified claims (`displayName`, `verifiedEmail`) for staff review; the typed `guardianName` stays a claim. |
| `guardianLinks:myRequests` (query) | family | `{}` | `ready` with `requests` (`linkRequestId`, `status`, `submittedAtMs`, `decidedAtMs`, `decisionReason`, `studentDisplayName` only while approved). |
| `enrollment:createRouteInvitation` (action) | staff | `{ routeId, ttlMs }` | `created` with `invitationId`, `token` (shown once), `expiresAtMs`, and optional `routeLabel` and `routeDirection` as confirmed when the code was issued; or `refused` (`not_found`, `invalid_ttl`, `route_unavailable`). |
| `guardianLinks:createInvitation` (action) | staff | `{ studentId, ttlMs }` | Same shape; single use. |
| `enrollment:listInvitations` (query) | staff | `{}` | `ready` with `invitations` (never the token or its hash): at most 100 of each kind, so kept for staff pages already open; the Invitations page reads `enrollment:pageInvitations`. |
| `enrollment:invitationScopes` (query) | staff | `{ purpose, text, cursor? }` | `ready` with `scopes` (`scopeId`, `label`, `direction`, and for a student `student`) and `nextCursor` (`null` on the last page): routes whose name matches for `route_enrollment`, students whose name matches for `guardian_link` (`direction` null), closest match first, 10 a page (`INVITATION_SCOPE_PAGE_SIZE`), so every match can be reached. `student` (`StudentIdentity`) tells same-name students apart with what the staff Students page already shows: `studentId`, the full record ID, which no other record shares; `reference`, its short form from `studentRecordReference(studentId)`; up to 3 approved routes with their stops (`routeLabel` null when the stop's version is no longer a route's current one; `stopLabel` null when the stop was not read because the answer's 32 KiB stop-label budget was spent, since stops carry free-text instructions); up to 3 approved guardians' names; `hasOwnAccount`; and `more` when there are others. `namesakes` counts other records named exactly the same, wherever they fall in the matches, and `lookalikes` counts those that look alike: the same approved stops, the same approved guardians and the same own-account status, compared by ID without reading their stops. Both read at most 11 records of a name; `namesakesComplete` false means both are lower bounds. Look-alikes are advice only: staff pages show the full record ID wherever a choice is confirmed. `refused` (`invalid_search`) for empty text, no letters or digits, more than 16 terms or more than 80 characters. Reads only route, student, stop, assignment, guardian link and user documents, never a route version. |
| `enrollment:pageInvitations` (query) | staff | `{ purpose, scopeId?, cursor? }` | `ready` with `invitations` (as `enrollment:listInvitations`, plus `routeDirection` on a route invitation and `student`, as in `enrollment:invitationScopes`, on a guardian invitation) and `nextCursor` (`null` on the last page): one kind, newest first, 25 a page; with `scopeId`, only that route's (`route_enrollment`) or student's (`guardian_link`). `not_found` when `scopeId` is not a route or student of that kind. Each page reads one index range, and labels and details come from small route, student, stop, assignment, guardian link and user documents, each student's once a page. A page is never a total. |
| `enrollment:revokeInvitation` (mutation) | staff | `{ invitationId }` | `revoked` (idempotent) or `refused` `not_found`. |
| `enrollment:listRequests` (query) | staff | `{}` | `ready` with pending requests first, including the private `address`, current `eligibleStops`, and optional `relationship`, `approvedRelationship`, `applicantName`, `applicantAccount`. Account context is captured from verified sign-in claims at submission; an email is labelled verified only when `emailVerified` is true. |
| `enrollment:approve` (mutation) | staff | `{ enrollmentRequestId, stopId, relationship?, existingStudentId? }` | `approved` with `assignmentId` and `guardianLinkId` (null for student approval); or `refused` (`not_found`, `already_decided`, `stop_not_eligible`, `route_unavailable`, `account_conflict`). `relationship` is optional on the wire for compatibility but required for approval, including legacy requests; it must agree with declared intent. Staff explicitly select an existing school record after verifying identity, or create a separate child. Guardian approval creates a guardian relationship without attaching that account as the child. Student approval may attach the verified existing no-account child. An existing same-version assignment is reused only at the same stop. Existing conflicting student accounts are refused. |
| `enrollment:reject` (mutation) | staff | `{ enrollmentRequestId, reason }` | `rejected`; or `refused` (`reason_required`, …). The reason is kept on the request and shown to the family, never copied into the audit log. |
| `guardianLinks:listRequests` / `approve` / `reject` | staff | `{}` / `{ linkRequestId, identityVerified? }` / `{ linkRequestId, reason }` | As enrollment; `approve` returns `guardianLinkId`. Review rows carry optional `applicantAccount` (`displayName`, `verifiedEmail`, each nullable), captured from verified sign-in claims when the request was made and absent on older requests; that account, never the typed `guardianName`, receives access. `identityVerified` is optional on the wire but approval requires `true`: staff confirm they checked the sign-in, the child's school record and the relationship against school records. Approval also requires a recorded verified email: a name cannot tell two accounts apart, so a request without one (including older requests) is rejected and the guardian redeems a new code. Otherwise `approve` answers `refused` `verification_required` and links nobody. A different active staff account must make the decision; approving or rejecting one's own pending request is refused with `account_conflict`. An approved staff or driver applicant gains only the guardian link, with no change to their existing role or staff access. Staff web and backend only; Pi and Swift do not consume these staff endpoints. |
| `guardianLinks:revoke` (mutation) | staff | `{ guardianLinkId, reason }` | `revoked`; future tracking reads stop at once. |
| `students:list` (query) | staff | `{}` | `ready` with `students` (assignments and guardian links; no addresses). |
| `students:search` (query) | staff | `{ text }` | `ready` with at most 20 indexed name matches (`StudentSummary[]`) and `hasMore`; requires at least two characters, or returns an empty result. Staff-only lookup for deliberate record selection; a matching name never grants access. |
| `students:get` (query) | staff | `{ studentId }` | Staff only; `ready` with one current `student` summary (the same assignments/guardian shape as `students:list`), `not_found`, or `access_unavailable`. Independent of the 500-record directory cap. |
| `students:setFamilyLabel` (mutation) | active staff | `{ studentId, expectedFamilyLabelRevision, familyLabel }` | Sets a one-line family display label of at most 40 characters. An empty value removes the label and advances its revision. Staff send the revision they reviewed (zero for a legacy record). Returns `accepted` for a save or repeat of the latest change, or `refused` for a stale revision or invalid details. Staff student summaries include optional `familyLabel` and `familyLabelRevision`. The revision is staff-only. The label does not change the school name, assignments or guardian links. |
| `students:assignmentOptions` (query) | staff | `{ routeId }` | `ready` with the current `routeVersionId` and approved `stops` (`EligibleStop[]`), or `not_found`. |
| `students:createAndAssign` (mutation) | staff | `{ requestId, displayName, routeId, routeVersionId, stopId }` | Atomically creates a school child record without an account and its first approved assignment. `accepted` with `studentId` and `assignmentId`, or `refused`. |
| `students:assign` (mutation) | staff | `{ requestId, studentId, routeId, routeVersionId, stopId }` | Adds an approved assignment to an existing school child record, preserving accounts, guardians, other directions and history. Same result as `createAndAssign`. |
| `students:stopChangeOptions` (query) | staff | `{ assignmentId }` | `ready` with `routeVersionId`, `currentStopId` and the current approved stops, or `not_found`. |
| `students:changeStop` (mutation) | staff | `{ requestId, assignmentId, routeVersionId, expectedStopId, stopId }` | Changes one approved assignment between trips, keeping its ID. The reviewed route version and prior stop must still match. The new stop must be on that same approved version. An active trip, obsolete route or changed stop refuses the update. The accepted receipt's `serverNowMs` is when the change took effect for future accepted rosters. An exact retry returns that original receipt. |
| `enrollment:pageRequests`, `guardianLinks:pageRequests` (queries) | active staff | `{ cursor?, status?, fromDate?, throughDate? }`; enrollment also accepts `routeId?` | New staff-only page APIs: at most 10 review `requests`, newest submission first, and opaque `nextCursor` (string or `null`). Status defaults to `pending`; select `approved` or `rejected` to investigate decisions. Inclusive UTC date filters apply to `submittedAtMs`, not decision time. Cursor chains retain all filters. Staff authorization precedes date, route and cursor processing. Review fields and private addresses remain staff-only. Existing bounded `listRequests` APIs and family responses stay unchanged; Pi and Swift do not consume these staff endpoints. Deploy queries and enrollment route/status index before staff web. |
| `audit:list` (query) | staff | `{ limit? }` | `ready` with the newest `entries` (`actorName`, `action`, `resourceType`, `resourceId`, `result`, `reason`, `source`, `capturedAtMs`). Audit rows never hold tokens or addresses. |
| `audit:page` (query) | active staff | `{ cursor?, resourceType?, resourceId?, fromDate?, throughDate? }` | `AuditPageResult`: at most 25 `entries` in descending server receipt (`atMs`) order and opaque `nextCursor` (string or `null` at the end). Dates are inclusive UTC `YYYY-MM-DD` server receipt dates, not bus capture dates; invalid dates/reversed ranges fail. Record ID needs its exact record type; both filters use indexes. Staff authorization precedes filters and cursor processing. Filters must stay the same for a cursor chain. Legacy `audit:list` stays capped at 100 by default/200 maximum. New staff web/backend-only API; Pi and iOS do not consume it. |

The Pi does not call these functions; `apps/device/src/itssb_device/models.py` documents this boundary. Its roster still contains school-approved assignments only. Swift decodes additive family relationship/account context and keeps absent fields unknown; staff search/review functions have no native decoder. Existing family requests remain decodable, but older open staff pages must refresh before approving: omission of a verified relationship now refuses safely. Deploy backend and staff web together. Existing approved account/child relationships are not rewritten.

### 9.2 Trip check-in, roster and driver actions (implemented)

Types: `packages/contracts/src/checkIns.ts`; fixtures `checkIns.*.json`, `qrCode.*.json`, `roster.*.json`, `rosterAction.*.json`; device models `apps/device/src/itssb_device/roster_contracts.py`.

**Records.** A check-in has `status: "boarded" | "not_boarded"`, which is what was claimed or recorded, not a sensor reading. Its `source` is one of:
- `student_qr_claim`
- `staff_recorded` (a driver or staff member)
- `staff_correction`

The first record for a student, run and `boarding` phase is the logical record; a repeat returns it. Only a correction adds a newer row, which names the row it corrects and becomes current. Rows are never edited or deleted.

| Function / endpoint | Who | Body or args | Result |
| --- | --- | --- | --- |
| `checkIns:record` (mutation) | approved student | `{ requestId, token, runId }` | `accepted` or `already_recorded` with `checkIn`; `token_problem`; or `rejected` (`wrong_run`, `run_not_active`, `not_assigned`, `request_id_conflict`, `invalid_request`). Identity comes from the session; a guardian gets `not_assigned`. The same `requestId` returns the stored outcome, even after the challenge expires. |
| `checkIns:forAssignment` (query) | student or linked guardian | `{ assignmentId, readKey? }` | `ready` with the active `runId` (or `null`) and the current `checkIn` (or `null`). |
| `checkIns:receiptsForAssignment` (query) | student or currently approved linked guardian | `{ assignmentId, cursor?, readKey? }` | `ready` with `assignmentId`, at most ten `receipts`, and opaque `nextCursor` (`null` at end), or `access_unavailable`. Every page rechecks current approved access before reading history or processing its cursor. Both family check-in queries accept an optional `readKey` to distinguish a fresh subscription without granting access. |
| `POST /device/v1/qr-codes` | device + current grant | `{ schemaVersion, driverOperatingGrant, purpose, runId \| routeVersionId }` | `200` `{ purpose, token, linkPath, expiresAtMs, serverNowMs }`. A check-in challenge lasts 10 minutes (`CHECK_IN_CHALLENGE_TTL_MS`), belongs to the device's active run on a route in the grant, and replaces that run's previous challenge. An enrollment invitation lasts one day and needs the route's current version in the grant. |
| `POST /device/v1/roster` | device + current grant for its active run | `{ schemaVersion, driverOperatingGrant, runId }` | `200` with `students` in stop order (`assignmentId`, `studentDisplayName`, `stopId`, `stopLabel`, `stopSequence`, `seatLabel`, `driverNote`, `checkIn`) and, optionally, `stops`: every approved stop of the run's route version in travel order (`stopId`, `label`, `sequence`, `latitude`, `longitude`), with students or not. The Pi uses `stops` for its read-only route map and to say which stop a parked bus is near (docs/05 D14) and treats a missing list as empty. The optional `routeMap` contains `busLabel`, `routeLabel`, `path` (`latitude`, `longitude`), `nextStopId` (nullable), optional `progressCapturedAtMs` (nullable, the last measured telemetry time used for progress; missing means unknown age), and `eta` (nullable, the §8 estimate including generation and expiry times). It is limited to the same device/run/grant scope as the roster. Missing on an older backend means no approved map geometry. No addresses, accounts or guardians. |
| `POST /device/v1/route-roster` | device + current grant | `{ schemaVersion, driverOperatingGrant, routeVersionId }` | `200` `{ schemaVersion, serverNowMs, authorizedUntilMs, routeVersionId, routeLabel, direction, students, stops }`. Read-only preparation of a currently approved route version in the grant. `direction` is `to_school`, `from_school` or `null` for legacy unknown direction. `students` has the roster fields above except `checkIn`; no run, attendance, account or guardian data is returned or created. `authorizedUntilMs` is the server grant expiry. A denial contains no roster. |
| `POST /device/v1/roster-actions` | device + grant valid when captured | `{ schemaVersion, requestId, driverOperatingGrant, capturedAtMs, type, assignmentId, … }` with `type` `recordAttendance` (`runId`, `status`), `correctAttendance` (`runId`, `status`, `correctsCheckInId`, `reason`, optional `expectedCurrentCheckInId`), `setSeatNote` (`seatLabel`, `driverNote`, nullable) or `removeAssignment` (`reason`) | `200` `{ requestId, status, checkIn, serverNowMs }` with `status` `accepted`, `already_recorded` or `superseded` (an older seat note); or `{ status: "rejected", code, message }` with `code` `grant_not_authorized`, `assignment_not_authorized`, `run_not_authorized`, `already_removed`, `correction_target_invalid`, `capture_time_out_of_range` or `request_id_conflict`. |
| `checkIns:staffRecord` (mutation) | staff | `{ runId, assignmentId, status }` | Staff fallback for an active run: `accepted` or `already_recorded` with `checkIn`, or `refused`. |
| `checkIns:staffCorrect` (mutation) | active staff; live corrections also require current same-route approval | `{ requestId, runId, assignmentId, status, correctsCheckInId, reason, historicalAmendment? }` | Office correction on an **active** trip, or an explicit `historicalAmendment: true` on a **completed** trip. `accepted` with `requestId` and `checkIn`, or `refused` with `not_found`, `run_not_active`, `reason_required`, `correction_target_invalid`, `invalid_request`, `request_id_conflict`; or `access_unavailable`. |
| `checkIns:tripPage` (query) | active staff | `{ cursor?, state?, fromServiceDate?, throughServiceDate?, order?, routeVersionId?, deviceId?, busLabelAtAcceptance?, studentId?, recordContext? }`; dates are inclusive school-local `YYYY-MM-DD`; `order` is `receipt` (default) or `service` | A ready reply includes `runs` and `nextCursor` (null at the end), with at most 10 trips per page. Dates and service ordering omit legacy runs with no recorded school date. Receipt ordering uses server creation time; service ordering uses the recorded school day descending, then server creation time. Each row may include `serviceDate`, the bus's original `startCapturedAtMs`, and server `receivedAtMs`, separate from the server's `startedAtMs`. Optional `routeVersionId`, `deviceId` and known `direction` describe the recorded trip context. Route-version and device filters use saved IDs and combine with dates and state. The route label comes from the pinned version when present. Optional `busLabelAtAcceptance` preserves the device’s bus name when the server accepted the start. Null means no name then; omitted means the previous run did not record it. Older clients still receive the current inventory label in `busLabel`. An exact historical bus name filter combines with dates, route version, device and state. Recorded labels are indexed from the accepted trip identity. After deploying these indexes, run the internal `tripEvents:backfillTripBusNames` mutation once with `{}` to populate picker names from existing accepted starts before publishing the staff web build. It processes bounded pages and can be retried safely. Exact `studentId` selects saved roster membership or an existing check-in. Optional `recordContext` requires the student and is `recorded_boarded`, `recorded_not_boarded`, or `no_record`. The last choice requires a saved roster row and no check-in. Scans and corrections are recorded events. The latest correction is used where one exists. Filtered rows include optional `studentAttendance` containing separate nullable `roster` (captured student and stop labels) and `checkIn` (record, source and times). A missing roster row cannot establish whether the student was expected. Unknown legacy direction is omitted. Scans are bounded; a sparse page can be empty and still have a continuation. Use the same filters and order with the cursor. Immutable expected membership and correction history remain intact. Authorization is rechecked on every page. Staff web only; Python and Swift mirror the optional result fields. Deploy the backend index before updating the staff client. |
| `checkIns:tripRouteChoices` (query) | active staff | `{ cursor?, text? }`; searches saved version labels with the staff inventory search limits | Ready returns up to ten `versions` (`routeVersionId`, `label`, optional `versionNumber`, optional known `direction`, optional `terminalStopLabel` from the last sequenced stop) and `nextCursor` (null at the end). Includes historical and legacy approved versions. Without text, newest version records appear first. The version reference distinguishes same-named choices, including versions with no recorded stop order. Never returns route coordinates or student data. Staff web only; Python and Swift mirror the choice fields. Publish the index and query before the staff client. |
| `checkIns:tripBusChoices` (query) | active staff | `{ cursor?, text? }`; searches names saved on accepted starts with the staff inventory limits | Ready returns up to ten `names` (`label`) and `nextCursor` (null at the end). Names stay searchable after devices are renamed or retired. Unnamed starts and legacy runs add no choice. Staff web only; Python and Swift mirror the choice fields. Publish indexes and query before the staff client. |
| `checkIns:runAttendance`, `checkIns:recentRuns` (queries) | staff | `{ runId }`, `{}` | Each student's current record and full history (with who recorded it and why), and recent runs with assigned and boarded counts. `runAttendance` uses the pinned route version label, returns the server acceptance time as `startedAtMs`, and includes the optional original bus start time `startCapturedAtMs` when recorded. Python and Swift already mirror this optional staff timing field. `runAttendance` also returns `history` (optional; `RunHistoryEvent[]`, oldest first): `started` (driver, bus), `cancelled` (staff name, reason, replacement bus selected), `replaces` / `replaced_by` (the linked run's `runId`, bus and state), `ended` (driver, bus), and `assignment_removed` for each removal from the run's route version made while it was going (student, who, reason, `source`; `atMs` is when it was made, the bus's capture time for a queued driver removal, and `receivedAtMs` when it arrived). Start, end and replacement-start times are the bus's capture times where recorded, else server receipt; the run is "going" between its captured start and its captured end (or the staff cancellation). At most 50 removals are listed; `historyTruncated: true` (optional) says more may exist, and staff can page through Audit history filtered to assignment records and server receipt dates to review older removals. Started, ended and linked-run bus names come from each run's recorded start acceptance; a missing snapshot yields `null`. The cancellation entry separately records the bus name at staff selection in `replacementBusLabel`. Optional `replacementSelected: true` identifies a selected replacement even when the name is null for an older plan or unnamed bus. Staff only; the Pi and the iOS app do not request it. |
| `routes:removeAssignment` (mutation) | staff | `{ requestId, assignmentId, reason }` | `accepted`, or `refused` (`reason_required`, `not_found`, `already_removed`). |

A driver quick correction may include `expectedCurrentCheckInId`, equal to `correctsCheckInId`. The server compares it to the current record in the same mutation before appending a correction, and returns `correction_target_invalid` if the record changed. The optional field preserves older clients' existing correction ordering. The local `POST /api/roster-actions` requires this guard on every `correctAttendance` (quick undo and the full correction form name the record the driver reviewed; a missing guard is `400 BAD_INPUT` and nothing is queued), includes it in the immutable retry identity, refuses a locally changed target with `409 CORRECTION_CHANGED`, refuses a new request for a student whose earlier correction on that trip is still waiting to sync with `409 CORRECTION_PENDING` (its exact retry still gets the saved answer), and persists it with the queued command. The cloud field stays optional for older Pis. The cloud comparison is still authoritative when an offline cache cannot see a newer record. Deploy the backend guard before updating the driver UI/service; older servers do not enforce it.

Family trip receipts use an indexed page of immutable accepted-start roster rows for the exact approved assignment and student. They never reconstruct earlier membership from current approval; legacy trips without a captured roster and trips before that assignment joined are omitted. Pages follow newest accepted roster insertion first, which can differ from device capture chronology after delayed sync. A fresh assignment identity does not inherit an earlier assignment's history. An office stop change within an existing approval retains the assignment ID and its existing access. Subsequent accepted rosters capture the new stop. Earlier rosters retain their saved stop labels and membership. The school can review earlier records after a separate approval when the family needs help. Clients reset pagination on assignment changes and fence old replies.

Each receipt has `runId`, the version's `routeLabel`, captured `studentDisplayName` and `stopLabel`, run `state`, `rosterCapturedAtMs`, nullable `startedAtMs`/`endedAtMs` (device capture times where present, otherwise server times), and nullable `checkIn`. The record is the latest server-accepted correction, otherwise the original record, scoped to that exact assignment/run; its `source`, `recordedAtMs` and `receivedAtMs` stay distinct. Null means **no check-in recorded**, never absent, not on the bus, or a claim about current custody. Staff identities, reasons, seating and driver notes are excluded. Original and correction rows remain append-only; the family response exposes the current recorded outcome, while full correction history stays staff-only. These are historical facts with the enclosing `serverNowMs` read time; they are not live location or proof of present safety. Guardians still cannot submit a student check-in.

Deploy the receipt endpoint and indexes before enabling a family client that consumes them. Existing response shapes remain unchanged. Python mirrors the shared shape without adding a device request; Swift decodes the canonical fixture.

Office corrections use the existing append-only `staff_correction` record: the
original row, actor, source and event/receipt times remain intact; the new row
names the exact current record it corrects. A newer record refuses a stale
target rather than overwriting it. A reason of 1–200 trimmed characters is
required. The server assigns the correction time. For an active trip, a
replacement approval can target the student's existing record without changing
frozen roster labels or expected counts.

A completed-trip amendment requires an explicit `historicalAmendment: true`
and the exact current record for that run, student, and recorded assignment.
When a completed trip's current record used a different assignment, the
staff-only roster projects its ID as optional `amendmentAssignmentId`. The
captured roster identity and labels remain unchanged. Current staff can
amend after the assignment was revoked or moved, provided the run's version
is in that assignment's recorded route history.
This creates an audited `checkIn.amend` action and a new `staff_correction`
row containing optional `originalRecordedAtMs`, the original recorded time
within the same assignment. `recordedAtMs` is the amendment time. Existing
source values, family access checks and assignment-scoped history are
unchanged. A queued device correction cannot supersede a completed-trip
amendment, even if the bus clock was ahead. Scheduled and cancelled trips
cannot be amended; a completed trip without an attendance record cannot
acquire one through this command.

The office command has an 8–100 URL-safe character `requestId`, scoped to the
current staff actor and operation. Its exact run, assignment, target, status,
untrimmed reason and explicit amendment mode bind the identity. Accepted and
refused outcomes are receipted in the same transaction; changed payloads conflict. An exact retry
returns the original accepted record even after another correction or trip
end, without adding a row or audit event. Current staff access and the
applicable assignment scope are rechecked before returning any stored record.
The web form previews the resulting family status, requires confirmation, preserves a refused reason,
and locks an uncertain command for exact retry within the current page
session. It stores no sensitive draft persistently.

This is a new staff-only operation and typed fixture pair. Existing family,
Pi and iOS request/response fields and validators are unchanged; they continue
to consume the existing `CheckInRecord` format and latest-record reads. No
new field is required of an installed client. Staff history exposes original
and correction authors, sources, times and reasons.

**Historical expected roster.** Staff `runAttendance` uses the immutable
backend roster captured at first accepted start, and `recentRuns.assignedCount`
is that roster's size. Saved student/stop/seat/note labels and expected riders
survive assignment revocation and later enrollment. Attendance events outside
the roster remain visible but never increase `assignedCount`; their labels
are current fallbacks. `boardedCount` counts current `boarded` records with
latest corrections applied, including student claims, not verified physical
boarding or occupancy. No check-in source, capture time or receipt time is
rewritten. The Pi's operational roster continues using current assignments.
Both staff responses add optional `expectedRosterAvailable`: `true` for a
captured roster, `false` for legacy trips. Omitted on older servers means
unknown, too. Legacy queries remain `ready`; `runAttendance.students` contains
only students with recorded events, retaining sources, capture/receipt times,
corrections and run history. It does not reconstruct expected riders. An empty
legacy event list means no attendance records, not no expected riders.
`recentRuns.assignedCount` keeps its required numeric type: `0` when the marker
is `false` is a compatibility placeholder, not a known empty roster. Clients
must never show a denominator unless the marker is exactly `true`, regardless
of the numeric value. `boardedCount` keeps its event-based meaning. Legacy rows
do not block the list or hide new captured trips. Staff web validates the
optional marker as a boolean, labels unknown counts/rosters explicitly, and
shows event rows only when membership is unknown. Existing required keys and
types are unchanged. See docs/09 §6 for boundary and legacy behavior.

**Consumers of the availability marker.** These are staff-only Convex queries,
consumed by the TypeScript staff web views. The Python driver models in
`apps/device/src/itssb_device/roster_contracts.py` decode the separate device
roster/action HTTP responses, not these staff envelopes. Swift
`apps/ios/ITSSB/Enrollment/EnrollmentDTOs.swift` decodes family check-in and
assignment responses, not staff attendance/history. A search of both clients
found no decoder for either staff query. Their existing check-in record DTOs
are unchanged; no unused Python or Swift DTO is added.

**Offline driver actions.** The Pi persists each action with its `requestId` and `capturedAtMs` before sending, shows it as pending sync, and retries with the same identity until it receives a result. The backend rechecks authority when it accepts the action:
- **The grant:** it must belong to this device, must not be revoked, and must still be current when the action arrives: a capture time never overrides an expired or revoked grant (§6). Revocation time is not recorded, so a revoked grant can't prove it was valid at capture. `capturedAtMs` must also fall within the grant's validity (allowing 2 minutes of clock skew before its issue time), no more than 2 minutes in the future and no more than 24 hours old. An action that can't sync before its grant expires is `rejected`; staff record it instead.
- **The assignment:** it must be on a route the grant covers. Seat notes and removals use the assignment's current version. Attendance names one trip, so it uses that trip's version when the assignment belonged to it: its current version or one a route revision moved it from (§11, `routeMigrations:approveRevision`).
- **Attendance:** the action must have been captured on that device's run while it was going, between its start and end as captured on the bus (`startCapturedAtMs`, `endCapturedAtMs`; the same device clock), even if the end reached the server later, and even if a route revision moved the assignment after that trip. A child removed from the route since (by staff, the driver or a revision) is still recorded for a trip whose roster, frozen at its start, listed them; seat notes need a current assignment.
- **Corrections:** ordered by capture time. A queued correction captured before the correction that is current now is `superseded`; a newer one becomes current. Rows are never edited or deleted.

A rejected action is final, and the Pi shows it; a removal is not in effect until it is `accepted`. Request-level failures use §5: `400` (`INVALID_REQUEST`, `MALFORMED_JSON`, `UNSUPPORTED_SCHEMA_VERSION`), `401` `UNAUTHENTICATED`, `403` (`GRANT_NOT_AUTHORIZED`, `RUN_NOT_AUTHORIZED`), and `413` above 8 KiB.

**Not proved.** A check-in records that an account presented a valid challenge, or that staff recorded an action. It does not prove that a particular child boarded (docs/09 §7).

### 9.4 Driver delay and issue reports (implemented)

Types: `packages/contracts/src/runReports.ts`; fixtures `runReport.*.json`, `myRun.reportedDelay.json`; device `apps/device/src/itssb_device/run_reports.py`; backend `apps/backend/convex/runReports.ts`.

| Endpoint | Caller | Body | Result |
|---|---|---|---|
| `POST /device/v1/run-reports` | device + grant valid when made | `{ schemaVersion, requestId, driverOperatingGrant, runId, capturedAtMs, category, expectedDelayMinutes }`. `category` is `traffic`, `mechanical`, `weather`, `student_incident` or `other`; `expectedDelayMinutes` is a whole number from 1 to 120, or `null`. Any other key is dropped by the validator, so free text never reaches storage. | `200` `{ requestId, status, report, serverNowMs }` with `status` `accepted` or `already_recorded` (a retry; the stored `report`: `reportId`, `runId`, `category`, `expectedDelayMinutes`, `capturedAtMs`, `receivedAtMs`); or `{ status: "rejected", code, message }` with `code` `grant_not_authorized`, `run_not_authorized`, `capture_time_out_of_range` or `request_id_conflict`. |

The Pi saves the report in SQLite with its `requestId` and capture time before sending, resends the same bytes until the server answers, and shows it as sent only after `accepted` or `already_recorded`. The backend rechecks, for a report queued offline too: the device credential is the one presented and not revoked; the grant belongs to this device, is current on arrival, and `capturedAtMs` falls within its validity (2 minutes of skew before issue); the run is this device's, on one of the grant's routes, `active` or `completed`, and the report was made between its start and end as captured on the bus. A report made during the run that arrives after the run ended is accepted (families never see it: only an active run shows `reportedDelay`). `capturedAtMs` may be at most 2 minutes in the future and 24 hours old. The same `requestId` with different content is `request_id_conflict`. Every accepted and refused report is audited (`run.report`). Staff see reports with the driver's name on `checkIns:runAttendance` (`reports`, optional) and the newest one per device on `fleet:diagnostics` (`lastRunReport`, optional). Reports are deleted with the run's positions by the retention sweep, 30 days after the run ended (docs/11 §9). Request-level failures use §5, with `413` above 4 KiB.

### 9.3 Notifications (implemented)

Types live in `packages/contracts/src/notifications.ts`; fixtures are `myPreference.*`, `setPreferences.saved`, `registerDevice.registered`, and `myAlerts.*`. The account is always the signed-in caller, and an assignment is usable only through the same relationship check as `tracking:myRun`. The Pi never sends or reads any of these.

| Function | Args | Returns |
| --- | --- | --- |
| `notifications:myPreference` (query) | `{ assignmentId }` | `ready` with `preference` (`assignmentId`, `approachingEnabled`, `approachingMinutes`, optional `tripUpdatesEnabled`, `updatedAtMs` or `null` for defaults), or `access_unavailable`. Defaults: approaching off, 5 minutes; absent `tripUpdatesEnabled` means off. |
| `notifications:setPreferences` (mutation) | `{ requestId, assignmentId, approachingEnabled, approachingMinutes, tripUpdatesEnabled? }` | `saved` with the stored `preference`; `invalid` (non-UUID `requestId`, minutes not a whole number in `APPROACHING_MINUTES_MIN`–`MAX`, 1–30); or `access_unavailable`. A retry of any of the last 20 `requestId`s returns the stored row unchanged, so a delayed retry never reverses a newer choice. Omitting `tripUpdatesEnabled` preserves its current value, including when an older app saves an approaching choice. Per person and assignment: a guardian's choice never changes the student's. |
| `notifications:registerDevice` (mutation) | `{ installationId, apnsToken, environment: "sandbox" \| "production", permission: "authorized" \| "provisional" \| "denied" \| "not_determined" }` | `registered` with `pushEnabled` (a token and an allowing permission), `invalid` (non-UUID installation, non-hex token), or `access_unavailable`. `apnsToken` is `null` when the app has none. One installation has one current row; signing in as another account on the same installation stops the previous account's pushes. A token already active for another account's installation is refused (`invalid`), never taken over; the same account may move it to a new installation (a reinstall). Permission is recorded separately from preferences. |
| `notifications:myAlerts` (query) | `{}` | `ready` with up to 50 `alerts`, newest first, each `alertId`, `type: "approaching"`, `assignmentId`, `runId`, `stopLabel`, `createdAtMs`, `predictedArrivalAtMs`, `predictionGeneratedAtMs`; or `access_unavailable`. An optional `tripUpdates` array carries up to 50 newest operational facts, each `alertId`, `type: "trip_cancelled" \| "replacement_started"`, `assignmentId`, `runId`, `createdAtMs`, and optional affected-run `serviceDate`/`serviceTimezone` (absent for legacy runs without them). It is absent when empty and on older backends. Both lists omit assignments the caller can no longer track. |

Operational facts keep their accepted cancellation/start time in `createdAtMs`, including after delayed fanout. They carry no position, ETA, staff reason, device label, or claim of family receipt. They are separate from the estimate-only `alerts` list so older installed clients keep decoding the existing shape. New clients must treat them as historical and resolve current state through the exact assignment when opened. The native DTOs and Python mirror include the additions; the Pi does not consume them. Family interface consumption and the opt-in control are a separate client change; this API addition alone does not expose new inbox rows in existing apps.

Push payloads carry no student, stop, or route details: the Lock Screen text is generic and the payload holds only `itssb.type` (`approaching` or `trip_update`) and the opaque `itssb.assignmentId`. A tapped notification opens that assignment and fetches current state; it never shows the payload as current.

Provisional constants (docs/17 "Freshness and alert thresholds"): `ALERT_MAX_INPUT_AGE_MS = 30000` (an alert is created only from a position younger than this), `MAX_DELIVERY_ATTEMPTS = 5`, `TRIP_UPDATE_PUSH_TTL_MS = 1800000` (30 minutes after the accepted event, also restricted to its service date when claimed).

Private enrollment fields belong only in authenticated submissions and appropriately restricted storage. Treat a scanned link as untrusted input: allow expected scheme/host/path and a bounded token, then ask the backend to validate purpose, expiration, revocation, route, and account eligibility.

The shared trip challenge supports multiple legitimate students. Do not invalidate it globally after the first student scans it. Deduplicate the resulting check-in by student/run/phase. A scan result must identify its source as a student claim; staff-confirmed corrections remain distinguishable.

The final invitation domain and universal-link association are deployment decisions. `https://example.invalid/...` can be used in documentation and fixtures; it is not an operational enrollment service.

**Staff student directory.** `students:page` accepts optional `cursor` and `text` (2–100 characters when nonempty). Active staff access is required before any protected read or continuation. `ready` contains `students` (at most 25 existing `StudentSummary` records) and `nextCursor` (opaque string, or `null` when exhausted); denials use the existing `access_unavailable` envelope. Unfiltered pages use newest record creation first; indexed name searches use relevance order. A changed search starts a new cursor chain. Counts describe this page, never the school total. Legacy `students:list` and `students:search` stay unchanged. This new staff web ↔ backend endpoint is not consumed by Python device models or Swift DTOs; existing family/Pi response fields are unchanged.

**School student records.** The four new `students` endpoints above are staff web ↔ backend only. Types and fictional fixtures are in `packages/contracts/src/enrollment.ts` and `enrollmentFixtures.ts`. Python device models and Swift DTOs do not consume these staff APIs; no existing shared response is changed. Existing family/Pi clients keep their current decoders. Staff web fails closed when an older backend lacks these endpoints.

Both writes require active staff access before any read, including receipt replay. `requestId` is scoped to the acting staff account; exact raw details bind both accepted and refused commands. A retry returns the original result, even after the route changes or the assignment is revoked; it is a submission receipt, not current authorization. Changed details under the same identity return `request_id_conflict`. Other refusals are `invalid_details`, `not_found`, `route_changed`, `stop_not_eligible`, and `already_assigned`. The submitted `routeVersionId` must still be the route's current version; the stop must belong to it. No partial child record survives a refusal. A currently approved assignment on the same route version is refused rather than silently moved. The actor and server time are audited without names or addresses in audit detail.

No user, guardian link or attendance event is created by these writes. Staff creates a guardian invitation from the resulting card; redemption and approval keep their existing independent access checks. Adding a child after a trip starts never changes its immutable expected roster. Staff commands and their exact retry details survive section navigation within the mounted staff session; a browser reload or leaving that surface drops local command ownership, so staff should check the list before beginning another creation. This does not claim a verified student account or a future account-claim workflow.

## 10. Compatibility and contract verification

Maintain saved fixtures for every major result and error. Python serialization, backend validators, and Swift decoding should consume the same fixtures. Include null GPS, stale timestamps, duplicate events, partial batch failures, no active run, revoked access, and completed-trip notification taps.

Add optional fields compatibly where possible. Do not silently rename a field, change milliseconds to seconds, or change an existing enum's meaning. Use a new version and explicit rollout when a breaking change is required. A server receiving an unsupported version must return a useful error rather than guessing.

Pin the contract revision in each release. All state-changing commands carry stable request identities, and every operation documents whether it is accepted, queued, or still uncertain. That is the basis of reliable recovery across the Pi, backend, and Swift app.

## 11. Staff console

The staff web calls these Convex functions. The Pi and the iOS app never call them. New route-review comparison fields and optional approval reasons are mirrored in device types and Swift DTOs for contract consistency, without exposing staff data in family or driver clients. TypeScript types live in `packages/contracts/src/staff.ts`. Every function resolves the caller from the authenticated identity and requires active `staff` access on the server. A non-staff or deactivated caller gets `access_unavailable` (`unauthenticated` or `not_permitted`, the same envelope as §8) before anything is read. Every envelope carries `schemaVersion` and `serverNowMs`.

| Function | Args | Returns |
| --- | --- | --- |
| `routes:list` (query) | `{}` | `ready` with `routes` (`routeId`, `label`, `direction: "to_school" \| "from_school"`, `currentVersion` or `null`: `routeVersionId`, `versionNumber`, `approvedAtMs`, `approvedByName`, `effectiveFromMs`, `stopCount`). |
| `routes:page` (query) | `{ text?, cursor? }` | Staff-only `ready` with the same route summaries and `nextCursor` (opaque, `null` at end). An unsearched list is ordered by label. A search uses the indexed route name and returns the closest matches first. A nonempty label within the input length limit that the full-text index cannot search is looked up exactly by label. Cursors belong to the same search. Invalid searches return `refused`; denied callers receive no route rows. |
| `routes:pageDrafts` (query) | `{ status, cursor? }` | Staff-only `ready` with draft summaries for the selected `submitted`, `approved` or `rejected` status, newest submission first, and opaque `nextCursor` (`null` at end). Each page rechecks staff access. |
| `routes:listDrafts` (query) | `{}` | `ready` with `drafts`: waiting drafts first, then recent decisions. Each has `draftId`, `routeId` (null for a new route), `label`, `direction`, `status: "submitted" \| "approved" \| "rejected"`, `submittedAtMs`, `pointCount`, `stopCount`, `reviewedAtMs`, `reviewerName`, `decisionReason`, `approvedVersionId`. |
| `routes:getDraft` (query) | `{ draftId }` | `ready` with the draft summary plus `path`, ordered `stops` (`sequence`, `label`, `latitude`, `longitude`, `instructions`), `gapBeforeIndexes` (indexes into `path` of points recorded after a GPS loss; the segment ending at each is not measured travel; empty when none or unknown) and `checks`; optional `currentApprovedVersion` (older servers omit it; null when none) carries `routeVersionId`, `label`, nullable `versionNumber` and `approvedAtMs`, `path`, and ordered `stops` with the same fields (a null sequence explicitly means legacy order is unknown). This is the route's current approved geometry, never a reconstruction of an active run. Or `not_found`. |
| `routes:approveDraft` (mutation) | `{ draftId, reason? }` | `approved` with `routeId`, `routeVersionId`, `versionNumber`; or `refused` with a `code` and `message`. A revision with enrolled children must use `routeMigrations:approveRevision`. An already approved migration returns `already_decided` through this entry point. |
| `routeMigrations:plan` (query) | `{ draftId }` | For a submitted revision of a route with enrolled children: `ready` with `routeId`, `routeLabel`, `currentVersionId`, `currentVersionNumber`, `stops` (each current stop that has approved assignments: `stopId`, `label`, `sequence`, its `students` (`assignmentId`, `studentDisplayName`) and a `suggestedSequence`: the revision stop with the same name, else the nearest within 75 m, else `null`), `newStops` (`sequence`, `label`), `activeRunId` (a trip running on the current version, else `null`) and `shiftsNamingCurrentVersion` (current, unrevoked driver shifts that name the current version; they cannot start the new one until the office approves new shifts). Otherwise `not_applicable` with `reason`: `not_found`, `already_decided`, `not_a_revision` or `no_assignments`. Names only; no addresses or guardians. |
| `routeMigrations:approveRevision` (mutation) | `{ draftId, stopMapping: [{ stopId, toSequence \| null }], reviewedAssignmentIds, reviewedAssignmentStops?, removalReason?, reviewReason? }` | One transaction: creates the immutable new version and its stops like `approveDraft`, keeping an optional `reviewReason` on the draft as its approval explanation, then for every approved assignment on the current version either moves it in place to the chosen revision stop (same `assignmentId`, approval, seat and note; new `routeVersionId`, `stopId`) or, for `toSequence: null`, removes it from the route with `removalReason` (1 to 300 characters, required then). Each change is logged immutably in `assignmentMigrations` (from version and stop, to stop or removed, who, when) and audited (`assignment.migrate`, `assignment.remove`). Returns `approved` with `routeId`, `routeVersionId`, `versionNumber`, `moved`, `removed` (a retry matching the saved assignments, stop decisions and applicable reasons returns the same approval). An already approved draft with different decisions returns `already_decided`. New approvals require `reviewedAssignmentStops` (`[{ assignmentId, stopId }]`) to match the children at each stop. An earlier client must reload an unapproved draft before submitting. Matching retries of previously accepted approvals may omit this field. `refused` codes: the review codes plus `assignment_mapping_required` (not exactly one valid decision for every enrolled stop, or the enrolled children differ from `reviewedAssignmentIds`, the plan's children), `route_trip_active` (a trip is running on the current version; it keeps its version, so approve after it ends), `not_a_revision`. Because assignments keep their IDs, family history (`checkIns:receiptsForAssignment` includes trips on every version the assignment was moved from, each under its own route label), alert preferences and app selections continue, and attendance queued on the bus for a trip run before the revision is still accepted for that trip (§9.2). Driver shifts are never extended. Use the scheduling command for a future school service date. |
| `routeMigrations:scheduledRevision` (query) | `{ draftId }` | `ready` with the current school's `serviceTimezone` or null and the latest saved `schedule` or null. A schedule has `scheduleId`, `draftId`, `effectiveServiceDate` (school-local date), `serviceTimezone` (the zone reviewed), `effectiveAtMs` (the earliest activation time), `state` (`scheduled \| waiting_for_trip \| needs_review \| applied \| cancelled`), optional `reviewMessage` and `appliedVersionId`. |
| `routeMigrations:scheduleRevision` (mutation) | `{ draftId, requestId, currentVersionId, effectiveServiceDate, serviceTimezone, stopMapping, reviewedAssignmentStops, removalReason?, reviewReason? }` | `ok` with the saved schedule and school time zone, or `refused` with code and message. One pending schedule per route. The effective date starts at the first instant of the selected future school day. A matching retry returns the same schedule's current state, even after activation or cancellation. A changed request with the same ID is refused. A running trip or a pending authorized replacement delays activation. An unstarted replacement stops delaying activation when its cancellation or original service day is outside the existing start upload window (six hours). Only the planned bus can start the reserved old version. If the reviewed version, assignment stops, school time zone or staff access changes, the schedule needs a fresh review and the current route remains in use. At activation, assignment and route version updates are atomic. A new start checks for a due schedule before accepting an old version. |
| `routeMigrations:cancelScheduledRevision` (mutation) | `{ scheduleId }` | `ok` with the cancelled schedule, also on exact retry, or `refused` if the schedule has already applied or cannot be found. Cancelling leaves the draft available for a new review. |
| `routes:rejectDraft` (mutation) | `{ draftId, reason }` | `rejected`, or `refused`. |
| `fleet:listDevices` (query) | `{}` | `ready` with `devices` (`deviceId`, `label`, `busLabel`, `revoked`, `activeRun` or `null`: `runId`, `routeLabel`, `startedAtMs`, optional `startShift` (`expiresAtMs`, `withdrawn`, optional `endableUntilMs`: the last moment the driver can still end this trip on the bus under narrow completion, §6, present only while the device, delivery and driver checks of the end request would pass) for the grant that started the run; and `lastContactAtMs`). `startShift` lets the office see a trip that outlived its driver shift; absent for runs started before grants were recorded. No credential or hash is ever returned. At most 500 devices (`STAFF_SNAPSHOT_LIMIT`), so a list of 500 may be incomplete: kept for staff pages already open and for bus choice lists; the device page reads `fleet:pageDevices`. |
| `fleet:pageDevices` (query) | `{ cursor?, text?, field?: "label" \| "busLabel" }` | `ready` with `devices` (the `fleet:listDevices` fields) and `nextCursor` (continues the same listing; `null` on its last page). Without `text`, every device in device-name order, 25 a page (`STAFF_INVENTORY_PAGE_SIZE`). With `text`, the devices whose device name (default) or bus name (`field: "busLabel"`) matches, closest match first; a match is any search word starting a word of the name. A page is never a total. A search the server cannot run answers `refused` (`invalid_search`, with a `message`), never an error: no letters or digits, more than 16 terms (runs of letters and digits, `MAX_INVENTORY_SEARCH_TERMS`, the search index limit) or more than 80 characters after trimming. Retrying the same search is not the fix. |
| `fleet:setBusLabel` (mutation) | `{ deviceId, busLabel }` | `ok`, or `refused` (`not_found`, or `invalid_label` for 0 or over 40 characters after trimming). |
| `fleet:revokeDevice` (mutation) | `{ deviceId }` | `ok` (idempotent), or `refused` (`not_found`). |
| `fleet:listDrivers` (query) | `{}` | `ready` with `drivers` (`userId`, `displayName`). At most 500 drivers; kept for staff pages already open. |
| `fleet:pageDrivers` (query) | `{ cursor?, text? }` | `ready` with `drivers` and `nextCursor`, paged and searched by name like `fleet:pageDevices` (including `refused`). Each driver has `userId`, `displayName` and `currentGrants`: `grants` (the `driverGrants:listForStaff` grant fields with bounded route names and `moreRouteVersions` as in `driverGrants:forDriver`, soonest expiry first, at most 3) and `complete` (false when the driver has more current grants than the row lists, or more recently expired grants than one check covers). They come from the same bounded lookup scoped to that driver as `driverGrants:forDriver`, so only `complete` with no grants means the driver has none. |
| `fleet:provisionDevice` (action) | `{ label, busLabel? }` | `issued` with `deviceId` and `deviceSecret` (shown once; only its SHA-256 is stored), or `refused` (`invalid_label`: device name 1 to 80 characters, bus name at most 40). |
| `fleet:rotateDeviceCredential` (action) | `{ deviceId }` | `issued` with `deviceId` and a new `deviceSecret`; the old secret stops working at once and the device keeps its identity and runs. Or `refused` (`not_found`, `revoked`: a revoked device is never revived). |
| `fleet:diagnostics` (query) | `{}` | `ready` with `deployment` (`release`, `environment` from the `ITSSB_RELEASE`/`ITSSB_ENVIRONMENT` deployment variables or `null`, `contractSchemaVersion`), `retention` (`rawGpsDays`, `lastSweepAtMs`, `lastSweepDeleted`), and `devices` (`deviceId`, `label`, `busLabel`, `revoked`, `activeRunId`, `lastContactAtMs` from the latest heartbeat or position receipt, `softwareVersion`, `pendingCount`, `oldestPendingCapturedAtMs` from the heartbeat, `lastRun`, and `metrics`: `null` when the latest heartbeat had no measurements, otherwise `receivedAtMs` of the report they came from plus the §7 measurement fields, each `null` when the device cannot measure it), and `notifications`: `oldestWaitingCreatedAtMs` (oldest `pending` or `retryable_failure` push job by creation, read directly from a (state, creation time) index so it is never limited by the scan cap; or `null`), `waitingCount`, `windowMs` (24 h), `countsByState` (jobs created in the window, by current state) and `truncated` (a scan hit its 2000-row cap: `waitingCount` and `countsByState` are lower bounds; the oldest age is exact). No positions, addresses, users or credentials. |
| `fleet:listMaintenance` (query) | `{}` | `ready` with upcoming, uncancelled `windows` (`windowId`, `deviceId`, `deviceLabel`, `startsAtMs`, `endsAtMs`, `reason`, `scheduledByName`). |
| `fleet:scheduleMaintenance` (mutation) | `{ deviceId, startsAtMs, endsAtMs, reason }` | `ok`, or `refused` (`device_unavailable`, `reason_required`, `invalid_window`: not in the past, ends after it starts, at most 12 h; `overlaps`; `device_busy`: starts now on a bus with an active run). |
| `fleet:cancelMaintenance` (mutation) | `{ windowId }` | `ok`, or `refused` (`not_found`). |
| `runOps:cancelRun` (mutation) | `{ runId, reason }` | `ok`: the run becomes `cancelled` with `endedAtMs`, `cancelledAtMs`, who, and the reason (1 to 200 characters); its positions are no longer accepted. Or `refused` (`reason_required`, `not_found`, `not_active`). |
| `runOps:replaceDevice` (mutation) | `{ runId, replacementDeviceId, reason }` | `ok`: cancels the run and records the selected bus as a replacement plan; it does not establish driver acknowledgment, installed route/grant, GPS readiness or departure. The UI calls this Arrange replacement; that bus's next normal start of the same route version on the same service date is linked (`replacesRunId` on it, `replacedByRunId` on the cancelled run). Or `refused` (`reason_required`, `not_found`, `not_active`, `device_unavailable`, `same_device`, `device_busy`). |
| `calendar:listDays` (query) | `{}` | `ready` with `days` (`serviceDate`, `timezone`, `status: "no_service" \| "late_start"`, `lateStartMinutes`, `notice`, `setByName`, `setAtMs`), from 30 days ago on, and optional `serviceTimezone` (named school IANA zone, `null` until explicitly configured; absent on older backends). |
| `calendar:setServiceTimezone` (mutation) | `{ timezone }` | `ok` after authorized staff configure the named IANA service zone for this deployment's single school. Or `refused` (`invalid_timezone`, including numeric offsets). Existing exceptions are never rewritten. |
| `calendar:setDay` (mutation) | `{ serviceDate, timezone, status, lateStartMinutes?, notice }` | `ok` (one entry per date, replacing an earlier one only in the same configured school zone), or `refused` (`invalid_date`, `invalid_timezone`, `past_date`, `notice_required`, `invalid_delay`: late start 1 to 240 whole minutes). |
| `calendar:removeDay` (mutation) | `{ serviceDate }` | `ok`, or `refused` (`not_found`, `past_date`). |
| `fleet:addDriver` (mutation) | `{ displayName }` | `created` with `userId`: a driver person with no app sign-in (an unlinked placeholder identity, `unlinked:<userId>`). Or `refused` (`invalid_name`: 1 to 80 characters after trimming). |
| `driverGrants:issueForDriver` (action) | `{ driverUserId, deviceId, routeVersionIds, ttlMs }` | `issued` with `grantId`, `grant` (shown once; only its SHA-256 is stored), `expiresAtMs`, `driverUserId`, `driverName`, `deviceId` and `routeVersions` (`routeVersionId`, `label`): what the Pi's drivers file needs. Or `refused`: `driver_not_found`, `device_unavailable` (unknown or revoked), `route_version_unavailable` (none, over 20, or one not approved for new runs: superseded, never approved, or not a route version), `invalid_ttl` (over 0 and at most 16 h, `MAX_GRANT_TTL_MS`). Refusals are audited. |
| `driverGrants:listForStaff` (query) | `{}` | `ready` with active `grants` (not revoked, not expired: `grantId`, `driverUserId`, `deviceId`, `deviceLabel`, `routeVersions`, `issuedAtMs`, `expiresAtMs`, `issuedByName`), never a secret or hash; and the `routeVersions` a grant may name (`routeVersionId`, `label`, `versionNumber`). An expired, unrevoked grant that may still end the active trip it started (narrow completion, §6) is listed too, with optional `finishingTrip` (`runId`, `routeLabel`, `endableUntilMs`), so staff can revoke it. At most 500 current grants fleet-wide, so a grant missing from this list proves nothing about a driver; kept for staff pages already open. |
| `driverGrants:forDriver` (query) | `{ driverUserId, cursor? }` | `ready` with `driver` (`userId`, `displayName`), `grants`, `nextCursor` and `finishingComplete`: that driver's current grants (not revoked, not expired), latest expiry first, 25 a page, read through an index scoped to the driver so no fleet-wide limit can hide one. The first page also lists the driver's expired grants that can still end their trip (`finishingTrip`), with the same checks as `driverGrants:listForStaff`. That check reads at most the driver's 20 most recently expired grants (`FINISHING_CHECK_LIMIT`), never every running trip, and runs for every page: past the bound, `finishingComplete` is false on every page and a grant that can still end its trip may be missing. The driver has no current grant exactly when the first page is empty, `nextCursor` is `null` and `finishingComplete` is true. Route names are bounded because each route version document carries its recorded path: a grant lists at most 5 names here and 2 in a `fleet:pageDrivers` row, a request reads at most 40 route versions (`ROUTE_LABEL_BUDGET`), and optional `moreRouteVersions` counts the names a grant has beyond those listed. Finishing trips' route names are read before any grant's, so they are dropped last; a trip name that still isn't read has `routeLabel: null` with `routeLabelOmitted: true` ("route name not loaded"), never a blank or "Unknown route". Or `not_found` when the ID is not a driver. |
| `driverGrants:routeChoices` (query) | `{}` | `ready` with `routeVersions` (as in `driverGrants:listForStaff`) and `complete` (false when the server listed only its first 500 routes or its first 500 versions made before route review). |
| `driverGrants:revokeForStaff` (mutation) | `{ grantId }` | `ok` (idempotent; the next trip event with it is refused, including ending a run it started), or `refused` (`not_found`). |
| `staffAccess:list` (query) | `{}` | `ready` with all staff `members`: `userId`, `displayName`, `access: active | inactive`, `capability: all_staff_operations`, `isCurrentUser`, and `lastChange` (or `null`): `access`, `actorName`, `atMs`, `reason`, `source: staff_web`. No sign-in identifiers or invented last-use time. |
| `staffAccess:set` (mutation) | `{ requestId, userId, access, reason, confirmationName }` | `ok`, or `refused`: `invalid_request`, `request_id_conflict`, `not_found`, `reason_required`, `confirmation_required`, `last_active_staff`, `already_in_state`. Reason is 1–200 trimmed characters; confirmation must exactly match the current staff name. |
| `staffInvitations:create` (action) | `{ displayName, ttlMs }` | `created` with `invitationId`, `token` (shown once; only its hash is stored, purpose `staff_invitation`, single use) and `expiresAtMs`. Or `refused` (`invalid_name`, `invalid_ttl`: 1 hour to 7 days). |
| `staffInvitations:list` (query) | `{}` | `ready` with `invitations` (`invitationId`, `displayName`, `issuedAtMs`, `issuedByName`, `expiresAtMs`, `revoked`, `usedAtMs`): at most 100, so kept for staff pages already open. |
| `staffInvitations:page` (query) | `{ cursor?, text? }` | `ready` with `invitations` (as `staffInvitations:list`) and `nextCursor`: newest first, 25 a page, or with `text` those whose name matches, closest match first. `refused` (`invalid_search`) for a search the server cannot run, as `fleet:pageDevices`. |
| `staffInvitations:revoke` (mutation) | `{ invitationId }` | `ok` (idempotent), or `refused` (`not_found`, including any other kind of code). |

Approval's optional reason is trimmed, must contain 1–300 characters when supplied, and is saved in the existing `decisionReason` with the reviewer and review time. A replay of an approved draft returns its original version without replacing its reason. Older clients may omit the note; new staff UI requires it when recording warnings need review. Drafts and approved versions remain immutable, existing assignment-migration guards remain enforced, and runs retain their pinned version. Canonical fictional comparison: `routeReview.comparison.json`. Staff-only mirrors: `route_review_contracts.py` and `RouteReviewDTOs.swift`.

**School service configuration and legacy entries.** This deployment has one school, matching the staff authorization scope; the server fixes the settings scope internally and never accepts a school ID from a client. Staff explicitly configure `serviceTimezone` through `calendar:setServiceTimezone`; no browser zone or legacy record is used as a default. `calendar:setDay` retains its existing arguments for older clients, but refuses with `invalid_timezone` until the school zone is configured and whenever the supplied zone differs from it. New rows always use the persisted zone. All routes receive these school-wide exceptions. This is an exception list, not a verified recurring schedule.

Changing school settings never changes existing rows or their family visibility. A row recorded in another zone remains readable in that original zone and cannot be overwritten in the school zone: staff must explicitly remove it and create a replacement. Past-day checks still use both the supplied and recorded zones; past announcements cannot be edited or removed. The staff UI labels retained zones and previews the exact family title, notice text and affected date/zone before saving. Families see current-day notices when opening or refreshing the app; saving an exception does not queue a push notification. Use the school's usual channel for proactive delivery. Existing iOS builds continue decoding responses, including the optional family `timezone` field they may ignore.

**Staff access lifecycle.** V1 has one organization; every active staff account has the same administrative capability. `users.staffAccessActive` is optional internal state: absent means active for existing accounts. Deactivation preserves identity, prior audit records, student assignments and guardian links. Every staff query, mutation and action rechecks this state before protected reads, writes or accepted receipt replay, including the staff-wide `runs:live` grant; separately approved family relationships continue to apply. Invitation revocation prevents future redemption only and never deactivates an account that already joined.

`staffAccess:set` checks authentication before receipts. An actor's `requestId` (1–128 characters) binds the exact target, desired access, reason and confirmation. A retry returns its original terminal result/time without changing access or appending another allowed audit row; changed content is `request_id_conflict`. Valid bounded commands retain refusal receipts too. A serializable indexed read of all staff and the write occur in one mutation: removal requires another active staff account with a linked identity, so competing removals cannot remove the last usable administrator. Applied changes append `staffAccess.deactivate` / `staffAccess.reactivate` with actor, target, server time, reason and `staff_web` source; signed-in denials are audited too.

**Paged inventories.** `fleet:pageDevices`, `fleet:pageDrivers`, `driverGrants:forDriver`, `driverGrants:routeChoices`, `enrollment:invitationScopes`, `enrollment:pageInvitations` and `staffInvitations:page` are staff web ↔ backend only, with types in `packages/contracts/src/staffInventory.ts`; the Pi, the iOS app and the driver screen do not call them. They add indexes (`devices.by_label`, `devices.search_label`, `devices.search_bus_label`, `users.by_role_display_name`, `users.search_display_name`, `driverGrants.by_driver_revoked_expires`, `scopedTokens.by_route_issued`, `scopedTokens.by_student_issued`, `scopedTokens.search_display_name`, `routes.search_label`, `routes.by_current_version`, `assignments.by_student_status`, `guardianLinks.by_student_status`, `students.by_display_name`) and leave every existing response shape unchanged. Deploy them before the staff web build that reads them: against an older backend that build shows a load failure, never a shorter list.

**Compatibility and boundaries.** The new directory and lifecycle endpoints are staff web ↔ backend only, with canonical TypeScript fixtures in `staffAccessFixtures.ts`. No existing wire field changes. Python device models (`apps/device/src/itssb_device/models.py`) and Swift DTOs (`apps/ios/ITSSB/Models/` and `Enrollment/`) do not consume these endpoints; neither they nor the driver UI require changes. Existing installed clients keep their existing response shapes. New staff web fails closed if an older backend lacks the endpoints. WEB-18 entry/destination routing is unchanged.

For a signed-in caller, every change writes an audit row: `allowed` when applied, `denied` when the caller is not staff. The credential actions also record their refusals as `denied`. Families see today's calendar notice and a cancelled or completed run through `tracking:myRun` (§8: `serviceNotice`, `endedRun`), never the staff reason.

**Joining as staff.** `staffInvitations:redeem` (mutation, `{ token }`) is called by the person invited, from the family website, not by staff. It needs a signed-in identity (`access_unavailable` `unauthenticated` otherwise) that is not linked to any account, and creates a `staff` account linked to it with the invitation's name: `joined` with `displayName`. A retry by the same person answers `joined` again only while their staff access is active. A deactivated account gets `access_unavailable` (`not_permitted`) even for an accepted invitation receipt or a new invitation; only `staffAccess:set` can restore access. Refusals: `already_linked` (this sign-in already has an account; the code is not used up), `identity_unverified` (the identity provider says the email is unverified), and `invalid_code` for unknown, malformed, expired, used, revoked and other-purpose codes alike. A staff invitation is never accepted as an enrollment, guardian or check-in code (`wrong_purpose`). Every attempt is audited with the identity as actor. The first staff account on a deployment comes from the internal `users:bootstrapStaff` (backend README).

**Checks.** `checks` entries have a `code`, a `severity` (`blocking` or `warning`) and a `message`.
- Blocking, which prevents approval: `too_few_points` (under 2), `too_many_points` (over 2000, `MAX_ROUTE_PATH_POINTS`), `invalid_coordinate`, `no_stops`.
- Warnings, which the reviewer decides on: `path_gap` (consecutive points over 100 m apart, `ROUTE_GAP_WARNING_M`; maps draw straight lines between points, so a longer gap cuts across blocks), `stop_off_path` (a stop over 150 m from every path point) and `gap_in_recording` (the Pi lost GPS while recording, with the count; the line across each loss is drawn dashed and is not measured travel, however short).

**Approval and version pinning.**
- Approval copies the draft into a new immutable `routeVersions` row and its ordered `stops`, and sets `routes.currentVersionId`.
- A new run pins `routes.currentVersionId` at creation (`approvedVersionForNewRun` in `apps/backend/convex/lib/routeVersions.ts`). A run already started keeps its version, and approved versions are never edited.
- A superseded version must not start a new run, even if an older driver grant names it. `startRun` (§6) checks `isApprovedForNewRuns`, also in `lib/routeVersions.ts`, and answers a superseded version with the existing `403 GRANT_NOT_AUTHORIZED`. Versions created before route review existed stay allowed.
- Approving an approved draft returns the same version.
- Refusal codes:
  - `not_found`
  - `already_decided`
  - `blocking_checks`
  - `route_has_assignments`: approved assignments still point at the current version, and moving them to a new version (enrollment) does not exist yet. Approving would leave those families seeing no trip while the bus runs.
  - `direction_mismatch`: a revision whose direction differs from its route's.
  - `reason_required`: a rejection without a reason.

**Audit.** Each allowed staff mutation appends an `auditLog` row. Mutations return typed results instead of throwing, so a denied attempt by a signed-in person is recorded too.

Route drafts are created only by the driver upload path (`POST /device/v1/route-drafts`, §7.1) and the internal `routes:recordDraft` used by tests and tools; there is no public create-draft.

## Sources

- [Convex HTTP action routing and body validation](https://docs.convex.dev/functions/http-actions)
- [Convex Swift client](https://docs.convex.dev/client/swift/overview)
- [Swift and Convex numerical conversion](https://docs.convex.dev/client/swift/data-types)
- [Convex authentication inside functions](https://docs.convex.dev/auth/functions-auth)

All endpoint names, example data, response variants, limits, and field choices are proposed I.T.S.S.B. contract decisions.

### Published school transport contact

`schoolContact:get` is available to any verified sign-in in this single-school deployment, including an applicant without an approved user row. It returns a ready envelope with `contact: null` when the school has not published a contact. Otherwise `contact` contains `officeName`, `phone`, `email`, and `hours`; the last three are nullable. It never returns request, student, or staff identity data. An unsigned caller receives `access_unavailable`. The optional `readKey` separates fresh subscriptions after reconnect and does not change the answer or authorize access.

Only active staff can call `schoolContact:save` and `schoolContact:clear`. Saving takes the four fields as strings, trims them, and requires an office name and at least one valid phone or email. Blank optional fields are stored as null. Publish only institutional contact details intended for signed-in families. Updating or removing this setting leaves enrollment, sign-in and retained school records alone.
