import XCTest

/// Installed production screens backed by fictional facts and exact-command retry receipts.
@MainActor
final class TripUpdateUITests: ITSSBUITestCase {
    func testCancellationKeepsHistoricalFactsAndOpensItsExactApprovedTrip() {
        let app = launch("tripUpdates")
        defer { app.terminate() }
        let row = app.buttons["inbox-alert-update_1_0"]
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        XCTAssertTrue(row.label.contains("Trip cancelled"))
        XCTAssertTrue(row.label.contains("From school"))
        XCTAssertTrue(row.label.contains("Recorded"))
        XCTAssertFalse(row.label.contains("Estimated arrival"))
        capture("trip-updates-activity", app: app)
        row.tap()
        let current = app.buttons["View current trip"]
        XCTAssertTrue(current.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Earlier trip update"].firstMatch.exists)
        XCTAssertFalse(app.staticTexts["Estimated arrival"].exists)
        assertContent("2026-11-25", app: app)
        assertContent("America/New_York", app: app)
        capture("trip-updates-cancellation-detail", app: app)
        if !current.isHittable { app.swipeDown() }
        XCTAssertTrue(current.isHittable)
        current.tap()
        XCTAssertTrue(app.descendants(matching: .any)
            .matching(identifier: "tracking-assignment-inbox_sam_pm").firstMatch.waitForExistence(timeout: 10))
        capture("trip-updates-exact-assignment", app: app)
    }

    func testReplacementStartIsNotAnArrivalPromise() {
        let app = launch("tripUpdates")
        defer { app.terminate() }
        let row = app.buttons["inbox-alert-update_0_1"]
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        XCTAssertTrue(row.label.contains("Replacement trip started"))
        row.tap()
        XCTAssertTrue(app.buttons["View current trip"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["Estimated arrival"].exists)
        assertContent("2026-11-25", app: app)
        capture("trip-updates-replacement-detail", app: app)
    }

    func testSeparateOptInRetainsItsExactUnansweredChoiceUntilRetry() {
        let app = launch("tripUpdateRetry")
        defer { app.terminate() }
        let preferences = app.buttons["Preferences"]
        XCTAssertTrue(preferences.waitForExistence(timeout: 15))
        preferences.tap()
        let toggle = app.switches["trip-update-preference-inbox_sam_am"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        XCTAssertEqual(toggle.value as? String, "0")
        // The identified SwiftUI row contains the native switch beside its multiline label.
        let control = toggle.switches.firstMatch
        XCTAssertTrue(control.exists)
        if !control.isHittable { app.swipeUp() }
        XCTAssertTrue(control.isHittable)
        control.tap()
        let unanswered = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "enabled == false"), object: toggle)
        XCTAssertEqual(XCTWaiter.wait(for: [unanswered], timeout: 10), .completed)
        // List removes this row from accessibility after scrolling to its pending receipt.
        XCTAssertFalse(toggle.isEnabled)
        let retry = app.buttons["Retry save"].firstMatch
        for _ in 0..<3 {
            if retry.exists && retry.isHittable { break }
            app.swipeUp()
        }
        XCTAssertTrue(retry.waitForExistence(timeout: 10))
        XCTAssertTrue(retry.isHittable)
        assertContent("Trip updates requested: On. Last confirmed: Off.", app: app)
        capture("trip-updates-save-unconfirmed", app: app)
        retry.tap()
        // The fixture only acknowledges an identical identity and payload after the lost first answer.
        for _ in 0..<3 {
            if toggle.exists && toggle.isHittable { break }
            app.swipeDown()
        }
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        let confirmed = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "enabled == true AND value == '1'"), object: toggle)
        XCTAssertEqual(XCTWaiter.wait(for: [confirmed], timeout: 10), .completed)
        XCTAssertFalse(app.buttons["Retry save"].exists)
        let approaching = app.switches.matching(NSPredicate(format: "label BEGINSWITH %@",
                                                            "Alert me when the bus")).firstMatch
        XCTAssertEqual(approaching.value as? String, "0")
        capture("trip-updates-save-confirmed", app: app)
    }

    private func launch(_ scenario: String) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", scenario, "-ITSSBTab", "alerts"]
        app.launch()
        return app
    }
    private func assertContent(_ text: String, app: XCUIApplication) {
        let item = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
        if !item.exists { app.swipeUp() }
        XCTAssertTrue(item.exists)
    }
    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
