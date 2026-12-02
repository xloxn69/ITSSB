/// Mirrors the staff-only trip history timing fields for contract decoding.
struct StaffTripHistoryTimingDTO: Decodable {
    let serviceDate: String?
    let startCapturedAtMs: Double?
    let receivedAtMs: Double?
}
