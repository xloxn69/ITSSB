import XCTest
@testable import ITSSB

@MainActor
private final class PreferenceReplies: NotificationSource, @unchecked Sendable {
    var streams: [String: [AsyncThrowingStream<NotificationPreference?, Error>.Continuation]] = [:]
    var commands: [AlertPreferenceCommand] = []
    var inboxes: [AsyncThrowingStream<[AlertItem]?, Error>.Continuation] = []
    private var replies: [CheckedContinuation<NotificationPreference, Error>] = []

    nonisolated func alerts() -> AsyncThrowingStream<[AlertItem]?, Error> {
        let (stream, continuation) = AsyncThrowingStream<[AlertItem]?, Error>.makeStream()
        Task { @MainActor in self.inboxes.append(continuation); continuation.yield([]) }
        return stream
    }
    nonisolated func preference(assignmentId: String) -> AsyncThrowingStream<NotificationPreference?, Error> {
        let (stream, continuation) = AsyncThrowingStream<NotificationPreference?, Error>.makeStream()
        Task { @MainActor in self.streams[assignmentId, default: []].append(continuation) }
        return stream
    }
    func savePreference(requestId: String, assignmentId: String, enabled: Bool, minutes: Int)
        async throws -> NotificationPreference {
        try await savePreference(AlertPreferenceCommand(requestId: requestId, assignmentId: assignmentId,
                                                         enabled: enabled, minutes: minutes))
    }
    func savePreference(_ command: AlertPreferenceCommand) async throws -> NotificationPreference {
        commands.append(command)
        return try await withCheckedThrowingContinuation { replies.append($0) }
    }
    func answer(_ result: Result<NotificationPreference, Error>, at index: Int = 0) {
        replies[index].resume(with: result)
    }
    nonisolated func registerDevice(installationId: String, token: String?, environment: PushEnvironment,
                                    permission: PushPermission) async throws -> Bool { false }
}

@MainActor
final class AlertPreferenceRecoveryTests: XCTestCase {
    private let assignment = PreviewFixtures.assignment
    private let id = PreviewFixtures.assignment.assignmentId

    private func preference(enabled: Bool = false, minutes: Int = 5, at time: TimeInterval? = nil)
        -> NotificationPreference {
        NotificationPreference(assignmentId: id, approachingEnabled: enabled, approachingMinutes: minutes,
                               updatedAt: time.map { Date(timeIntervalSince1970: $0) })
    }
    private func reach(_ condition: () -> Bool, line: UInt = #line) async {
        for _ in 0..<10_000 {
            if condition() { return }
            await Task.yield()
        }
        XCTFail("Preference transition did not finish", line: line)
    }
    private struct Context {
        let model: AlertsViewModel
        let tracking: MockLiveRunSource
        let source: PreferenceReplies
    }
    private func start() async -> Context {
        let tracking = MockLiveRunSource()
        let source = PreferenceReplies()
        let model = AlertsViewModel(tracking: tracking, notifications: source)
        model.start()
        await reach { tracking.assignmentsContinuation != nil }
        tracking.assignmentsContinuation?.yield(.ready([assignment]))
        await reach { source.streams[self.id]?.isEmpty == false }
        source.streams[id]?.last?.yield(preference())
        await reach { model.preferences[self.id] != nil }
        return Context(model: model, tracking: tracking, source: source)
    }

    func testLostAnswerRetainsExactChoiceAndIdentityUntilRetryAcknowledges() async {
        let context = await start()
        let model = context.model
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        source.answer(.failure(TrackingError.transport))
        await first.value
        XCTAssertNotNil(model.pending[id])
        XCTAssertTrue(model.saveFailed.contains(id))
        let retry = Task { await model.save(assignmentId: id, enabled: false, minutes: 15) }
        await reach { source.commands.count == 2 }
        XCTAssertEqual(source.commands[0], source.commands[1])
        source.answer(.success(preference(enabled: true, minutes: 7, at: 100)), at: 1)
        await retry.value
        XCTAssertNil(model.pending[id])
        XCTAssertFalse(model.saveFailed.contains(id))
        XCTAssertEqual(model.preferences[id]?.approachingMinutes, 7)
        model.stop()
    }

    func testRepeatedTapsCannotStartAnotherCommandWhileSaving() async {
        let context = await start()
        let model = context.model
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        await model.save(assignmentId: id, enabled: false, minutes: 10)
        XCTAssertEqual(source.commands.count, 1)
        source.answer(.success(preference(enabled: true, minutes: 7)))
        await first.value
        model.stop()
    }

