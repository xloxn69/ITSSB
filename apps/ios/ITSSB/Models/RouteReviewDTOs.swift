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

struct ScheduleRouteRevisionArgsDTO: Decodable {
    struct ReviewedStop: Decodable {
        let assignmentId: String
        let stopId: String
    }

    struct StopMapping: Decodable {
        let stopId: String
        @OptionalConvexFloat var toSequence: Double?
    }

    let draftId: String
    let requestId: String
    let currentVersionId: String
    let effectiveServiceDate: String
    let serviceTimezone: String
    let reviewedAssignmentStops: [ReviewedStop]
    let stopMapping: [StopMapping]
    let removalReason: String?
    let reviewReason: String?
}

struct RouteRevisionScheduleDTO: Decodable {
    enum State: String, Decodable {
        case scheduled
        case waitingForTrip = "waiting_for_trip"
        case needsReview = "needs_review"
        case applied
        case cancelled
    }

    let scheduleId: String
    let draftId: String
    let effectiveServiceDate: String
    let serviceTimezone: String
    @ConvexFloat var effectiveAtMs: Double
    let state: State
    let reviewMessage: String?
    let appliedVersionId: String?
}

/// Staff inventory paging. The family app does not request these pages.
struct RouteInventoryPageArgsDTO: Decodable {
    let text: String?
    let cursor: String?
}

struct DraftInventoryPageArgsDTO: Decodable {
    enum Status: String, Decodable {
        case submitted, approved, rejected
    }

    let status: Status
    let cursor: String?
}

struct RouteInventoryPageFieldsDTO: Decodable {
    let nextCursor: String?
}

struct IssuedRouteInvitationFieldsDTO: Decodable {
    enum Direction: String, Decodable {
        case toSchool = "to_school"
        case fromSchool = "from_school"
    }

    let routeLabel: String?
    let routeDirection: Direction?
}
