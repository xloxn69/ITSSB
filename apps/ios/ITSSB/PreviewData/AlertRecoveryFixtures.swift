#if DEBUG
import Foundation

/// Fictional lost replies and terminal reads behind the production Alerts controls.
struct PreviewAlertRecoverySource: NotificationSource {
    let scenario: PreviewScenario
    private let replies = AlertRecoveryReplies()

    func alerts() -> AsyncThrowingStream<[AlertItem]?, Error> {
        let (stream, continuation) = AsyncThrowingStream<[AlertItem]?, Error>.makeStream()
        Task { await replies.inbox(continuation, failFirst: scenario == .inboxLoadFailure) }
        return stream
    }
    func preference(assignmentId: String) -> AsyncThrowingStream<NotificationPreference?, Error> {
        let (stream, continuation) = AsyncThrowingStream<NotificationPreference?, Error>.makeStream()
        Task { await replies.preference(continuation, id: assignmentId, scenario: scenario) }
        return stream
    }
    func savePreference(requestId: String, assignmentId: String, enabled: Bool, minutes: Int)
        async throws -> NotificationPreference {
        if scenario == .preferenceRefused { throw NotificationError.invalidPreference }
        if scenario == .preferenceSaving {
            let waiting = AsyncThrowingStream<NotificationPreference, Error> { _ in }
            for try await preference in waiting { return preference }
            throw TrackingError.transport
        }
        return try await replies.save(requestId: requestId, id: assignmentId, enabled: enabled,
                               minutes: minutes, reconcile: scenario == .preferenceReconciled)
    }
    func registerDevice(installationId: String, token: String?, environment: PushEnvironment,
                        permission: PushPermission) async throws -> Bool { false }
}

private actor AlertRecoveryReplies {
    private var inboxCount = 0
    private var preferenceCount = 0
    private var saved: NotificationPreference?
    private var requests: Set<String> = []
    private var continuation: AsyncThrowingStream<NotificationPreference?, Error>.Continuation?

    func inbox(_ continuation: AsyncThrowingStream<[AlertItem]?, Error>.Continuation, failFirst: Bool) {
        inboxCount += 1
        if failFirst && inboxCount == 1 {
            continuation.finish(throwing: TrackingError.transport)
        } else {
            continuation.yield([])
        }
    }
    func preference(_ continuation: AsyncThrowingStream<NotificationPreference?, Error>.Continuation,
                    id: String, scenario: PreviewScenario) {
        self.continuation = continuation
        preferenceCount += 1
        if scenario == .preferenceLoadFailure && preferenceCount == 1 {
            continuation.finish(throwing: TrackingError.transport)
        } else if scenario == .preferenceUnavailable {
            continuation.yield(nil)
        } else {
            continuation.yield(saved ?? NotificationPreference(assignmentId: id, approachingEnabled: false,
                                                                approachingMinutes: 5, updatedAt: nil))
        }
    }
    func save(requestId: String, id: String, enabled: Bool, minutes: Int, reconcile: Bool)
        throws -> NotificationPreference {
        if requests.contains(requestId), let saved { return saved }
        requests.insert(requestId)
        let preference = NotificationPreference(assignmentId: id, approachingEnabled: enabled,
                                                approachingMinutes: minutes, updatedAt: Date())
        saved = preference
        if reconcile { continuation?.yield(preference) }
        throw TrackingError.transport
    }
}
#endif
