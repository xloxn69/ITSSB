import XCTest

/// Fictional approved guidance and enrollment direction through installed screens.
@MainActor
final class StopGuidanceUITests: ITSSBUITestCase {
    func testApprovedInstructionsRemainAvailableInStopDetails() {
        let app = launch(["-ITSSBEnrollmentScreen", "home"])
        XCTAssertTrue(app.buttons["approved-stop-details"].firstMatch.waitForExistence(timeout: 15))
        let instructions = app.staticTexts["North corner beside the fictional library"].firstMatch
        reveal(instructions, app: app)
        XCTAssertTrue(instructions.isHittable)
        capture("school-stop-guidance-route", app: app)
        let stopLink = app.buttons["approved-stop-details"].firstMatch
        reveal(stopLink, app: app, scrollingUp: false)
        XCTAssertTrue(stopLink.isHittable)
        stopLink.tap()
        XCTAssertTrue(app.navigationBars["Oak & Pine"].firstMatch.waitForExistence(timeout: 5))
        reveal(instructions, app: app)
        XCTAssertTrue(instructions.isHittable)
        capture("school-stop-guidance-detail", app: app)
    }

    func testHomewardEnrollmentUsesDropOffStop() {
        let app = launch(["-ITSSBEnrollmentScreen", "joinForm", "-ITSSBEnrollmentVariant", "homeward"])
        XCTAssertTrue(app.navigationBars["Join a route"].firstMatch.waitForExistence(timeout: 15))
        let dropOff = app.staticTexts["Drop-off stop"].firstMatch
        reveal(dropOff, app: app)
        XCTAssertTrue(dropOff.isHittable)
        XCTAssertFalse(app.staticTexts["Pickup stop"].exists)
        capture("school-stop-guidance-homeward-enrollment", app: app)
    }

    private func launch(_ arguments: [String]) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = arguments
        app.launch()
        return app
    }

    private func reveal(_ element: XCUIElement, app: XCUIApplication, scrollingUp: Bool = true) {
        for _ in 0..<4 {
            if element.exists && element.isHittable { return }
            if scrollingUp { app.swipeUp() } else { app.swipeDown() }
        }
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
