#!/usr/bin/env bash
# Captures one simulator screenshot per tracking screen state, using the
# fictional DEBUG scenarios (`-ITSSBScenario <name>`). No backend, no network
# beyond Apple map tiles. Output: one PNG per state and appearance (light, dark)
# in $1 (default build/screenshots).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-build/screenshots}"
mkdir -p "$OUT"
CHECK_DIR="$(mktemp -d)"
trap 'rm -f "$CHECK_DIR/check-screenshot"; rmdir "$CHECK_DIR"' EXIT
xcrun swiftc scripts/check-screenshot.swift -o "$CHECK_DIR/check-screenshot"

UDID="${ITSSB_SIMULATOR_UDID:-$(xcrun simctl list devices available -j | python3 -I -c '
import json, sys
d = json.load(sys.stdin)["devices"]
ios = sorted((k for k in d if "iOS" in k), reverse=True)
print(next((x["udid"] for k in ios for x in d[k] if x["name"].startswith("iPhone")), ""))
')}"
[ -n "$UDID" ] || { echo "No available iPhone simulator." >&2; exit 1; }
echo "Simulator: $UDID"

xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b
xcrun simctl status_bar "$UDID" override --time 9:41 --batteryState charged --batteryLevel 100 \
  --cellularBars 4 --wifiBars 3

xcodebuild build -project ITSSB.xcodeproj -scheme ITSSB -configuration Debug \
  -destination "platform=iOS Simulator,id=$UDID" -derivedDataPath build/DerivedData \
  CODE_SIGNING_ALLOWED=NO CLERK_PUBLISHABLE_KEY='' -quiet
APP="build/DerivedData/Build/Products/Debug-iphonesimulator/ITSSB.app"
BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")"
xcrun simctl install "$UDID" "$APP"

# ITSSB_SCREENSHOT_FILTER (a substring of the name) and ITSSB_APPEARANCES
# ("light dark" by default) limit a rerun to some screens.
shoot() { # name, then launch arguments
  local name="$1"; shift
  [[ "$name" == *"${ITSSB_SCREENSHOT_FILTER:-}"* ]] || return 0
  xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
  xcrun simctl launch "$UDID" "$BUNDLE_ID" "$@" >/dev/null
  sleep "${ITSSB_SCREENSHOT_WAIT:-8}" # let map tiles load
  # A busy simulator can present a blank frame after launch returns. Keep the
  # same launch running and require visible content before accepting the shot.
  local frame="$OUT/$name-$APPEARANCE.png"
  local deadline=$((SECONDS + ${ITSSB_SCREENSHOT_READY_WAIT:-20}))
  local problem
  while true; do
    xcrun simctl io "$UDID" screenshot "$frame" >/dev/null
    if problem=$("$CHECK_DIR/check-screenshot" "$frame" 2>&1); then
      echo "  $name ($APPEARANCE)"
      return 0
    fi
    if (( SECONDS >= deadline )); then
      printf '%s\n' "$problem" >&2
      return 1
    fi
    sleep 1
  done
}

