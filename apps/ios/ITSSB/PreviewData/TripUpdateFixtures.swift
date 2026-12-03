#if DEBUG
import Foundation

/// Fictional operational facts and an ambiguous preference receipt; no transport or push provider is used.
struct PreviewTripUpdateSource: NotificationSource {
    let lostAnswer: Bool
    private let replies = TripUpdateReplies()

    static var alerts: [AlertItem] {
        AlertInboxFixtures.assignments.enumerated().map { index, assignment in
            let kind: TripUpdateKind = index == 0 ? .replacementStarted : .cancelled
            let offset = index == 0 ? 1 : 0
            return AlertItem(alertId: "update_\(index)_\(offset)", assignmentId: assignment.assignmentId,
                             runId: "earlier_run_\(index)",
                             createdAt: AlertInboxFixtures.anchor.addingTimeInterval(-Double(index == 1 ? 120 : 180)),
                             tripUpdate: .init(kind: kind, serviceDate: "2026-11-25",
                                               serviceTimezone: "America/New_York"))
        }
    }

    func alerts() -> AsyncThrowingStream<[AlertItem]?, Error> {
        AsyncThrowingStream { $0.yield(Self.alerts) }
    }
    func preference(assignmentId: String) -> AsyncThrowingStream<NotificationPreference?, Error> {
        let (stream, continuation) = AsyncThrowingStream<NotificationPreference?, Error>.makeStream()
        Task { await replies.preference(assignmentId, continuation: continuation) }
        return stream
    }
    func savePreference(requestId: String, assignmentId: String, enabled: Bool, minutes: Int)
        async throws -> NotificationPreference {
        try await savePreference(AlertPreferenceCommand(requestId: requestId, assignmentId: assignmentId,
                                                         enabled: enabled, minutes: minutes))
    }
    func savePreference(_ command: AlertPreferenceCommand) async throws -> NotificationPreference {
        try await replies.save(command, loseFirstAnswer: lostAnswer)
    }
    func registerDevice(installationId: String, token: String?, environment: PushEnvironment,
                        permission: PushPermission) async throws -> Bool { false }
}

private actor TripUpdateReplies {
    private var retained: [String: AlertPreferenceCommand] = [:]
    private var saved: [String: NotificationPreference] = [:]

    func preference(_ id: String, continuation: AsyncThrowingStream<NotificationPreference?, Error>.Continuation) {
        continuation.yield(saved[id] ?? NotificationPreference(assignmentId: id, approachingEnabled: false,
                                                               approachingMinutes: 5, updatedAt: nil))
    }
    func save(_ command: AlertPreferenceCommand, loseFirstAnswer: Bool) throws -> NotificationPreference {
        let id = command.assignmentId
        if let original = retained[id] {
            guard original == command, let result = saved[id] else { throw NotificationError.invalidPreference }
            return result
        }
        let result = NotificationPreference(assignmentId: id, approachingEnabled: command.enabled,
                                            approachingMinutes: command.minutes, updatedAt: .now,
                                            tripUpdatesEnabled: command.tripUpdatesEnabled
                                                ?? saved[id]?.tripUpdatesEnabled ?? false)
        saved[id] = result
        if loseFirstAnswer {
            retained[id] = command
            throw TrackingError.transport
        }
        return result
    }
}
#endif
