import ConvexMobile
import Foundation

/// Staff-only wire mirror. Family clients never request or display draft geometry.
struct DraftComparisonFieldsDTO: Decodable {
    let currentApprovedVersion: ApprovedRouteReviewDTO?
}

struct ApprovedRouteReviewDTO: Decodable {
    let routeVersionId: String
    let label: String
    @OptionalConvexFloat var versionNumber: Double?
    @OptionalConvexFloat var approvedAtMs: Double?
    let path: [RoutePointDTO]
    let stops: [ApprovedReviewStopDTO]
}

struct ApprovedReviewStopDTO: Decodable {
    @OptionalConvexFloat var sequence: Double?
    let label: String
    @ConvexFloat var latitude: Double
    @ConvexFloat var longitude: Double
    let instructions: String?
}

struct ApproveDraftArgsDTO: Decodable {
    let draftId: String
    let reason: String?
}