    func testLiveChoiceReconcilesWithoutReplacingTheUnansweredCommand() async {
        let context = await start()
        let model = context.model
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        source.streams[id]?.last?.yield(preference(enabled: true, minutes: 7, at: 100))
        await reach { model.preferences[self.id]?.approachingMinutes == 7 }
        source.answer(.failure(TrackingError.transport))
        await first.value
        XCTAssertEqual(model.pending[id], source.commands.first)
        XCTAssertTrue(model.saveFailed.contains(id))
        model.stop()
    }

    func testLateSaveReceiptKeepsTheNewerAuthoritativePreference() async {
        let context = await start()
        let model = context.model
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        source.streams[id]?.last?.yield(preference(enabled: true, minutes: 15, at: 200))
        await reach { model.preferences[self.id]?.approachingMinutes == 15 }
        source.answer(.success(preference(enabled: true, minutes: 7, at: 100)))
        await first.value
        XCTAssertEqual(model.preferences[id]?.approachingMinutes, 15)
        XCTAssertNil(model.pending[id])
        model.stop()
    }

    func testRemovalDropsPendingChoiceAndFencesItsLateReply() async {
        let context = await start()
        let model = context.model
        let tracking = context.tracking
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        tracking.assignmentsContinuation?.yield(.ready([]))
        await reach { model.assignments.isEmpty }
        source.answer(.success(preference(enabled: true, minutes: 7)))
        await first.value
        XCTAssertNil(model.preferences[id])
        XCTAssertNil(model.pending[id])
        XCTAssertTrue(model.saving.isEmpty)
        model.stop()
    }

    func testDenialFencesSaveButRestoredAccessCanRetryItsOriginalIdentity() async {
        let context = await start()
        let model = context.model
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        source.streams[id]?.last?.yield(nil)
        await reach { model.preferenceUnavailable.contains(self.id) }
        source.answer(.success(preference(enabled: true, minutes: 7, at: 100)))
        await first.value
        XCTAssertNil(model.preferences[id])
        XCTAssertNotNil(model.pending[id])
        source.streams[id]?.last?.yield(preference(enabled: true, minutes: 7, at: 100))
        await reach { !model.preferenceUnavailable.contains(self.id) }
        let retry = Task { await model.retrySave(assignmentId: id) }
        await reach { source.commands.count == 2 }
        XCTAssertEqual(source.commands[0], source.commands[1])
        source.answer(.success(preference(enabled: true, minutes: 7, at: 100)), at: 1)
        await retry.value
        XCTAssertNil(model.pending[id])
        model.stop()
    }

    func testWrongTripSaveReceiptCannotReplaceThisTripsChoice() async {
        let context = await start()
        let model = context.model
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        source.answer(.success(NotificationPreference(assignmentId: "other_trip", approachingEnabled: true,
                                                       approachingMinutes: 7, updatedAt: nil)))
        await first.value
        XCTAssertEqual(model.preferences[id]?.approachingEnabled, false)
        XCTAssertNotNil(model.pending[id])
        XCTAssertTrue(model.saveFailed.contains(id))
        model.stop()
    }

