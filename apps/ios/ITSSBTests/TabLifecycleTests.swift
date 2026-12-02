import XCTest
@testable import ITSSB

@MainActor
private final class TabNotifications: NotificationSource, @unchecked Sendable {
    var inboxes: [AsyncThrowingStream<[AlertItem]?, Error>.Continuation] = []
    var preferences: [AsyncThrowingStream<NotificationPreference?, Error>.Continuation] = []
    var endedInbox = 0
    var endedPreferences = 0
    var commands: [AlertPreferenceCommand] = []
    var replies: [CheckedContinuation<NotificationPreference, Error>] = []

    nonisolated func alerts() -> AsyncThrowingStream<[AlertItem]?, Error> {
        let (stream, continuation) = AsyncThrowingStream<[AlertItem]?, Error>.makeStream()
        continuation.onTermination = { [weak self] _ in Task { @MainActor in self?.endedInbox += 1 } }
        Task { @MainActor in self.inboxes.append(continuation); continuation.yield([]) }
        return stream
    }

    nonisolated func preference(assignmentId: String) -> AsyncThrowingStream<NotificationPreference?, Error> {
        let (stream, continuation) = AsyncThrowingStream<NotificationPreference?, Error>.makeStream()
        continuation.onTermination = { [weak self] _ in Task { @MainActor in self?.endedPreferences += 1 } }
        Task { @MainActor in self.preferences.append(continuation) }
        return stream
    }

    func savePreference(requestId: String, assignmentId: String, enabled: Bool, minutes: Int)
        async throws -> NotificationPreference {
        commands.append(AlertPreferenceCommand(requestId: requestId, assignmentId: assignmentId,
                                               enabled: enabled, minutes: minutes))
        return try await withCheckedThrowingContinuation { replies.append($0) }
    }

    nonisolated func registerDevice(installationId: String, token: String?, environment: PushEnvironment,
                                    permission: PushPermission) async throws -> Bool { false }
}

@MainActor
final class TabLifecycleTests: XCTestCase {
    private let assignment = AssignmentSummary(assignmentId: "fictional_trip", relationship: .guardian,
                                               studentDisplayName: "Sam Example", routeLabel: "Route 17",
                                               stopLabel: "Oak & Pine")

    private func reach(_ condition: () -> Bool, line: UInt = #line) async {
        for _ in 0..<10_000 {
            if condition() { return }
            await Task.yield()
        }
        XCTFail("Tab lifecycle did not reach its expected state", line: line)
    }

    private func preference(_ minutes: Int = 5) -> NotificationPreference {
        NotificationPreference(assignmentId: assignment.assignmentId, approachingEnabled: true,
                               approachingMinutes: minutes, updatedAt: nil)
    }

    private func load(_ model: AlertsViewModel, _ tracking: MockLiveRunSource, _ source: TabNotifications,
                      visit: Int) async {
        model.setVisible(true)
        await reach { tracking.assignmentSubscriptionCount == visit && source.inboxes.count == visit }
        tracking.assignmentsContinuation?.yield(.ready([assignment]))
        await reach { source.preferences.count == visit }
        source.preferences.last?.yield(preference())
        await reach { model.preferences[self.assignment.assignmentId] != nil }
    }

    func testUnvisitedAlertsHasNoReadsAndRepeatedVisitsReleaseEveryPageSubscription() async {
        let tracking = MockLiveRunSource()
        let source = TabNotifications()
        let model = AlertsViewModel(tracking: tracking, notifications: source)
        model.setVisible(false)
        XCTAssertEqual(tracking.assignmentSubscriptionCount, 0)
        XCTAssertTrue(source.inboxes.isEmpty)
        for visit in 1...3 {
            await load(model, tracking, source, visit: visit)
            model.setVisible(true)
            XCTAssertEqual(tracking.assignmentSubscriptionCount, visit)
            model.setVisible(false)
            await reach { source.endedInbox == visit && source.endedPreferences == visit
                && tracking.cancelledAssignmentCount == visit && tracking.cancelledConnectionCount == visit }
            XCTAssertTrue(model.assignments.isEmpty)
            XCTAssertTrue(model.preferences.isEmpty)
            XCTAssertTrue(model.alerts.isEmpty)
        }
        model.stop()
    }

