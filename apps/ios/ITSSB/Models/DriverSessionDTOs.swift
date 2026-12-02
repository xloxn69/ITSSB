import ConvexMobile
import Foundation

/// Device/staff shift exchange, docs/08 §7. Never contains a PIN or operating secret.
struct DriverSessionDTO: Decodable {
    enum Status: String, Decodable {
        case pending, approved, downloaded, installed, expired, revoked, superseded, refused
    }
    @ConvexFloat var schemaVersion: Double
    @ConvexFloat var serverNowMs: Double
    let requestId: String
    let status: Status
    let grant: DriverShiftGrantDTO?
    @OptionalConvexFloat var pairingExpiresAtMs: Double?
    @OptionalConvexFloat var downloadedAtMs: Double?
    @OptionalConvexFloat var installedAtMs: Double?
    @OptionalConvexFloat var lastCheckedAtMs: Double?
    let code: String?
    let message: String?
}

struct DriverShiftGrantDTO: Decodable {
    struct Route: Decodable {
        let routeVersionId: String
        let label: String
    }
    let grantId: String
    let driverUserId: String
    let driverName: String
    let deviceId: String
    let routeVersions: [Route]
    @ConvexFloat var issuedAtMs: Double
    @ConvexFloat var expiresAtMs: Double
}