for APPEARANCE in ${ITSSB_APPEARANCES:-light dark}; do
  xcrun simctl ui "$UDID" appearance "$APPEARANCE"
  for scenario in live eta atStop atStopStale atStopOffline atStopNoFix passed aging stale awaitingPosition gpsUnavailable noActiveRun guardians loading \
                  cancelled replacementPending completed noService lateStart \
                  accessUnavailable accessDenied sessionExpired failed; do
    shoot "$scenario" -ITSSBScenario "$scenario"
  done
  shoot firstUseDeniedLargeText -ITSSBScenario accessDenied -ITSSBEnrollmentVariant empty -ITSSBSheet large \
    -UIPreferredContentSizeCategoryName UICTContentSizeCategoryAccessibilityXXXL
  shoot firstUsePending -ITSSBScenario accessUnavailable -ITSSBEnrollmentVariant normal -ITSSBSheet large
  shoot firstUseOffline -ITSSBScenario accessUnavailable -ITSSBEnrollmentVariant offline -ITSSBSheet large
  shoot schoolInvitationSignIn -ITSSBAuthScenario email \
    -ITSSBTestInvitation 'https://example.invalid/join?token=DEMX-7K2M-9QXR-4TVW-8ZPN'
  shoot schoolRouteInvitation -ITSSBEnrollmentScreen home \
    -ITSSBTestInvitation 'https://example.invalid/join?token=DEMX-7K2M-9QXR-4TVW-8ZPN'
  shoot schoolGuardianInvitation -ITSSBEnrollmentScreen home \
    -ITSSBTestInvitation 'https://example.invalid/link?token=MMMM-NNNN-PPPP-QQQQ-RRRR'
  shoot firstUseLargeText -ITSSBScenario accessUnavailable -ITSSBEnrollmentVariant empty -ITSSBSheet large \
    -UIPreferredContentSizeCategoryName UICTContentSizeCategoryAccessibilityXXXL
  for scenario in guardiansCancelled guardiansReplacementPending guardiansCompleted guardiansNoService \
                  guardiansLateStart guardiansNoFix guardiansOffline guardiansExpiring guardiansEta; do
    shoot "$scenario" -ITSSBScenario "$scenario" -ITSSBSheet large
  done
  # The smallest sheet must still show the status and its age (docs/18 §Layout).
  for scenario in live atStop atStopStale passed aging stale gpsUnavailable noActiveRun guardians; do
    shoot "$scenario-collapsed" -ITSSBScenario "$scenario" -ITSSBSheet collapsed
  done
  shoot guardians-large -ITSSBScenario guardians -ITSSBSheet large
  for stop in collapsed large; do
    shoot "guardians-largeText-$stop" -ITSSBScenario guardians -ITSSBSheet "$stop" \
      -UIPreferredContentSizeCategoryName UICTContentSizeCategoryAccessibilityXXXL
  done
  shoot live-large -ITSSBScenario eta -ITSSBSheet large
  shoot school-family-labels -ITSSBScenario sameNameChildren -ITSSBSheet large
  # Compare the same facts at every height, including warnings and no active trip.
  for stop in collapsed medium large; do
    for scenario in eta stale noActiveRun gpsUnavailable; do
      shoot "trackFit-$scenario-$stop" -ITSSBScenario "$scenario" -ITSSBSheet "$stop"
    done
  done
  shoot trackFit-offRoute-large -ITSSBScenario offRoute -ITSSBSheet large
  xcrun simctl ui "$UDID" content_size accessibility-extra-extra-extra-large
  for stop in collapsed medium large; do
    shoot "trackFit-largeText-$stop" -ITSSBScenario eta -ITSSBSheet "$stop"
  done
  xcrun simctl ui "$UDID" content_size large

  # Read-only family receipts: current source/correction, history and recovery states.
  shoot receipts-guardian -ITSSBScenario guardians -ITSSBSheet large -ITSSBEnrollmentVariant receiptsCorrected
  shoot receipts-current -ITSSBScenario eta -ITSSBSheet large -ITSSBEnrollmentVariant receipts
  shoot receipts-waiting-run -ITSSBScenario eta -ITSSBSheet large -ITSSBEnrollmentVariant receiptsPreviousRun
  shoot receipts-guardian-waiting-run -ITSSBScenario guardians -ITSSBSheet large \
    -ITSSBEnrollmentVariant receiptsPreviousRun
  for variant in receipts receiptsCorrected receiptsEmpty receiptsDenied receiptsFailure; do
    shoot "receipts-history-$variant" -ITSSBScenario eta -ITSSBSheet large \
      -ITSSBEnrollmentVariant "$variant" -ITSSBReceiptHistory demo_assignment_001
  done
  shoot receipts-history-other-child -ITSSBScenario guardians -ITSSBSheet large \
    -ITSSBEnrollmentVariant receipts -ITSSBReceiptHistory demo_assignment_002
  xcrun simctl ui "$UDID" content_size accessibility-extra-extra-extra-large
  shoot receipts-history-largeText -ITSSBScenario eta -ITSSBSheet large \
    -ITSSBEnrollmentVariant receiptsCorrected -ITSSBReceiptHistory demo_assignment_001
  xcrun simctl ui "$UDID" content_size large

  # The Alerts tab: preference on with one inbox entry, and the default (off, empty).
  shoot alertsTab -ITSSBScenario alerts -ITSSBTab alerts
  shoot alertsTabEmpty -ITSSBScenario live -ITSSBTab alerts
  shoot inboxContext -ITSSBScenario inboxContext -ITSSBTab alerts
  shoot inboxContextDetail -ITSSBScenario inboxContext -ITSSBTab alerts -ITSSBOpen alert
  shoot inboxMissingDetail -ITSSBScenario alerts -ITSSBTab alerts -ITSSBOpen missingAlert
  shoot tripUpdates -ITSSBScenario tripUpdates -ITSSBTab alerts
  shoot tripUpdatesDetail -ITSSBScenario tripUpdates -ITSSBTab alerts -ITSSBOpen alert
  shoot tripUpdatesPreferences -ITSSBScenario tripUpdates -ITSSBTab alerts -ITSSBOpen alertPreferences
  xcrun simctl ui "$UDID" content_size accessibility-extra-extra-extra-large
  shoot tripUpdatesLargeText -ITSSBScenario tripUpdates -ITSSBTab alerts
  shoot tripUpdatesDetailLargeText -ITSSBScenario tripUpdates -ITSSBTab alerts -ITSSBOpen alert
  shoot tripUpdatesPreferencesLargeText -ITSSBScenario tripUpdates -ITSSBTab alerts -ITSSBOpen alertPreferences
  xcrun simctl ui "$UDID" content_size large
  # I21 alert details (a newer estimate exists), I13 route, I14 stop, I24 display.
  shoot alertDetail -ITSSBScenario alerts -ITSSBTab alerts -ITSSBOpen alert
  shoot myRoute -ITSSBEnrollmentScreen home -ITSSBOpen myRoute
  shoot stopDetails -ITSSBEnrollmentScreen home -ITSSBOpen stop
  shoot stopDetailsMissingGuidance -ITSSBScenario legacyTrips -ITSSBEnrollmentScreen home -ITSSBOpen stop
  shoot stopDetailsLargeText -ITSSBEnrollmentScreen home -ITSSBOpen stop \
    -UIPreferredContentSizeCategoryName UICTContentSizeCategoryAccessibilityXXXL
  shoot enroll-joinHomeward -ITSSBEnrollmentScreen joinForm -ITSSBEnrollmentVariant homeward
  shoot display -ITSSBAuthScenario account -ITSSBOpen display
  shoot profile -ITSSBAuthScenario account -ITSSBOpen profile
  shoot privacyData -ITSSBAuthScenario account -ITSSBOpen privacyData -ITSSBPrivacyPolicyFixture available
  shoot privacyDataUnavailable -ITSSBAuthScenario account -ITSSBOpen privacyData -ITSSBPrivacyPolicyFixture unavailable
  shoot privacyDataLargeText -ITSSBAuthScenario account -ITSSBOpen privacyData -ITSSBPrivacyPolicyFixture available \
    -UIPreferredContentSizeCategoryName UICTContentSizeCategoryAccessibilityXXXL
  for contact in published unpublished failed; do
    shoot "account-transport-help-$contact" -ITSSBAuthScenario account -ITSSBOpen transportHelp -ITSSBSchoolContact "$contact"
  done
  shoot account-transport-help-large-text -ITSSBAuthScenario account -ITSSBOpen transportHelp -ITSSBSchoolContact published \
    -UIPreferredContentSizeCategoryName UICTContentSizeCategoryAccessibilityXXXL
  for auth in welcome notConfigured restoring restoreFailed email emailInvalid sending code codeWrong \
              trackingRejected account; do
    shoot "auth-$auth" -ITSSBAuthScenario "$auth"
  done
  for auth in welcome email code; do
    shoot "auth-$auth-largeText" -ITSSBAuthScenario "$auth" \
      -UIPreferredContentSizeCategoryName UICTContentSizeCategoryAccessibilityXXXL
  done
  for screen in join joinForm joinExpired joinSent joinRefused link linkSent checkIn checkInRoute \
                checkInAccepted requests; do
    shoot "enroll-$screen" -ITSSBEnrollmentScreen "$screen"
  done
  shoot enroll-joinUnconfirmed -ITSSBEnrollmentScreen joinUnconfirmed -ITSSBEnrollmentVariant offline
  for screen in joinScan linkScan; do
    for variant in cameraDenied cameraUnavailable; do
      shoot "enroll-$screen-$variant" -ITSSBEnrollmentScreen "$screen" -ITSSBEnrollmentVariant "$variant"
    done
    shoot "enroll-$screen-camera" -ITSSBEnrollmentScreen "$screen" -ITSSBEnrollmentVariant cameraReady \
      -ITSSBOpen invitationCamera
  done
  shoot enroll-checkInDone -ITSSBEnrollmentScreen checkInRoute -ITSSBEnrollmentVariant recorded
  shoot enroll-checkInNoTrip -ITSSBEnrollmentScreen checkInRoute -ITSSBEnrollmentVariant noTrip
  shoot enroll-checkInCameraDenied -ITSSBEnrollmentScreen checkInRoute -ITSSBEnrollmentVariant cameraDenied
  shoot enroll-checkInReadFailed -ITSSBEnrollmentScreen checkInRoute -ITSSBEnrollmentVariant tripReadRetry
  shoot enroll-checkInDirections -ITSSBEnrollmentScreen checkIn -ITSSBEnrollmentVariant checkInDirections
  shoot enroll-checkInHomewardReceipt -ITSSBEnrollmentScreen checkInRoute -ITSSBEnrollmentVariant checkInDirections
  shoot enroll-checkInGuardian -ITSSBEnrollmentScreen checkIn -ITSSBEnrollmentVariant guardian
  shoot enroll-requestsEmpty -ITSSBEnrollmentScreen requests -ITSSBEnrollmentVariant empty
  shoot enroll-requestsLegacyDirection -ITSSBEnrollmentScreen requests -ITSSBEnrollmentVariant requestsLegacyDirection
  shoot enroll-home -ITSSBEnrollmentScreen home
  # The real build with no Clerk key: sign-in isn't set up.
  shoot signInUnavailable
done
