import Foundation

enum TripUpdateKind: String, Sendable {
    case cancelled = "trip_cancelled"
    case replacementStarted = "replacement_started"
    var title: String {
        switch self {
        case .cancelled: "Trip cancelled"
        case .replacementStarted: "Replacement trip started"
        }
    }
}

/// One historical inbox fact, never a live position or current arrival promise.
struct AlertItem: Equatable, Sendable, Identifiable {
    struct Estimate: Equatable, Sendable {
        let stopLabel: String
        let arrivalAt: Date
        let generatedAt: Date
    }
    struct TripUpdate: Equatable, Sendable {
        let kind: TripUpdateKind
        let serviceDate: String?
        let serviceTimezone: String?
    }
    enum Content: Equatable, Sendable { case approaching(Estimate), tripUpdate(TripUpdate) }

    let alertId: String
    let assignmentId: String
    let runId: String
    let createdAt: Date
    let content: Content
    var id: String { alertId }
    var estimate: Estimate? {
        guard case .approaching(let estimate) = content else { return nil }
        return estimate
    }
    var tripUpdate: TripUpdate? {
        guard case .tripUpdate(let update) = content else { return nil }
        return update
    }
    var title: String {
        switch content {
        case .approaching(let estimate): "Bus approaching \(estimate.stopLabel)"
        case .tripUpdate(let update): update.kind.title
        }
    }
    var stopLabel: String? { estimate?.stopLabel }
    var predictedArrivalAt: Date? { estimate?.arrivalAt }
    var predictionGeneratedAt: Date? { estimate?.generatedAt }

    init(alertId: String, assignmentId: String, runId: String, stopLabel: String,
         createdAt: Date, predictedArrivalAt: Date, predictionGeneratedAt: Date) {
        self.alertId = alertId
        self.assignmentId = assignmentId
        self.runId = runId
        self.createdAt = createdAt
        content = .approaching(Estimate(stopLabel: stopLabel, arrivalAt: predictedArrivalAt,
                                       generatedAt: predictionGeneratedAt))
    }

    init(alertId: String, assignmentId: String, runId: String, createdAt: Date, tripUpdate: TripUpdate) {
        self.alertId = alertId
        self.assignmentId = assignmentId
        self.runId = runId
        self.createdAt = createdAt
        content = .tripUpdate(tripUpdate)
    }
}

/// A person's approaching-alert choice for one assignment. Separate from the OS permission.
struct NotificationPreference: Equatable, Sendable {
    let assignmentId: String
    let approachingEnabled: Bool
    let approachingMinutes: Int
    /// Nil while these are the defaults.
    let updatedAt: Date?
    let tripUpdatesEnabled: Bool

    init(assignmentId: String, approachingEnabled: Bool, approachingMinutes: Int, updatedAt: Date?,
         tripUpdatesEnabled: Bool = false) {
        self.assignmentId = assignmentId
        self.approachingEnabled = approachingEnabled
        self.approachingMinutes = approachingMinutes
        self.updatedAt = updatedAt
        self.tripUpdatesEnabled = tripUpdatesEnabled
    }
}

/// A retained choice keeps the same identity until its save is acknowledged.
struct AlertPreferenceCommand: Equatable, Sendable {
    let requestId: String
    let assignmentId: String
    let enabled: Bool
    let minutes: Int
    let tripUpdatesEnabled: Bool?

    init(requestId: String, assignmentId: String, enabled: Bool, minutes: Int, tripUpdatesEnabled: Bool? = nil) {
        self.requestId = requestId
        self.assignmentId = assignmentId
        self.enabled = enabled
        self.minutes = minutes
        self.tripUpdatesEnabled = tripUpdatesEnabled
    }
}

/// The operating system's notification permission, as sent to `notifications:registerDevice`.
enum PushPermission: String, Equatable, Sendable {
    case authorized, provisional, denied
    case notDetermined = "not_determined"

    var allowsAlerts: Bool { self == .authorized || self == .provisional }
}

enum PushEnvironment: String, Sendable {
    case sandbox, production
}

enum NotificationMapping {
    static let approachingMinutesRange = 1...30

    static func alerts(from dto: MyAlertsDTO) throws -> [AlertItem]? {
        switch dto {
        case .ready(let ready):
            try check(ready.schemaVersion)
            let estimates = try ready.alerts.map { item in
                guard item.type == "approaching" else { throw MappingError.invalidField("alerts.type") }
                return AlertItem(
                    alertId: item.alertId, assignmentId: item.assignmentId, runId: item.runId,
                    stopLabel: item.stopLabel,
                    createdAt: try DomainMapping.timestamp(item.createdAtMs, field: "alerts.createdAtMs"),
                    predictedArrivalAt: try DomainMapping.timestamp(item.predictedArrivalAtMs,
                                                                    field: "alerts.predictedArrivalAtMs"),
                    predictionGeneratedAt: try DomainMapping.timestamp(item.predictionGeneratedAtMs,
                                                                       field: "alerts.predictionGeneratedAtMs"))
            }
            let updates = try (ready.tripUpdates ?? []).map { item in
                guard let kind = TripUpdateKind(rawValue: item.type) else {
                    throw MappingError.invalidField("tripUpdates.type")
                }
                return AlertItem(alertId: item.alertId, assignmentId: item.assignmentId, runId: item.runId,
                                 createdAt: try DomainMapping.timestamp(
                                    item.createdAtMs, field: "tripUpdates.createdAtMs"),
                                 tripUpdate: .init(kind: kind, serviceDate: item.serviceDate,
                                                   serviceTimezone: item.serviceTimezone))
            }
            return (estimates + updates).sorted {
                if $0.createdAt != $1.createdAt { return $0.createdAt > $1.createdAt }
                return $0.alertId < $1.alertId
            }
        case .accessUnavailable:
            return nil
        }
    }

    static func preference(from dto: NotificationPreferenceDTO) throws -> NotificationPreference {
        let minutes = try DomainMapping.safeWholeNumber(dto.approachingMinutes, field: "preference.approachingMinutes")
        guard approachingMinutesRange.contains(minutes) else {
            throw MappingError.invalidField("preference.approachingMinutes")
        }
        return NotificationPreference(
            assignmentId: dto.assignmentId, approachingEnabled: dto.approachingEnabled, approachingMinutes: minutes,
            updatedAt: try dto.updatedAtMs.map { try DomainMapping.timestamp($0, field: "preference.updatedAtMs") },
            tripUpdatesEnabled: dto.tripUpdatesEnabled ?? false)
    }

    static func preference(from dto: MyPreferenceDTO) throws -> NotificationPreference? {
        switch dto {
        case .ready(let ready):
            try check(ready.schemaVersion)
            return try preference(from: ready.preference)
        case .accessUnavailable:
            return nil
        }
    }

    static func check(_ version: Double) throws {
        guard version == DomainMapping.schemaVersion else { throw MappingError.unsupportedSchemaVersion(version) }
    }

    /// APNs device tokens are sent as lowercase hex.
    static func hex(_ token: Data) -> String {
        token.map { String(format: "%02x", $0) }.joined()
    }
}
