import XCTest

/// Fictional subscriptions exercise first-use navigation through the real signed-in shell.
@MainActor
final class FamilyAccessUITests: XCTestCase {
    func testStudentCanOpenRouteInvitationDirectlyFromTrack() {
        let app = launch(variant: "empty")
        defer { app.terminate() }
        app.buttons["Join a route"].tap()
        XCTAssertTrue(app.navigationBars["Join a route"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["Route invitation code"].exists)
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        capture("first-use-route-invitation", app: app)
    }

    func testGuardianCanOpenStudentLinkDirectlyFromTrack() {
        let app = launch(variant: "empty")
        defer { app.terminate() }
        app.buttons["Link a student"].tap()
        XCTAssertTrue(app.navigationBars["Link a student"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["Guardian invitation code"].exists)
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        capture("first-use-guardian-invitation", app: app)
    }

    func testRelaunchWhilePendingKeepsSchoolDecisionAndHistoryReachable() {
        let app = launch(variant: "normal")
        XCTAssertTrue(app.staticTexts["Waiting for the school"].waitForExistence(timeout: 5))
        app.terminate()
        app.launch()
        defer { app.terminate() }
        XCTAssertTrue(app.staticTexts["Waiting for the school"].waitForExistence(timeout: 10))
        capture("first-use-pending-after-relaunch", app: app)
        app.buttons["View my requests"].tap()
        XCTAssertTrue(app.navigationBars["My requests"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts.matching(identifier: "Alex Fictional").firstMatch.exists)
        XCTAssertFalse(app.buttons["Check in"].exists)
    }

    func testRequestFailureDoesNotClaimNoRequestsAndCanRecover() {
        let app = launch(variant: "requestsRetry")
        defer { app.terminate() }
        XCTAssertTrue(app.staticTexts["Couldn't check your requests"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["View my requests"].exists)
        app.buttons["Try requests again"].tap()
        XCTAssertTrue(app.staticTexts["Waiting for the school"].waitForExistence(timeout: 5))
        capture("first-use-requests-recovered", app: app)
    }

    private func launch(variant: String) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-ITSSBScenario", "accessUnavailable", "-ITSSBEnrollmentVariant", variant]
        app.launch()
        XCTAssertTrue(app.scrollViews["family-access-setup"].waitForExistence(timeout: 15))
        return app
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
