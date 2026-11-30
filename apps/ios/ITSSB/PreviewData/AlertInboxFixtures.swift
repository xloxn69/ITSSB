#if DEBUG
import Foundation

/// Fictional siblings sharing a stop, with morning and afternoon alert history.
enum AlertInboxFixtures {
    static let assignments = [
        AssignmentSummary(assignmentId: "inbox_sam_am", relationship: .guardian,
                          studentDisplayName: "Sam Example", routeLabel: "Route 17", stopLabel: "Oak & Pine",
                          studentId: "inbox_sam", direction: .toSchool),
        AssignmentSummary(assignmentId: "inbox_sam_pm", relationship: .guardian,
                          studentDisplayName: "Sam Example", routeLabel: "Route 4", stopLabel: "Oak & Pine",
                          studentId: "inbox_sam", direction: .fromSchool),
        AssignmentSummary(assignmentId: "inbox_riley_am", relationship: .guardian,
                          studentDisplayName: "Riley Example", routeLabel: "Route 17", stopLabel: "Oak & Pine",
                          studentId: "inbox_riley", direction: .toSchool)
    ]

    static let anchor = Date.now

    // A fresh identity per installed interaction test prevents old read marks from satisfying persistence checks.
    private static var identitySuffix: String {
        guard let value = ProcessInfo.processInfo.environment["ITSSB_INBOX_FIXTURE_NAMESPACE"],
              let namespace = UUID(uuidString: value) else { return "" }
        return "_\(namespace.uuidString)"
    }

    static var alerts: [AlertItem] {
        let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: anchor) ?? anchor
        return [anchor, yesterday].enumerated().flatMap { day, date in
            assignments.map { assignment in
                AlertItem(alertId: "inbox_\(day)_\(assignment.assignmentId)\(identitySuffix)",
                          assignmentId: assignment.assignmentId,
                          runId: day == 0 ? "demo_run_001" : "inbox_yesterday", stopLabel: "Oak & Pine",
                          createdAt: date, predictedArrivalAt: date.addingTimeInterval(360),
                          predictionGeneratedAt: date.addingTimeInterval(-10))
            }
        }
    }
}
#endif
