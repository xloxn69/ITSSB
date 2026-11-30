import XCTest

/// Installed-app interaction acceptance with fictional siblings and two trip directions.
@MainActor
final class AlertInboxUITests: XCTestCase {
    func testExactTripAndReadMarkSurviveRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let arguments = ["-ITSSBScenario", "inboxContext", "-ITSSBTab", "alerts"]
        // An argument-domain override starts this launch unread without changing fixture identities.
        // markRead writes the persistent domain, which the next launch reads without this override.
        app.launchArguments = arguments + ["-alerts.readIds", "()"]
        app.launch()

        let alertId = "inbox-alert-inbox_0_inbox_sam_pm"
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
        XCTAssertTrue(app.staticTexts["From school"].exists)
        XCTAssertTrue(app.staticTexts["Route 4"].exists)
        capture("inbox-opened-detail", app: app)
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

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