    func testUnansweredPreferenceSurvivesHidingAndUsesTheOriginalCommandAfterReauthorization() async {
        let tracking = MockLiveRunSource()
        let source = TabNotifications()
        let model = AlertsViewModel(tracking: tracking, notifications: source)
        await load(model, tracking, source, visit: 1)
        let save = Task { await model.save(assignmentId: assignment.assignmentId, enabled: false, minutes: 7) }
        await reach { source.commands.count == 1 }
        source.replies[0].resume(throwing: TrackingError.transport)
        await save.value
        model.setVisible(false)
        XCTAssertEqual(model.pending[assignment.assignmentId], source.commands[0])
        await load(model, tracking, source, visit: 2)
        let retry = Task { await model.retrySave(assignmentId: assignment.assignmentId) }
        await reach { source.commands.count == 2 }
        XCTAssertEqual(source.commands[0], source.commands[1])
        source.replies[1].resume(returning: preference(7))
        await retry.value
        XCTAssertTrue(model.pending.isEmpty)
        model.stop()
    }

    func testAReceiptArrivingWhileHiddenCannotRestorePrivateReadStateOrEraseTheRetry() async {
        let tracking = MockLiveRunSource()
        let source = TabNotifications()
        let model = AlertsViewModel(tracking: tracking, notifications: source)
        await load(model, tracking, source, visit: 1)
        let save = Task { await model.save(assignmentId: assignment.assignmentId, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        model.setVisible(false)
        source.replies[0].resume(returning: preference(7))
        await save.value
        XCTAssertTrue(model.preferences.isEmpty)
        XCTAssertEqual(model.pending[assignment.assignmentId], source.commands[0])
        model.stop()
        model.setVisible(true)
        XCTAssertTrue(model.pending.isEmpty, "Signing out must discard the held account's command")
        model.stop()
    }

    func testRevocationDuringHiddenTimeRemovesTheHeldCommandInsteadOfReplayingIt() async {
        let tracking = MockLiveRunSource()
        let source = TabNotifications()
        let model = AlertsViewModel(tracking: tracking, notifications: source)
        await load(model, tracking, source, visit: 1)
        let save = Task { await model.save(assignmentId: assignment.assignmentId, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        source.replies[0].resume(throwing: TrackingError.transport)
        await save.value
        model.setVisible(false)
        model.setVisible(true)
        await reach { tracking.assignmentSubscriptionCount == 2 }
        tracking.assignmentsContinuation?.yield(.accessUnavailable(.notPermitted))
        await reach { model.state == .unavailable }
        XCTAssertTrue(model.pending.isEmpty)
        await model.retrySave(assignmentId: assignment.assignmentId)
        XCTAssertEqual(source.commands.count, 1)
        model.stop()
    }

    func testRouteHidingCancelsItsReadsAndRechecksAccessBeforeRestoringTheSameTrip() async {
        let source = MockLiveRunSource()
        let model = MyRouteViewModel(source: source, preferredAssignmentId: assignment.assignmentId)
        model.setVisible(true)
        await reach { source.assignmentSubscriptionCount == 1 }
        source.assignmentsContinuation?.yield(.ready([assignment]))
        await reach { source.routeContinuation(self.assignment.assignmentId) != nil }
        let stop = AssignedStop(stopId: "fictional_stop", label: assignment.stopLabel,
                                coordinate: Coordinate(latitude: 34, longitude: -83), status: .unknown)
        let route = RouteGeometry(assignmentId: assignment.assignmentId, routeVersionId: "fictional_route",
                                  routeLabel: assignment.routeLabel, path: [stop.coordinate], assignedStop: stop)
        source.routeContinuation(assignment.assignmentId)?.yield(.ready(route))
        await reach { model.currentStop(id: stop.stopId) != nil }
        model.setVisible(false)
        await reach { source.cancelledAssignmentCount == 1 && source.cancelledRoutes.count == 1 }
        XCTAssertNil(model.currentStop(id: stop.stopId))
        model.setVisible(true)
        XCTAssertEqual(model.state, .loading)
        await reach { source.assignmentSubscriptionCount == 2 }
        source.assignmentsContinuation?.yield(.accessUnavailable(.notPermitted))
        await reach { model.state == .unavailable }
        XCTAssertNil(model.currentStop(id: stop.stopId))
        model.stop()
    }

    func testReselectingAFailedRouteStartsOneFreshRead() async {
        let source = MockLiveRunSource()
        let model = MyRouteViewModel(source: source)
        model.setVisible(true)
        await reach { source.assignmentsContinuation != nil }
        source.assignmentsContinuation?.finish(throwing: TrackingError.transport)
        await reach { model.state == .failed }
        model.setVisible(true)
        await reach { source.assignmentSubscriptionCount == 2 }
        model.setVisible(true)
        XCTAssertEqual(source.assignmentSubscriptionCount, 2)
        model.stop()
    }
}