    func testPreferenceReloadKeepsUnansweredChoice() async {
        let context = await start()
        let model = context.model
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        source.answer(.failure(TrackingError.transport))
        await first.value
        source.streams[id]?.last?.finish(throwing: TrackingError.transport)
        await reach { model.preferenceFailed.contains(self.id) }
        model.reloadPreference(assignmentId: id)
        await reach { source.streams[self.id]?.count == 2 }
        source.streams[id]?.last?.yield(preference())
        await reach { !model.preferenceFailed.contains(self.id) }
        XCTAssertEqual(model.pending[id], source.commands.first)
        model.stop()
    }
    func testInboxRetryRecoversAndRetainsTheExactUnansweredCommand() async {
        let context = await start()
        let model = context.model
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 && !source.inboxes.isEmpty }
        source.answer(.failure(TrackingError.transport))
        await first.value
        source.inboxes.last?.finish(throwing: TrackingError.transport)
        await reach { model.state == .failed }
        model.reload()
        await reach { context.tracking.assignmentSubscriptionCount == 2 && source.inboxes.count == 2 }
        context.tracking.assignmentsContinuation?.yield(.ready([assignment]))
        await reach { source.streams[self.id]?.count == 2 }
        source.streams[id]?.last?.yield(preference())
        await reach { model.state == .ready && model.preferences[self.id] != nil }
        XCTAssertEqual(model.pending[id], source.commands.first)
        let retry = Task { await model.retrySave(assignmentId: id) }
        await reach { source.commands.count == 2 }
        XCTAssertEqual(source.commands[0], source.commands[1])
        source.answer(.success(preference(enabled: true, minutes: 7)), at: 1)
        await retry.value
        XCTAssertNil(model.pending[id])
        model.stop()
    }

    func testReconnectRestartsATerminatedInboxWithoutRelaunching() async {
        let context = await start()
        let model = context.model
        let source = context.source
        await reach { !source.inboxes.isEmpty && context.tracking.connectionSubscriptionCount == 1 }
        source.inboxes.last?.finish(throwing: TrackingError.transport)
        await reach { model.state == .failed }
        context.tracking.setConnected(false)
        context.tracking.setConnected(true)
        await reach { context.tracking.assignmentSubscriptionCount == 2 && source.inboxes.count == 2 }
        context.tracking.assignmentsContinuation?.yield(.ready([assignment]))
        await reach { model.state == .ready && source.streams[self.id]?.count == 2 }
        model.stop()
    }

    func testFinishedPreferenceIsRecoverableRatherThanLoadingForever() async {
        let context = await start()
        let model = context.model
        let source = context.source
        source.streams[id]?.last?.finish()
        await reach { model.preferenceFailed.contains(self.id) }
        model.reloadPreference(assignmentId: id)
        await reach { source.streams[self.id]?.count == 2 }
        source.streams[id]?.last?.yield(preference(enabled: true, minutes: 10, at: 200))
        await reach { model.preferences[self.id]?.approachingMinutes == 10 }
        XCTAssertFalse(model.preferenceFailed.contains(id))
        model.stop()
    }
    func testOnlyADefiniteFirstRefusalReleasesTheCommand() async {
        let context = await start()
        let model = context.model
        let source = context.source
        let first = Task { await model.save(assignmentId: id, enabled: true, minutes: 7) }
        await reach { source.commands.count == 1 }
        source.answer(.failure(NotificationError.invalidPreference))
        await first.value
        XCTAssertNil(model.pending[id])
        XCTAssertTrue(model.saveRejected.contains(id))
        let next = Task { await model.save(assignmentId: id, enabled: true, minutes: 10) }
        await reach { source.commands.count == 2 }
        source.answer(.failure(TrackingError.transport), at: 1)
        await next.value
        let retry = Task { await model.retrySave(assignmentId: id) }
        await reach { source.commands.count == 3 }
        source.answer(.failure(NotificationError.invalidPreference), at: 2)
        await retry.value
        XCTAssertEqual(source.commands[1], source.commands[2])
        XCTAssertNotNil(model.pending[id])
        XCTAssertTrue(model.saveFailed.contains(id))
        model.stop()
    }
}

extension AlertPreferenceRecoveryTests {
    func testTripUpdateChoiceSurvivesReloadAndRetriesTheOriginalCommand() async {
        let context = await start()
        let model = context.model
        let source = context.source
        defer { model.stop() }
        let first = Task { await model.save(assignmentId: id, enabled: false, minutes: 5, tripUpdatesEnabled: true) }
        await reach { source.commands.count == 1 }
        source.answer(.failure(TrackingError.transport))
        await first.value
        model.reloadPreference(assignmentId: id)
        await reach { source.streams[self.id]?.count == 2 }
        source.streams[id]?.last?.yield(preference())
        await reach { model.preferences[self.id] != nil }
        let retry = Task {
            await model.save(assignmentId: id, enabled: true, minutes: 15, tripUpdatesEnabled: false)
        }
        await reach { source.commands.count == 2 }
        XCTAssertEqual(source.commands[0], source.commands[1])
        XCTAssertEqual(source.commands[1].tripUpdatesEnabled, true)
        source.answer(.success(NotificationPreference(assignmentId: id, approachingEnabled: false,
                                                       approachingMinutes: 5,
                                                       updatedAt: Date(timeIntervalSince1970: 100),
                                                       tripUpdatesEnabled: true)), at: 1)
        await retry.value
        XCTAssertNil(model.pending[id])
        XCTAssertEqual(model.preferences[id]?.tripUpdatesEnabled, true)
        XCTAssertEqual(model.preferences[id]?.approachingEnabled, false)
    }
}
