import Foundation

// Domain values for enrollment, guardian links and check-in (docs/09).
// Only values the server actually returned become `.sent` or `.recorded`;
// anything else is `.unconfirmed`.

enum TokenProblem: String, Sendable, Equatable {
    case invalid
    case expired
    case wrongPurpose = "wrong_purpose"
    case alreadyUsed = "already_used"
    case unavailable

    typealias Wording = (title: String, detail: String)

    /// Words for this problem with the code's own next step (matches family web, #159).
    /// Without a known purpose, the generic text points back to whoever gave the code.
    func text(for purpose: ScopedToken.Purpose?) -> Wording {
        switch purpose {
        case .routeEnrollment: routeText
        case .guardianLink: guardianText
        case .tripCheckIn: checkInText
        case nil: genericText
        }
    }

    private var routeText: Wording {
        switch self {
        case .invalid: ("That code didn't work", "Check the route code and try again.")
        case .expired: ("This route code has expired", "Ask the school or the driver for a current route code.")
        case .wrongPurpose:
            ("That isn't a route code", "Joining a route needs a route code from the school or the driver.")
        case .alreadyUsed:
            ("This route code can't be used again", "Ask the school or the driver for a current route code.")
        case .unavailable: ("This code can't be used right now", "Try again later, or ask the school.")
        }
    }

    private var guardianText: Wording {
        switch self {
        case .invalid: ("That code didn't work", "Check the guardian code from the school and try again.")
        case .expired: ("This guardian code has expired", "Ask the school for a new guardian code for your child.")
        case .wrongPurpose:
            ("That isn't a guardian code",
             "Connecting to your child needs the guardian code the school gave you for that child.")
        case .alreadyUsed:
            ("This guardian code was already used", "Guardian codes work once. Ask the school for a new one.")
        case .unavailable: ("This code can't be used right now", "Ask the school for help.")
        }
    }

    private var checkInText: Wording {
        let fallback = "Scan the current code on the bus screen, or ask the driver to record you."
        return switch self {
        case .invalid:
            ("That code didn't work",
             "Scan the check-in code on the bus screen again, or ask the driver to record you.")
        case .expired: ("This check-in code has expired", fallback)
        case .wrongPurpose:
            ("That isn't a check-in code",
             "Checking in needs the code on the bus screen. You can also ask the driver to record you.")
        case .alreadyUsed: ("This check-in code was already used", fallback)
        case .unavailable: ("Check-in isn't available right now", "Ask the driver to record you.")
        }
    }

    private var genericText: Wording {
        switch self {
        case .invalid: ("That code didn't work", "Check the code and try again.")
        case .expired: ("This code has expired", "Ask whoever gave you the code for a new one.")
        case .wrongPurpose: ("That's a different kind of code", "This code is for something else.")
        case .alreadyUsed: ("This code was already used", "Ask whoever gave you the code for a new one.")
        case .unavailable: ("This code can't be used right now", "Try again later.")
        }
    }
}

struct EligibleStop: Sendable, Equatable, Identifiable {
    let id: String
    let label: String
    let sequence: Int
    let instructions: String?
}

enum EnrollmentRelationship: String, Sendable, Equatable {
    case student, guardian

    var title: String { self == .guardian ? "Guardian access" : "Student's own account" }
}

struct EnrollmentApplicantAccount: Sendable, Equatable, Decodable {
    let displayName: String?
    let verifiedEmail: String?
}

struct InvitationPreview: Sendable, Equatable {
    let routeLabel: String
    let towardSchool: Bool
    let expiresAt: Date
    let stops: [EligibleStop]
    var applicantAccount: EnrollmentApplicantAccount?
}

enum PreviewResult: Sendable, Equatable {
    case ready(InvitationPreview)
    case problem(TokenProblem)
    case signedOut
    case notPermitted
}

enum CheckInSource: String, Sendable, Equatable {
    case studentQrClaim = "student_qr_claim"
    case staffRecorded = "staff_recorded"
    case staffCorrection = "staff_correction"

    /// Plain words for where the record came from. A scan is a claim, not proof of boarding.
    var familyText: String {
        switch self {
        case .studentQrClaim: "your scan"
        case .staffRecorded: "recorded by staff"
        case .staffCorrection: "corrected by staff"
        }
    }
}

