import XCTest
@testable import ITSSB

final class AlertCertaintyTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_000)
    private let mono = ContinuousClock.now
    private let utc = TimeZone(identifier: "UTC")!

    private var clock: ServerClock {
        ServerClock(serverNow: start, receivedAt: start, isVerified: true, monotonicAt: mono)
    }

    private var alert: AlertItem {
        AlertItem(alertId: "fictional-alert", assignmentId: "a_1", runId: "demo_run_001", stopLabel: "Oak & Pine",
                  createdAt: start, predictedArrivalAt: start.addingTimeInterval(360), predictionGeneratedAt: start)
    }

    private func trackedRun(gps: GpsStatus = .valid, state: RunState = .active, validFor: TimeInterval = 60,
                            stop: StopStatus = .upcoming, capturedAgo: TimeInterval = 0,
                            sourceEventId: String? = nil) -> TrackedRun {
        let position = PreviewFixtures.position(capturedSecondsAgo: capturedAgo, now: start)
        let eta = RunEta(arrivalAt: start.addingTimeInterval(360), generatedAt: start,
                         validUntil: start.addingTimeInterval(validFor), algorithmVersion: "baseline-v1",
                         sourceEventId: sourceEventId ?? position.eventId)
        return PreviewFixtures.run(state: state, position: position, gpsStatus: gps, contactAt: .some(start),
                                   stopStatus: stop, eta: eta)
    }

    private func snapshot(_ run: TrackedRun, assignmentId: String = "a_1", clock: ServerClock? = nil) -> RunSnapshot {
        .ready(assignmentId: assignmentId, routeVersionId: "rv_1", run: run, clock: clock ?? self.clock,
               notices: .none)
    }

    private func currency(_ snapshot: RunSnapshot, elapsed: TimeInterval = 5,
                          disconnected: Bool = false) -> AlertCurrency {
        AlertCurrency.make(alert: alert, snapshot: snapshot, failed: false, connectionLost: disconnected,
                           now: start.addingTimeInterval(elapsed), monotonicNow: mono.advanced(by: .seconds(elapsed)))
    }

    func testExpiresAtValidityBoundaryOnTheSameSnapshotAndClock() {
        let snapshot = snapshot(trackedRun())
        XCTAssertEqual(currency(snapshot, elapsed: 59.999), .latest)
        XCTAssertEqual(currency(snapshot, elapsed: 60), .expired)
        XCTAssertEqual(currency(snapshot, elapsed: 600), .expired)
    }

    func testEstimateCannotOutliveItsPositionEvenWithExtendedValidity() {
        let snapshot = snapshot(trackedRun(validFor: 600))
        XCTAssertEqual(currency(snapshot, elapsed: 5), .latest)
        XCTAssertEqual(currency(snapshot, elapsed: FreshnessPolicy.staleAfter), .tripRunningNoEstimate)
    }

    func testUsesTrackAdmissionForGpsFreshnessStopAndSource() {
        let unavailable = [trackedRun(gps: .noFix), trackedRun(gps: .receiverMissing),
                           trackedRun(validFor: 600, capturedAgo: 120),
                           trackedRun(stop: .atStop), trackedRun(stop: .passed),
                           trackedRun(sourceEventId: "another-event")]
        for run in unavailable {
            XCTAssertNil(EtaPresentation.make(run: run, clock: clock, now: start.addingTimeInterval(5),
                                              monotonicNow: mono.advanced(by: .seconds(5))))
            XCTAssertEqual(currency(snapshot(run)), .tripRunningNoEstimate)
        }
        let unverified = ServerClock(serverNow: start, receivedAt: start)
        XCTAssertEqual(currency(snapshot(trackedRun(), clock: unverified)), .tripRunningNoEstimate)
    }

    func testCannotConfirmOfflineAndDoesNotFollowAnotherAssignmentOrRun() {
        XCTAssertEqual(currency(snapshot(trackedRun()), disconnected: true), .unconfirmed)
        XCTAssertEqual(currency(snapshot(trackedRun(), assignmentId: "other-child")), .unknown)
        XCTAssertEqual(currency(.noActiveRun(assignmentId: "other-child", routeVersionId: "rv_1",
                                             clock: clock, notices: .none)), .unknown)
        XCTAssertEqual(currency(snapshot(trackedRun(state: .completed))), .tripEnded)
        XCTAssertEqual(currency(snapshot(trackedRun(state: .cancelled))), .tripEnded)
        let current = trackedRun()
        let later = TrackedRun(runId: "later-run", state: .active, liveRevision: 2, busLabel: current.busLabel,
                               lastDeviceContactAt: start, gpsStatus: .valid, position: current.position,
                               assignedStop: current.assignedStop, eta: current.eta)
        XCTAssertEqual(currency(snapshot(later)), .tripEnded)
        XCTAssertEqual(currency(.accessUnavailable(.notPermitted)), .unknown)
    }

    func testOfflineNoTripRetainsCancellationAndOriginalTimeWithoutAssertingReplacementIsCurrent() {
        let ended = EndedRun(runId: "fictional-run", state: .cancelled, serviceDate: "2026-11-25",
                             endedAt: start.addingTimeInterval(-600), replacementPending: true,
                             validUntil: start.addingTimeInterval(60))
        let notices = TripNotices(endedRun: ended, serviceNotice: nil)
        let copy = StatusCopy.noTrip(notices, connectionLost: true, receivedAt: start, timeZone: utc)
        XCTAssertEqual(copy.title, "Trip cancelled")
        XCTAssertTrue(copy.detail.contains("had arranged"))
        XCTAssertTrue(copy.detail.contains("Reconnecting"))
        XCTAssertFalse(copy.detail.contains("is sending"))
        XCTAssertTrue(copy.age!.contains(StatusCopy.capturedTime(ended.endedAt!, timeZone: utc)))
        XCTAssertTrue(copy.age!.contains(StatusCopy.capturedTime(start, timeZone: utc)))
        XCTAssertEqual(StatusCopy.noTrip(.none, connectionLost: false, receivedAt: start).title, "No trip right now")
    }

    func testOfflineNoTripAndNoticeHaveHistoricalWordingAndNeverInventAReceiptTime() {
        let copy = StatusCopy.noTrip(.none, connectionLost: true, receivedAt: nil, timeZone: utc)
        XCTAssertEqual(copy.title, "Can't confirm right now")
        XCTAssertTrue(copy.detail.contains("at the last update"))
        XCTAssertEqual(copy.age, "Last receipt time unavailable")
        let notice = ServiceNotice(serviceDate: "2026-11-25", kind: .noService,
                                   notice: "School closed for a fictional workday.", validUntil: start)
        let historical = StatusCopy.noTrip(TripNotices(endedRun: nil, serviceNotice: notice),
                                           connectionLost: true, receivedAt: start)
        XCTAssertTrue(historical.detail.contains(notice.notice))
        XCTAssertTrue(historical.detail.contains("Last school notice"))
    }
}

