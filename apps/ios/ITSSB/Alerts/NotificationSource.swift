@preconcurrency import ConvexMobile
import Foundation

/// Where alert data comes from (docs/08 §9.1). The app uses
/// `ConvexNotificationSource`; previews, screenshots, and tests use fakes.
protocol NotificationSource: Sendable {
    /// The caller's inbox; nil when access is unavailable.
    func alerts() -> AsyncThrowingStream<[AlertItem]?, Error>
    /// One assignment's preference; nil when access is unavailable.
    func preference(assignmentId: String) -> AsyncThrowingStream<NotificationPreference?, Error>
    /// Saves a choice and returns what the server stored.
    func savePreference(requestId: String, assignmentId: String, enabled: Bool, minutes: Int)
        async throws -> NotificationPreference
    /// A retained command may also contain a separately requested trip-update choice.
    func savePreference(_ command: AlertPreferenceCommand) async throws -> NotificationPreference
    /// Associates this installation's token and permission with the signed-in account.
    /// Returns whether the server can push to it now.
    func registerDevice(installationId: String, token: String?, environment: PushEnvironment,
                        permission: PushPermission) async throws -> Bool
}

extension NotificationSource {
    /// Existing fixtures/providers only implement approaching; unsupported additions are refused explicitly.
    func savePreference(_ command: AlertPreferenceCommand) async throws -> NotificationPreference {
        guard command.tripUpdatesEnabled == nil else { throw NotificationError.invalidPreference }
        return try await savePreference(requestId: command.requestId, assignmentId: command.assignmentId,
                                        enabled: command.enabled, minutes: command.minutes)
    }
}

/// Mutations with arguments. Separate from `ConvexQuerying` so its fakes stay small.
protocol ConvexCommanding: Sendable {
    func mutation<T: Decodable, Value: Sendable>(
        _ name: String, args: [String: ConvexEncodable?], as type: T.Type,
        transform: @escaping @Sendable (T) throws -> Value
    ) async throws -> Value
}

enum NotificationError: Error, Equatable {
    /// The server refused the request as malformed, or access is gone.
    case rejected
    case invalidPreference
    case preferenceAccessUnavailable
}

struct ConvexNotificationSource: NotificationSource {
    let queries: any ConvexQuerying
    let commands: any ConvexCommanding

    func alerts() -> AsyncThrowingStream<[AlertItem]?, Error> {
        queries.subscribe("notifications:myAlerts", args: [:], as: MyAlertsDTO.self) {
            try NotificationMapping.alerts(from: $0)
        }
    }

    func preference(assignmentId: String) -> AsyncThrowingStream<NotificationPreference?, Error> {
        queries.subscribe("notifications:myPreference", args: ["assignmentId": assignmentId],
                          as: MyPreferenceDTO.self) { try NotificationMapping.preference(from: $0) }
    }

    func savePreference(requestId: String, assignmentId: String, enabled: Bool, minutes: Int)
        async throws -> NotificationPreference {
        try await savePreference(AlertPreferenceCommand(requestId: requestId, assignmentId: assignmentId,
                                                         enabled: enabled, minutes: minutes))
    }

    func savePreference(_ command: AlertPreferenceCommand) async throws -> NotificationPreference {
        var args: [String: ConvexEncodable?] = [
            "requestId": command.requestId,
            "assignmentId": command.assignmentId,
            "approachingEnabled": command.enabled,
            "approachingMinutes": Double(command.minutes)
        ]
        if let enabled = command.tripUpdatesEnabled { args["tripUpdatesEnabled"] = enabled }
        return try await commands.mutation("notifications:setPreferences", args: args,
                                           as: SetPreferencesDTO.self) { dto in
            switch dto {
            case .saved(let saved):
                try NotificationMapping.check(saved.schemaVersion)
                return try NotificationMapping.preference(from: saved.preference)
            case .invalid(let invalid):
                try NotificationMapping.check(invalid.schemaVersion)
                throw NotificationError.invalidPreference
            case .accessUnavailable:
                throw NotificationError.preferenceAccessUnavailable
            }
        }
    }

    func registerDevice(installationId: String, token: String?, environment: PushEnvironment,
                        permission: PushPermission) async throws -> Bool {
        let args: [String: ConvexEncodable?] = [
            "installationId": installationId,
            "apnsToken": token,
            "environment": environment.rawValue,
            "permission": permission.rawValue
        ]
        return try await commands.mutation("notifications:registerDevice", args: args,
                                           as: RegisterDeviceDTO.self) { dto in
            guard case .registered(let registered) = dto else { throw NotificationError.rejected }
            try NotificationMapping.check(registered.schemaVersion)
            return registered.pushEnabled
        }
    }
}
