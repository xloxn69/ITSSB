import Foundation

/// Additive device correction contract; family check-in commands remain separate.
struct DeviceAttendanceCorrectionDTO: Codable {
    let schemaVersion: Int
    let requestId: String
    let driverOperatingGrant: String
    let capturedAtMs: Double
    let type: String
    let assignmentId: String
    let runId: String
    let status: String
    let correctsCheckInId: String
    let reason: String
    let expectedCurrentCheckInId: String?
}

/// Device-only HTTP contract. Family screens use their own authorized queries.
struct DeviceRosterStudentDTO: Decodable {
    let assignmentId: String
    let studentDisplayName: String
    let stopId: String
    let stopLabel: String
    let stopSequence: Double
    let seatLabel: String?
    let driverNote: String?
    let checkIn: CheckInRecordDTO?
}

struct DeviceRosterStopDTO: Decodable {
    let stopId: String
    let label: String
    let sequence: Double
    let latitude: Double
    let longitude: Double
}

struct DeviceRouteRosterDTO: Decodable {
    let schemaVersion: Double
    let routeVersionId: String
    let routeLabel: String
    let direction: String?
    let serverNowMs: Double
    let authorizedUntilMs: Double
    let students: [DeviceRosterStudentDTO]
    let stops: [DeviceRosterStopDTO]
}

struct DeviceRunRosterDTO: Decodable {
    let runId: String
    let routeVersionId: String
    let serverNowMs: Double
    let students: [DeviceRosterStudentDTO]
    let stops: [DeviceRosterStopDTO]?
    let routeMap: DeviceRouteMapDTO?
}

struct DeviceStartedTripIdentityDTO: Decodable {
    let routeVersionId: String
    let routeLabel: String
    let direction: String?
    let busLabel: String?
    let serviceDate: String
    let serviceTimezone: String
    let startedAtMs: Double
}

struct DeviceTripReceiptDTO: Decodable {
    let schemaVersion: Double
    let requestId: String
    let status: String
    let runId: String
    let state: String
    let startedAtMs: Double
    let endedAtMs: Double?
    let serverNowMs: Double
    /// Older deployments and expired-grant receipt replays omit this.
    let preparedRoster: DeviceRunRosterDTO?
    let tripIdentity: DeviceStartedTripIdentityDTO?
}
