import XCTest
@testable import ITSSB

@MainActor
final class TrackViewModelTests: XCTestCase {
    private let alex = AssignmentSummary(assignmentId: "a_alex", relationship: .guardian,
                                         studentDisplayName: "Alex Example", routeLabel: "Route 17", stopLabel: "Oak")
    private let jordan = AssignmentSummary(assignmentId: "a_jordan", relationship: .guardian,
                                           studentDisplayName: "Jordan Example", routeLabel: "Route 4",
                                           stopLabel: "Elm")

    private func ready(_ assignmentId: String, busLabel: String = "Bus 12",
                       routeVersionId: String = "rv_1") -> RunSnapshot {
        let run = TrackedRun(runId: "run_\(assignmentId)", state: .active, liveRevision: 1, busLabel: busLabel,
                             lastDeviceContactAt: nil, gpsStatus: .valid,
                             position: PreviewFixtures.position(capturedSecondsAgo: 3),
                             assignedStop: PreviewFixtures.stop)
        return .ready(assignmentId: assignmentId, routeVersionId: routeVersionId, run: run, clock: .deviceOnly,
                      notices: .none)
    }

    private func route(_ assignmentId: String, routeVersionId: String = "rv_1") -> RouteSnapshot {
        .ready(RouteGeometry(assignmentId: assignmentId, routeVersionId: routeVersionId, routeLabel: "Route 17",
                             path: PreviewFixtures.route.path, assignedStop: PreviewFixtures.stop))
    }

    private func started(_ source: MockLiveRunSource) async -> TrackViewModel {
        let model = TrackViewModel(source: source)
        model.start()
        _ = await eventually { source.assignmentsContinuation != nil }
        return model
    }

    func testStartsLoading() async {
        let model = await started(MockLiveRunSource())
        XCTAssertEqual(model.state, .loading)
    }

