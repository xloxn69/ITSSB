import XCTest

/// A failed trip read recovers on the same screen (A2-IOS-03), without a network.
@MainActor
final class CheckInReadRetryUITests: ITSSBUITestCase {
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
}
