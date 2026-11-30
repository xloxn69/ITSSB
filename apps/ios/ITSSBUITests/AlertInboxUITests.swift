import XCTest

/// Installed-app interaction acceptance with fictional siblings and two trip directions.
@MainActor
final class AlertInboxUITests: XCTestCase {
    func testExactTripAndReadMarkSurviveRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        defer { app.terminate() }
        let arguments = ["-ITSSBScenario", "inboxContext", "-ITSSBTab", "alerts"]
        let namespace = UUID().uuidString
        app.launchEnvironment["ITSSB_INBOX_FIXTURE_NAMESPACE"] = namespace
        app.launchArguments = arguments
        app.launch()

        let alertId = "inbox-alert-inbox_0_inbox_sam_pm_\(namespace)"
        let row = app.buttons[alertId]
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        XCTAssertTrue(row.label.contains("Sam Example"))
        XCTAssertTrue(row.label.contains("From school"))
        XCTAssertTrue(row.label.contains("Route 4"))
        XCTAssertTrue(row.label.contains("Unread"))
        capture("inbox-before-open", app: app)
        row.tap()

        let currentTrip = app.buttons["View current trip"]
        XCTAssertTrue(currentTrip.waitForExistence(timeout: 10))
        capture("inbox-opened-detail", app: app)
        assertDetailContains("Sam Example", app: app)
        assertDetailContains("From school", app: app)
        assertDetailContains("Route 4", app: app)
        currentTrip.tap()
        let selected = app.descendants(matching: .any)
            .matching(identifier: "tracking-assignment-inbox_sam_pm").firstMatch
        XCTAssertTrue(selected.waitForExistence(timeout: 10))
        capture("inbox-exact-trip", app: app)

        app.terminate()
        app.launchArguments = arguments
        app.launch()
        let readRow = app.buttons[alertId]
        XCTAssertTrue(readRow.waitForExistence(timeout: 15))
        XCTAssertFalse(readRow.label.contains("Unread"))
        XCTAssertTrue(readRow.label.contains("Read"))
        capture("inbox-read-after-relaunch", app: app)
    }

    private func assertDetailContains(_ text: String, app: XCUIApplication) {
        // LabeledContent can expose its value on the combined row instead of a separate StaticText.
        let matching = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)
        )
        XCTAssertTrue(matching.firstMatch.exists, "Missing \(text) in alert detail.\n\(app.debugDescription)")
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
