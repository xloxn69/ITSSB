import XCTest

/// A failed trip read recovers on the same screen (A2-IOS-03), without a network.
@MainActor
final class CheckInReadRetryUITests: ITSSBUITestCase {
    func testSameNamedTripsKeepSeparateDirectionsAndReceipts() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBEnrollmentScreen", "checkIn", "-ITSSBEnrollmentVariant", "checkInDirections"]
        app.launch()
        let schoolward = app.buttons["check-in-trip-demo_assignment_001"].firstMatch
        let homeward = app.buttons["check-in-trip-demo_assignment_homeward"].firstMatch
        XCTAssertTrue(schoolward.waitForExistence(timeout: 15))
        XCTAssertTrue(homeward.exists)
        XCTAssertTrue(schoolward.label.contains("To school"))
        XCTAssertTrue(homeward.label.contains("From school"))
        capture("check-in-direction-picker", app: app)
        homeward.tap()
        assertTrip("demo_assignment_homeward", direction: "From school", stop: "Maple Court", in: app)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Checked in at"))
            .firstMatch.exists)
        XCTAssertFalse(app.textFields["Or type the check-in code"].exists)
        capture("check-in-homeward-receipt", app: app)

        app.navigationBars["Check in on the bus"].buttons.firstMatch.tap()
        XCTAssertTrue(schoolward.waitForExistence(timeout: 5))
        schoolward.tap()
        assertTrip("demo_assignment_001", direction: "To school", stop: "Oak & Pine", in: app)
        XCTAssertTrue(app.textFields["Or type the check-in code"].exists)
    }

    func testFailedTripReadRecoversWithTryAgain() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBEnrollmentScreen", "checkInRoute", "-ITSSBEnrollmentVariant", "tripReadRetry"]
        app.launch()
        XCTAssertTrue(app.staticTexts["Couldn't load this trip."].waitForExistence(timeout: 15))
        let retry = app.buttons["retry-trip-read"].firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 5))
        XCTAssertTrue(retry.isHittable)
        capture("check-in-read-failed", app: app)
        retry.tap()
        // The fictional source answers the second read with the current trip.
        XCTAssertTrue(app.textFields["Or type the check-in code"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["Couldn't load this trip."].exists)
        capture("check-in-read-recovered", app: app)
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func assertTrip(_ id: String, direction: String, stop: String, in app: XCUIApplication) {
        let header = app.descendants(matching: .any)["check-in-context-\(id)"].firstMatch
        XCTAssertTrue(header.waitForExistence(timeout: 10))
        XCTAssertTrue(header.label.contains(direction))
        XCTAssertTrue(header.label.contains(stop))
    }
}
