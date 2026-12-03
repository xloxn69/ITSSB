import Foundation

extension PreviewScenario {
    /// Fictional identity combinations; equal names are deliberately not identity keys.
    var contextAssignments: [AssignmentSummary]? {
        #if DEBUG
        if self == .inboxContext || self == .tripUpdates || self == .tripUpdateRetry {
            return AlertInboxFixtures.assignments
        }
        #endif
        guard self == .oneChildTrips || self == .sameNameChildren || self == .legacyTrips else { return nil }
        var first = PreviewFixtures.assignment
        if self == .sameNameChildren { first.familyLabel = "Sam A" }
        let afternoon = AssignmentSummary(
            assignmentId: "demo_assignment_home", relationship: first.relationship,
            studentDisplayName: first.studentDisplayName, routeLabel: "Route 4", stopLabel: first.stopLabel,
            studentId: first.studentId, direction: .fromSchool, familyLabel: first.familyLabel)
        var trips = [first, afternoon]
        if self == .sameNameChildren {
            trips.append(AssignmentSummary(
                assignmentId: "demo_assignment_sibling", relationship: .guardian,
                studentDisplayName: first.studentDisplayName, routeLabel: first.routeLabel,
                stopLabel: first.stopLabel, studentId: "demo_student_002", direction: .toSchool, familyLabel: "Sam B"))
        }
        if self == .legacyTrips {
            trips = trips.map { trip in
                var legacy = trip
                legacy.studentId = nil
                legacy.direction = nil
                return legacy
            }
        }
        return trips
    }
}