struct CheckInRecord: Sendable, Equatable {
    let id: String
    let boarded: Bool
    let source: CheckInSource
    let recordedAt: Date

    /// One recorded event: what was recorded, when and by whom, in the words staff and trip
    /// records use. It never says where the student is now: a boarding record is not
    /// occupancy, and "not boarded" is not "off the bus" (matches family web, #161).
    func familyLine(time: String) -> String {
        let what = !boarded ? "Recorded as not boarded"
            : source == .studentQrClaim ? "Checked in" : "Boarding recorded"
        if let originalRecordedAt {
            let amended = recordedAt.formatted(date: .abbreviated, time: .shortened)
            let original = originalRecordedAt.formatted(date: .abbreviated, time: .shortened)
            return "\(what) · Historical amendment by staff \(amended). Original record \(original)."
        }
        return "\(what) at \(time), \(source.familyText)"
    }
    /// Server acceptance time orders corrections, including actions captured offline.
    let receivedAt: Date?
    let originalRecordedAt: Date?

    init(id: String, boarded: Bool, source: CheckInSource, recordedAt: Date,
         receivedAt: Date? = nil, originalRecordedAt: Date? = nil) {
        self.id = id
        self.boarded = boarded
        self.source = source
        self.recordedAt = recordedAt
        self.receivedAt = receivedAt
        self.originalRecordedAt = originalRecordedAt
    }
}

enum CommandOutcome: Sendable, Equatable {
    /// The server has the request (`submitted`).
    case sent
    /// A check-in the server recorded now, or had already recorded.
    case recorded(CheckInRecord, alreadyRecorded: Bool)
    case problem(TokenProblem)
    case refused(code: String, message: String)
    case signedOut
    case notPermitted
    /// No readable answer: the request may or may not have arrived. Retry with the same requestId.
    case unconfirmed
}

enum RequestStatus: String, Sendable, Equatable {
    case pending, approved, rejected

    var text: String {
        switch self {
        case .pending: "Waiting for the school"
        case .approved: "Approved"
        case .rejected: "Not approved"
        }
    }
}

struct EnrollmentRequestItem: Sendable, Equatable, Identifiable {
    let id: String
    let studentName: String
    let routeLabel: String
    let requestedStopLabel: String?
    let status: RequestStatus
    let submittedAt: Date
    let decisionReason: String?
    var relationship: EnrollmentRelationship?
    var requestedDirection: TripDirection?
}

struct LinkRequestItem: Sendable, Equatable, Identifiable {
    let id: String
    let status: RequestStatus
    let submittedAt: Date
    let studentDisplayName: String?
    let decisionReason: String?
}

struct RequestsSnapshot: Sendable, Equatable {
    let enrollment: [EnrollmentRequestItem]
    let links: [LinkRequestItem]
}

/// One of the signed-in student's own approved assignments.
struct OwnAssignment: Sendable, Hashable, Identifiable {
    let id: String
    let routeLabel: String
    var studentLabel: String?
    var direction: TripDirection?
    var stopLabel: String?

    var tripTitle: String { "\(direction?.title ?? "Direction unavailable") · \(routeLabel)" }
}

extension OwnAssignment {
    init(_ assignment: AssignmentSummary, in assignments: [AssignmentSummary]) {
        self.init(id: assignment.assignmentId, routeLabel: assignment.routeLabel,
                  studentLabel: ChildTrips.label(for: assignment, in: assignments),
                  direction: assignment.direction, stopLabel: assignment.stopLabel)
    }
}

/// The active run on an assignment's route and its current record.
struct TripCheckIn: Sendable, Equatable {
    let runId: String?
    let record: CheckInRecord?
}

struct EnrollmentRequestInput: Sendable, Equatable {
    let requestId: String
    let token: String
    let studentName: String
    let address: String
    /// nil asks the school to choose (manual review).
    let stopId: String?
    let note: String?
    var relationship: EnrollmentRelationship?
    var applicantName: String?
}

enum EnrollmentAccessError: Error, Equatable {
    case signedOut
    case notPermitted
}
