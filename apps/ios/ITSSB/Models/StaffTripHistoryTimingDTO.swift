/// Mirrors the staff-only trip history fields for contract decoding.
struct StaffTripHistoryTimingDTO: Decodable {
    struct HistoryEvent: Decodable {
        let replacementSelected: Bool?
    }

    struct CapturedRider: Decodable {
        let studentDisplayName: String
        let stopLabel: String
    }

    struct StudentAttendance: Decodable {
        let roster: CapturedRider?
        let checkIn: CheckInRecordDTO?
    }

    let studentAttendance: StudentAttendance?
    let history: [HistoryEvent]?
    let serviceDate: String?
    let startedAtMs: Double?
    let startCapturedAtMs: Double?
    let receivedAtMs: Double?
    let busLabelAtAcceptance: String?
    let routeVersionId: String?
    let deviceId: String?
    let direction: String?
}

/// Mirrors a staff-only choice from the approved route version search.
struct StaffTripRouteChoiceDTO: Decodable {
    let routeVersionId: String
    let label: String
    let terminalStopLabel: String?
    let direction: String?
    let versionNumber: Int?
}

struct StaffTripBusChoiceDTO: Decodable {
    let label: String
}
