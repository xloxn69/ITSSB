import XCTest
@testable import ITSSB

final class GuardianDashboardTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func snapshot(notices: TripNotices) -> RunSnapshot {
        .noActiveRun(assignmentId: "a", routeVersionId: "rv", clock: .deviceOnly, notices: notices)
    }

    private func ended(pending: Bool = false, expiresIn: TimeInterval = 60) -> TripNotices {
        TripNotices(endedRun: EndedRun(runId: "run", state: .cancelled, serviceDate: "2027-01-15",
                                      endedAt: now.addingTimeInterval(-60), replacementPending: pending,
                                      validUntil: now.addingTimeInterval(expiresIn)), serviceNotice: nil)
    }

    private func service(_ kind: ServiceNotice.Kind, expiresIn: TimeInterval = 60) -> TripNotices {
        TripNotices(endedRun: nil, serviceNotice: ServiceNotice(
            serviceDate: "2027-01-15", kind: kind, notice: "Fictional school notice",
            validUntil: now.addingTimeInterval(expiresIn)))
    }

    func testMapCaptionUsesTheTripActuallyDrawn() {
        let assignment = PreviewFixtures.assignment
        let context = TrackContext(assignment: assignment, route: nil, notices: .none)
        let approved = TrackContext(assignment: assignment, route: PreviewFixtures.route, notices: .none)
        XCTAssertNil(TrackState.loading.displayedMapAssignmentId)
        XCTAssertNil(TrackState.noActiveRun(context, .deviceOnly).displayedMapAssignmentId)
        XCTAssertEqual(TrackState.noActiveRun(approved, .deviceOnly).displayedMapAssignmentId, assignment.assignmentId)
        let run = PreviewFixtures.run(position: PreviewFixtures.position(capturedSecondsAgo: 4, now: now))
        XCTAssertEqual(TrackState.tracking(context, run, .deviceOnly).displayedMapAssignmentId, assignment.assignmentId)
    }

    func testOverviewAgreesWithDetailForEveryNoTripNotice() {
        for notices in [ended(), ended(pending: true), service(.noService), service(.lateStart(minutes: 20))] {
            let row = DashboardRow.make(snapshot: snapshot(notices: notices), failed: false, now: now)
            let detail = StatusCopy.noTrip(notices)
            XCTAssertEqual(row.status, detail.title)
            XCTAssertTrue(row.detail?.contains(detail.detail) == true)
        }
    }

    func testOverviewKeepsSchoolNoticeAlongsideCancellation() {
        var notices = ended(pending: true)
        notices.serviceNotice = service(.noService).serviceNotice
        let row = DashboardRow.make(snapshot: snapshot(notices: notices), failed: false, now: now)
        XCTAssertEqual(row.status, StatusCopy.noTrip(notices).title)
        XCTAssertTrue(row.detail?.contains("replacement") == true)
        XCTAssertTrue(row.detail?.contains("Fictional school notice") == true)
    }

    func testNoticeExpiresOnMountedOverviewAtTheSameBoundaryAsDetail() {
        let value = snapshot(notices: service(.noService, expiresIn: 1))
        XCTAssertEqual(DashboardRow.make(snapshot: value, failed: false, now: now).status,
                       StatusCopy.noTrip(service(.noService)).title)
        XCTAssertEqual(DashboardRow.make(snapshot: value, failed: false, now: now.addingTimeInterval(1)).status,
                       StatusCopy.noTrip(.none).title)
    }

    func testRecentNoFixCannotLookHealthierThanDetail() {
        let run = PreviewFixtures.run(position: PreviewFixtures.position(capturedSecondsAgo: 4, now: now),
                                      gpsStatus: .noFix, contactAt: .some(now.addingTimeInterval(-2)))
        let value = RunSnapshot.ready(assignmentId: "a", routeVersionId: "rv", run: run,
                                      clock: .deviceOnly, notices: .none)
        let presentation = LivePresentation.make(run: run, clock: .deviceOnly, now: now)
        let row = DashboardRow.make(snapshot: value, failed: false, now: now)
        let detail = StatusCopy.make(presentation, run: run, clock: .deviceOnly, now: now)
        XCTAssertEqual(row.status, detail.title)
        XCTAssertEqual(row.tone, detail.tone)
        XCTAssertNotEqual(row.tone, .fresh)
    }

    func testNonActiveReadySnapshotDoesNotClaimTripRunning() {
        for state in [RunState.scheduled, .completed, .cancelled] {
            let run = PreviewFixtures.run(state: state,
                                          position: PreviewFixtures.position(capturedSecondsAgo: 4, now: now))
            let value = RunSnapshot.ready(assignmentId: "a", routeVersionId: "rv", run: run,
                                          clock: .deviceOnly, notices: .none)
            let row = DashboardRow.make(snapshot: value, failed: false, now: now)
            let copy = StatusCopy.make(.notLive(state), run: run, clock: .deviceOnly, now: now)
            XCTAssertEqual(row.status, copy.title)
            XCTAssertEqual(row.tone, copy.tone)
        }
    }

    func testDisconnectedCancellationStaysHistoricalEvenAfterExpiry() {
        let notices = ended(pending: true, expiresIn: -1)
        let row = DashboardRow.make(snapshot: snapshot(notices: notices), failed: false,
                                    now: now, connectionLost: true)
        let copy = StatusCopy.noTrip(notices, connectionLost: true, receivedAt: nil)
        XCTAssertEqual(row.status, copy.title)
        XCTAssertTrue(row.detail?.contains(copy.detail) == true)
        XCTAssertNotEqual(row.tone, .fresh)
        XCTAssertEqual(DashboardRow.make(snapshot: snapshot(notices: notices), failed: false, now: now).status,
                       StatusCopy.noTrip(.none).title)
    }

    func testOverviewShowsOnlySupportedEstimatesWithGenerationAge() {
        let position = PreviewFixtures.position(capturedSecondsAgo: 4, now: now)
        let run = PreviewFixtures.run(position: position, stopStatus: .upcoming,
                                      eta: PreviewFixtures.eta(for: position, now: now))
        let value = RunSnapshot.ready(assignmentId: "a", routeVersionId: "rv", run: run,
                                      clock: .deviceOnly, notices: .none)
        let eta = EtaPresentation.make(run: run, clock: .deviceOnly, now: now)!
        let row = DashboardRow.make(snapshot: value, failed: false, now: now)
        XCTAssertTrue(row.status.contains(eta.headline))
        XCTAssertTrue(row.detail?.contains(eta.madeText) == true)
        XCTAssertFalse(DashboardRow.make(snapshot: value, failed: false,
                                         now: now, connectionLost: true).status.contains(eta.headline))
        XCTAssertFalse(DashboardRow.make(snapshot: value, failed: false,
                                         now: now.addingTimeInterval(60)).status.contains(eta.headline))
    }

    @MainActor
    func testReceiptsBelongToTheAcceptedAssignmentAndAreForgottenOnRemoval() async {
        let source = MockLiveRunSource()
        let receipt = now
        let model = GuardianDashboardModel(source: source, now: { receipt })
        model.update(assignmentIds: ["a", "b"])
        let subscribed = await eventually { source.runContinuation("a") != nil && source.runContinuation("b") != nil }
        XCTAssertTrue(subscribed)
        source.runContinuation("a")?.yield(snapshot(notices: ended(pending: true)))
        let received = await eventually { model.receivedAt["a"] != nil }
        XCTAssertTrue(received)
        XCTAssertEqual(model.receivedAt["a"], receipt)
        XCTAssertNil(model.receivedAt["b"])
        let row = DashboardRow.make(snapshot: model.snapshots["a"], failed: false, now: now,
                                    connectionLost: true, receivedAt: model.receivedAt["a"])
        XCTAssertTrue(row.detail?.contains("Last received on this phone:") == true)
        model.update(assignmentIds: ["b"])
        XCTAssertNil(model.receivedAt["a"])
        XCTAssertNil(model.snapshots["a"])
        model.stop()
        XCTAssertTrue(model.receivedAt.isEmpty)
    }

    @MainActor
    func testClockVerificationReplayDoesNotChangeTheTripReceipt() async {
        let source = MockLiveRunSource()
        var receipt = now
        let model = GuardianDashboardModel(source: source, now: { receipt })
        model.update(assignmentIds: ["a"])
        let subscribed = await eventually { source.runContinuation("a") != nil }
        XCTAssertTrue(subscribed)
        let original = snapshot(notices: .none)
        source.runContinuation("a")?.yield(original)
        let first = await eventually { model.snapshots["a"] == original }
        XCTAssertTrue(first)
        XCTAssertEqual(model.receivedAt["a"], now)

        receipt = now.addingTimeInterval(60)
        let replay = original.with(clock: ServerClock(serverNow: receipt, receivedAt: receipt, isVerified: true))
        source.runContinuation("a")?.yield(replay)
        let verified = await eventually { model.snapshots["a"] == replay }
        XCTAssertTrue(verified, "clock changes still reach the presentation")
        XCTAssertEqual(model.receivedAt["a"], now, "clock verification is not a new trip observation")

        receipt = now.addingTimeInterval(90)
        let changed = snapshot(notices: ended(pending: true))
        source.runContinuation("a")?.yield(changed)
        let updated = await eventually { model.snapshots["a"] == changed }
        XCTAssertTrue(updated)
        XCTAssertEqual(model.receivedAt["a"], receipt, "changed trip facts get their own receipt")
        model.stop()
    }

    /// A2-IOS-12: only the trip the map shows may say it is on the map.
    func testOnlyTheMapsTripSaysItIsShownOnTheMap() {
        let now = Date()
        let fresh = RunSnapshot.ready(assignmentId: "a", routeVersionId: "rv", run: PreviewFixtures.run(
            position: PreviewFixtures.position(capturedSecondsAgo: 5, now: now)), clock: .deviceOnly, notices: .none)
        let shown = DashboardRow.make(snapshot: fresh, failed: false, now: now, onMap: true)
        let other = DashboardRow.make(snapshot: fresh, failed: false, now: now, onMap: false)
        XCTAssertTrue(shown.detail?.contains("Shown on the map") == true, shown.detail ?? "")
        XCTAssertFalse(other.detail?.contains("Shown on the map") == true, other.detail ?? "")
        XCTAssertTrue(other.detail?.contains("Choose this trip to see it on the map") == true, other.detail ?? "")
        XCTAssertEqual(shown.status, other.status)
    }
}
