import XCTest
@testable import ITSSB

final class AlertInboxTests: XCTestCase {
    private func date(_ text: String) -> Date { ISO8601DateFormatter().date(from: text)! }

    private func calendar(_ zone: String) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zone)!
        return calendar
    }

    private func alert(_ id: String, assignment: String = "am", sent: String = "2026-11-30T00:02:00Z") -> AlertItem {
        let sent = date(sent)
        return AlertItem(alertId: id, assignmentId: assignment, runId: "historical_run", stopLabel: "Original stop",
                         createdAt: sent, predictedArrivalAt: sent.addingTimeInterval(360),
                         predictionGeneratedAt: sent.addingTimeInterval(-300))
    }

    private func assignment(_ id: String, student: String = "sam", direction: TripDirection? = .toSchool)
        -> AssignmentSummary {
        AssignmentSummary(assignmentId: id, relationship: .guardian, studentDisplayName: "Sam Example",
                          routeLabel: "Route 17", stopLabel: "Shared stop", studentId: student, direction: direction)
    }

    func testInboxUsesSentDayAndOrdersNewestFirstWithoutChangingHistoricalFacts() {
        let today = alert("b"), sameTime = alert("a")
        let yesterday = alert("yesterday", sent: "2026-11-29T23:59:00Z")
        let days = AlertInbox.days([yesterday, today, sameTime], calendar: calendar("UTC"))
        XCTAssertEqual(days.count, 2)
        XCTAssertEqual(days[0].alerts, [sameTime, today])
        XCTAssertEqual(days[1].alerts, [yesterday])
        XCTAssertEqual(days[0].id, date("2026-11-30T00:00:00Z"))
        XCTAssertEqual(days[0].alerts[0].predictionGeneratedAt, date("2026-11-29T23:57:00Z"))
        XCTAssertEqual(AlertInbox.days([sameTime, yesterday, today], calendar: calendar("UTC")).map(\.id),
                       days.map(\.id))
    }

    func testGroupingFollowsPhoneZoneAndDaylightSavingInsteadOfFixed24HourWindows() {
        let first = alert("first", sent: "2026-11-01T04:30:00Z")
        let last = alert("last", sent: "2026-11-02T04:30:00Z")
        let days = AlertInbox.days([first, last], calendar: calendar("America/New_York"))
        XCTAssertEqual(days.count, 1) // The fallback day is 25 hours long.
        XCTAssertEqual(days[0].alerts, [last, first])
        XCTAssertEqual(AlertInbox.days([first, last], calendar: calendar("UTC")).count, 2)
        XCTAssertTrue(AlertInbox.days([], calendar: calendar("UTC")).isEmpty)
    }

    func testSharedStopsKeepSameNameChildrenAndDirectionsDistinct() {
        let assignments = [assignment("am"), assignment("pm", direction: .fromSchool),
                           assignment("sibling", student: "riley")]
        let labels = assignments.map { AlertInbox.tripLabel(for: alert($0.id, assignment: $0.id),
                                                            assignments: assignments) }
        XCTAssertEqual(Set(labels).count, 3)
        XCTAssertTrue(labels[0]?.contains("To school") == true)
        XCTAssertTrue(labels[1]?.contains("From school") == true)
        XCTAssertNotEqual(labels[0], labels[2])
        XCTAssertEqual(AlertInbox.tripLabel(for: alert("am"), assignments: assignments.reversed()), labels[0])
    }

    func testMissingAssignmentNeverBorrowsAnotherChildsContextOrGuessesLegacyDirection() {
        XCTAssertNil(AlertInbox.tripLabel(for: alert("removed", assignment: "removed"),
                                         assignments: [assignment("am")]))
        let legacy = assignment("am", direction: nil)
        XCTAssertTrue(AlertInbox.tripLabel(for: alert("am"), assignments: [legacy])?
            .contains("Direction unavailable") == true)
        XCTAssertEqual(alert("am").stopLabel, "Original stop")
    }

    @MainActor
    func testReadStatusSurvivesReorderingAndDateGrouping() throws {
        let suite = "AlertInboxTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let marks = AlertReadMarks(defaults: defaults)
        let opened = alert("opened"), unread = alert("unread", sent: "2026-11-29T23:59:00Z")
        marks.markRead(opened.id)
        let days = AlertInbox.days([unread, opened], calendar: calendar("UTC"))
        XCTAssertTrue(marks.isRead(days[0].alerts[0].id))
        XCTAssertFalse(marks.isRead(days[1].alerts[0].id))
        XCTAssertTrue(AlertReadMarks(defaults: defaults).isRead(opened.id))
    }

    @MainActor
    func testHistoricalDetailWatchesOnlyItsOwnAssignment() async {
        let source = MockLiveRunSource()
        let item = alert("pm", assignment: "pm")
        let model = AlertDetailViewModel(alert: item, tracking: source)
        model.start()
        let started = await eventually { source.runContinuation("pm") != nil }
        XCTAssertTrue(started)
        XCTAssertNil(source.runContinuation("am"))
        source.runContinuation("pm")?.yield(.accessUnavailable(.notPermitted))
        let denied = await eventually { model.currency == .unknown }
        XCTAssertTrue(denied)
        XCTAssertEqual(model.alert, item)
        model.stop()
    }
}