extension AlertCertaintyTests {
    @MainActor
    private func settle(_ condition: @MainActor () -> Bool) async -> Bool {
        for _ in 0..<1_000 {
            if condition() { return true }
            await Task.yield()
        }
        return condition()
    }

    @MainActor
    func testOpenAlertExpiresWithoutReceivingAnotherRunValue() async {
        let source = MockLiveRunSource()
        let model = AlertDetailViewModel(alert: alert, tracking: source)
        model.start()
        defer { model.stop() }
        let subscribed = await settle { source.runContinuation("a_1") != nil }
        XCTAssertTrue(subscribed)
        source.runContinuation("a_1")?.yield(snapshot(trackedRun()))
        let received = await settle { model.snapshot != nil }
        XCTAssertTrue(received)
        XCTAssertEqual(model.currency(at: start.addingTimeInterval(59), monotonicNow: mono.advanced(by: .seconds(59))),
                       .latest)
        XCTAssertEqual(model.currency(at: start.addingTimeInterval(60), monotonicNow: mono.advanced(by: .seconds(60))),
                       .expired)
        XCTAssertEqual(source.runSubscriptionCount, 1)
    }

    @MainActor
    func testNoTripReceiptSurvivesDisconnectAndNewRunReconcilesOnReconnect() async {
        let source = MockLiveRunSource()
        let receivedAt = start
        let model = TrackViewModel(source: source, now: { receivedAt })
        let assignment = PreviewFixtures.assignment
        model.start()
        defer { model.stop() }
        let subscribed = await settle {
            source.assignmentsContinuation != nil && source.connectionSubscriptionCount == 1
        }
        XCTAssertTrue(subscribed)
        source.setConnected(true)
        source.assignmentsContinuation?.yield(.ready([assignment]))
        let runSubscribed = await settle {
            source.runContinuation(assignment.assignmentId) != nil
                && source.routeContinuation(assignment.assignmentId) != nil
        }
        XCTAssertTrue(runSubscribed)
        let route = RouteGeometry(assignmentId: assignment.assignmentId, routeVersionId: "rv_1",
                                  routeLabel: assignment.routeLabel, path: PreviewFixtures.route.path,
                                  assignedStop: PreviewFixtures.stop)
        source.routeContinuation(assignment.assignmentId)?.yield(.ready(route))
        source.runContinuation(assignment.assignmentId)?.yield(.noActiveRun(
            assignmentId: assignment.assignmentId, routeVersionId: "rv_1", clock: clock, notices: .none))
        let noTrip = await settle {
            if case let .noActiveRun(context, _) = model.state { return context.route != nil }; return false
        }
        XCTAssertTrue(noTrip)
        source.setConnected(false)
        let disconnected = await settle { model.connectionLost }
        XCTAssertTrue(disconnected)
        guard case let .noActiveRun(context, _) = model.state else { return XCTFail("lost known context") }
        XCTAssertEqual(context.assignment, assignment)
        XCTAssertEqual(context.route, route)
        XCTAssertEqual(context.receivedAt, receivedAt)
        XCTAssertEqual(StatusCopy.noTrip(context.notices, connectionLost: model.connectionLost,
                                         receivedAt: context.receivedAt).title, "Can't confirm right now")
        source.setConnected(true)
        source.runContinuation(assignment.assignmentId)?.yield(
            snapshot(trackedRun(), assignmentId: assignment.assignmentId))
        let reconciled = await settle {
            if case .tracking = model.state { return !model.connectionLost }; return false
        }
        XCTAssertTrue(reconciled)
    }

    @MainActor
    func testCurrentTripRequestAfterRemovalCannotOpenTheRemainingChild() async {
        let source = MockLiveRunSource()
        let model = TrackViewModel(source: source)
        model.start()
        defer { model.stop() }
        let subscribed = await settle { source.assignmentsContinuation != nil }
        XCTAssertTrue(subscribed)
        source.assignmentsContinuation?.yield(.ready([PreviewFixtures.assignment]))
        let selected = await settle { model.selectedAssignmentId != nil }
        XCTAssertTrue(selected)
        model.open(assignmentId: "removed-child")
        XCTAssertEqual(model.state, .accessUnavailable)
        XCTAssertNil(model.selectedAssignmentId)
        source.assignmentsContinuation?.yield(.ready([PreviewFixtures.assignment]))
        let switched = await settle { model.selectedAssignmentId != nil }
        XCTAssertFalse(switched, "later list updates cannot silently open another child")
        XCTAssertEqual(model.state, .accessUnavailable)
        XCTAssertNil(model.selectedAssignmentId)
    }
}
