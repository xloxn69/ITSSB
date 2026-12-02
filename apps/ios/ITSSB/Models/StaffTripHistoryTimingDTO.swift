/// Mirrors the staff-only trip history fields for contract decoding.
struct StaffTripHistoryTimingDTO: Decodable {
    let serviceDate: String?
    let startCapturedAtMs: Double?
    let receivedAtMs: Double?
    let routeVersionId: String?
    let deviceId: String?
    let direction: String?
}

/// Mirrors a staff-only choice from the approved route version search.
struct StaffTripRouteChoiceDTO: Decodable {
    let routeVersionId: String
    let label: String
    let direction: String?
    let versionNumber: Int?
}