    func testReadyRunWithRouteBecomesTracking() async throws {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex]))
        let reached = await eventually { source.runContinuation("a_alex") != nil }
        XCTAssertTrue(reached)
        XCTAssertEqual(model.state, .loading, "nothing shown until the run answers")

        source.routeContinuation("a_alex")?.yield(route("a_alex"))
        source.runContinuation("a_alex")?.yield(ready("a_alex"))
        let tracking = await eventually {
            if case let .tracking(context, run, _) = model.state {
                return context.route != nil && run.runId == "run_a_alex"
            }
            return false
        }
        XCTAssertTrue(tracking)
        XCTAssertEqual(model.selectedAssignmentId, "a_alex")
    }

    func testRouteForAnotherVersionIsNotDrawn() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        source.routeContinuation("a_alex")?.yield(route("a_alex", routeVersionId: "rv_old"))
        source.runContinuation("a_alex")?.yield(ready("a_alex", routeVersionId: "rv_new"))
        let reached = await eventually {
            if case let .tracking(context, _, _) = model.state { return context.route == nil }
            return false
        }
        XCTAssertTrue(reached)
    }

    func testNoActiveRun() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        source.runContinuation("a_alex")?.yield(.noActiveRun(assignmentId: "a_alex", routeVersionId: "rv_1",
                                                                clock: .deviceOnly, notices: .none))
        let reached = await eventually {
            if case let .noActiveRun(context, _) = model.state { return context.assignment == self.alex }
            return false
        }
        XCTAssertTrue(reached)
    }

    /// D14: a cancelled trip and its pending replacement reach the no-trip screen with their clock.
    func testCancelledTripReachesTheNoTripState() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        let notices = PreviewFixtures.notices(.replacementPending)
        let clock = ServerClock(serverNow: Date(), receivedAt: Date())
        source.runContinuation("a_alex")?.yield(.noActiveRun(assignmentId: "a_alex", routeVersionId: "rv_1",
                                                                clock: clock, notices: notices))
        let reached = await eventually {
            if case let .noActiveRun(context, shownClock) = model.state {
                return context.notices == notices && shownClock == clock
            }
            return false
        }
        XCTAssertTrue(reached)
        XCTAssertEqual(notices.endedRun?.replacementPending, true)
    }

    func testAuthorizedEmptyAssignmentsOffersSetupWithoutStartingTracking() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([]))
        let reached = await eventually { model.state == .noApprovedTrips }
        XCTAssertTrue(reached)
        XCTAssertEqual(source.runSubscriptionCount, 0, "no tracking subscription without an assignment")
    }

    func testUnauthenticatedIsSessionExpired() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.accessUnavailable(.unauthenticated))
        let reached = await eventually { model.state == .sessionExpired }
        XCTAssertTrue(reached)
    }

    func testRevokedAccessClearsProtectedData() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        source.runContinuation("a_alex")?.yield(ready("a_alex"))
        _ = await eventually { if case .tracking = model.state { return true }; return false }

        source.runContinuation("a_alex")?.yield(.accessUnavailable(.notPermitted))
        let reached = await eventually { model.state == .accessUnavailable }
        XCTAssertTrue(reached)
        XCTAssertNil(model.selectedAssignmentId)
        let cancelled = await eventually { source.cancelledRuns.contains("a_alex") }
        XCTAssertTrue(cancelled, "the revoked subscription is cancelled")
    }

    func testTransportFailureIsAnErrorNotNoTrip() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        source.runContinuation("a_alex")?.finish(throwing: TrackingError.transport)
        let reached = await eventually { if case .failed = model.state { return true }; return false }
        XCTAssertTrue(reached)
    }

    func testInvalidDataIsAnError() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.finish(throwing: TrackingError.invalidData)
        let reached = await eventually { if case .failed = model.state { return true }; return false }
        XCTAssertTrue(reached)
    }

    func testSessionExpiredErrorFromRun() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        source.runContinuation("a_alex")?.finish(throwing: TrackingError.sessionExpired)
        let reached = await eventually { model.state == .sessionExpired }
        XCTAssertTrue(reached)
    }

    /// docs/06 §8: a late result for the previous student must never appear under the new one.
    func testLateResultForPreviousSelectionIsDropped() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex, jordan]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        let alexRun = source.runContinuation("a_alex")

        model.select(assignmentId: "a_jordan")
        XCTAssertEqual(model.state, .loading, "old details are cleared immediately")
        _ = await eventually { source.runContinuation("a_jordan") != nil }

        alexRun?.yield(ready("a_alex", busLabel: "Alex's bus"))
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(model.state, .loading, "Alex's late result is ignored")

        source.runContinuation("a_jordan")?.yield(ready("a_jordan", busLabel: "Jordan's bus"))
        let reached = await eventually {
            if case let .tracking(context, run, _) = model.state {
                return context.assignment == self.jordan && run.busLabel == "Jordan's bus"
            }
            return false
        }
        XCTAssertTrue(reached)
        let cancelled = await eventually { source.cancelledRuns.contains("a_alex") }
        XCTAssertTrue(cancelled)
    }

    func testRetryResubscribes() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.finish(throwing: TrackingError.transport)
        _ = await eventually { if case .failed = model.state { return true }; return false }
        model.retry()
        XCTAssertEqual(model.state, .loading)
        let resubscribed = await eventually { source.assignmentSubscriptionCount == 2 }
        XCTAssertTrue(resubscribed)
        source.assignmentsContinuation?.yield(.ready([alex]))
        let reached = await eventually { source.runContinuation("a_alex") != nil }
        XCTAssertTrue(reached)
    }

    func testStopCancelsAndClears() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        model.stop()
        XCTAssertTrue(model.assignments.isEmpty)
        XCTAssertNil(model.selectedAssignmentId)
        let cancelled = await eventually { source.cancelledRuns.contains("a_alex") }
        XCTAssertTrue(cancelled)
    }

    func testATapBeforeAssignmentsLoadOpensThatStudentOnceTheyArrive() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        model.open(assignmentId: "a_jordan")
        source.assignmentsContinuation?.yield(.ready([alex, jordan]))
        _ = await eventually { model.selectedAssignmentId != nil }
        XCTAssertEqual(model.selectedAssignmentId, "a_jordan")
        XCTAssertNil(model.pendingAssignmentId)
    }

    func testATapForAnUnavailableAssignmentNeverOpensAnotherChild() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        model.open(assignmentId: "someone_else")
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { model.state == .accessUnavailable }
        XCTAssertEqual(model.state, .accessUnavailable)
        XCTAssertNil(model.selectedAssignmentId)
        XCTAssertNil(model.pendingAssignmentId)
        XCTAssertTrue(model.requestedTripUnavailable)
        XCTAssertTrue(model.assignments.isEmpty)
        model.retry()
        _ = await eventually { source.assignmentSubscriptionCount == 2 }
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { model.selectedAssignmentId == "a_alex" }
        XCTAssertFalse(model.requestedTripUnavailable)
    }

    /// I25: the phone losing its own connection is its own state, never blamed
    /// on the bus. Connecting before the first connection is not "lost".
    func testConnectionLostOnlyAfterHavingConnected() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        _ = await eventually { source.connectionSubscriptionCount == 1 }
        source.setConnected(false)  // still starting up
        try? await Task.sleep(for: .milliseconds(20))
        XCTAssertFalse(model.connectionLost)
        source.setConnected(true)
        source.setConnected(false)
        let lost = await eventually { model.connectionLost }
        XCTAssertTrue(lost)
        XCTAssertEqual(model.receiptReadRevision, 0)
        source.setConnected(true)
        let back = await eventually { !model.connectionLost }
        XCTAssertTrue(back)
        XCTAssertEqual(model.receiptReadRevision, 1)
    }

    func testStopForgetsTheConnectionState() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        _ = await eventually { source.connectionSubscriptionCount == 1 }
        source.setConnected(true)
        source.setConnected(false)
        let lost = await eventually { model.connectionLost }
        XCTAssertTrue(lost)
        model.stop()
        XCTAssertFalse(model.connectionLost)
    }
}

/// docs/13 §5 A10: after sign-out nothing of account A reaches account B.
extension TrackViewModelTests {
    func testSignOutThenAnotherAccountShowsNothingOfTheFirst() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        // Account A (Alex's guardian) is tracking, with a notification tap still waiting.
        source.assignmentsContinuation?.yield(.ready([alex]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        source.routeContinuation("a_alex")?.yield(route("a_alex"))
        source.runContinuation("a_alex")?.yield(ready("a_alex"))
        let trackingA = await eventually {
            if case .tracking = model.state { return true }
            return false
        }
        XCTAssertTrue(trackingA)
        model.open(assignmentId: "a_alex_other")

        // Sign out: A's subscriptions end and the model is back to its neutral start.
        model.stop()
        XCTAssertEqual(model.state, .loading)
        XCTAssertTrue(model.assignments.isEmpty)
        XCTAssertNil(model.selectedAssignmentId)
        XCTAssertNil(model.pendingAssignmentId)
        let released = await eventually { source.cancelledRuns.contains("a_alex") }
        XCTAssertTrue(released)

        // Account B (Jordan's guardian) signs in.
        model.start()
        _ = await eventually { source.assignmentSubscriptionCount == 2 }
        XCTAssertEqual(model.state, .loading)
        source.assignmentsContinuation?.yield(.ready([jordan]))
        _ = await eventually { source.runContinuation("a_jordan") != nil }
        source.runContinuation("a_jordan")?.yield(ready("a_jordan", busLabel: "Bus 4"))
        let trackingB = await eventually {
            if case let .tracking(context, run, _) = model.state {
                return context.assignment == self.jordan && run.runId == "run_a_jordan" && context.route == nil
            }
            return false
        }
        XCTAssertTrue(trackingB, "B sees only B's run, and no route of A's")
        XCTAssertEqual(model.assignments, [jordan])
        XCTAssertEqual(model.selectedAssignmentId, "a_jordan")
    }
}

/// docs/13 §7 foreground refresh.
extension TrackViewModelTests {
    /// docs/13 §7 foreground refresh: server time is re-measured, then tracking
    /// resubscribes, and a guardian's selected student stays selected.
    func testResumeFromBackgroundReverifiesAndResubscribesKeepingSelection() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex, jordan]))
        _ = await eventually { source.runContinuation("a_alex") != nil }
        model.select(assignmentId: "a_jordan")
        _ = await eventually { source.runContinuation("a_jordan") != nil }

        await model.resumeFromBackground()
        XCTAssertEqual(source.reverifyCount, 1)
        let resubscribed = await eventually { source.assignmentSubscriptionCount == 2 }
        XCTAssertTrue(resubscribed, "assignments are subscribed again")
        source.assignmentsContinuation?.yield(.ready([alex, jordan]))
        let kept = await eventually { model.selectedAssignmentId == "a_jordan" }
        XCTAssertTrue(kept, "the selected student survives the refresh")
    }

    /// Review P2: a notification tap during the refresh's wait wins over the saved selection.
    func testResumeKeepsASelectionMadeWhileItWaited() async {
        let source = MockLiveRunSource()
        source.holdsReverify = true
        let model = await started(source)
        source.assignmentsContinuation?.yield(.ready([alex, jordan]))
        _ = await eventually { model.selectedAssignmentId == "a_alex" }

        let resume = Task { await model.resumeFromBackground() }
        _ = await eventually { source.heldReverifies == 1 }
        model.open(assignmentId: "a_jordan")
        XCTAssertEqual(model.selectedAssignmentId, "a_jordan")
        source.releaseReverify()
        await resume.value

        _ = await eventually { source.assignmentSubscriptionCount == 2 }
        source.assignmentsContinuation?.yield(.ready([alex, jordan]))
        let kept = await eventually { model.selectedAssignmentId == "a_jordan" }
        XCTAssertTrue(kept, "the refresh doesn't switch back to the earlier student")
    }

    func testAnObsoleteRefreshDoesNotRestart() async {
        let source = MockLiveRunSource()
        source.holdsReverify = true
        let model = await started(source)
        let resume = Task { await model.resumeFromBackground() }
        _ = await eventually { source.heldReverifies == 1 }
        model.retry()
        let retried = await eventually { source.assignmentSubscriptionCount == 2 }
        XCTAssertTrue(retried)
        source.releaseReverify()
        await resume.value
        // start() subscribes from a task, so give an unwanted restart time to show up.
        let restartedAgain = await eventually(timeout: 0.3) { source.assignmentSubscriptionCount > 2 }
        XCTAssertFalse(restartedAgain, "the refresh started before the retry is dropped")
    }

    func testResumeWhileStoppedDoesNothing() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        model.stop()
        await model.resumeFromBackground()
        XCTAssertEqual(source.reverifyCount, 0)
        XCTAssertEqual(source.assignmentSubscriptionCount, 1, "a hidden Track tab isn't restarted")
    }
}
