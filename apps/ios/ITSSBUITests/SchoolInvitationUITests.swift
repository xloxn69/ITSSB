import XCTest

@MainActor
final class SchoolInvitationUITests: ITSSBUITestCase {
    func testRouteInvitationSurvivesSignInAndStillRequiresReview() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = [
            "-ITSSBAuthScenario", "code", "-ITSSBTestInvitation",
            "https://example.invalid/join?token=DEMX-7K2M-9QXR-4TVW-8ZPN"
        ]
        app.launch()
        XCTAssertTrue(app.staticTexts["Sign in to review your school invitation."].firstMatch
            .waitForExistence(timeout: 15))
        let code = app.textFields.matching(NSPredicate(format: "placeholderValue == %@", "6-digit code")).firstMatch
        XCTAssertTrue(code.waitForExistence(timeout: 5))
        code.tap()
        code.typeText("123456")
        app.buttons["Verify and sign in"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Route invitation"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        capture("school-link-after-sign-in", app: app)
        app.buttons["Use invitation"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Join a route"].firstMatch.waitForExistence(timeout: 5))
        let draft = app.textFields["invitation.manual.route"].firstMatch
        XCTAssertTrue(draft.waitForExistence(timeout: 5))
        XCTAssertEqual(draft.value as? String, "DEMX-7K2M-9QXR-4TVW-8ZPN")
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
    }

    func testGuardianInvitationFillsItsOwnDraftWithoutSending() {
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBEnrollmentScreen", "home", "-ITSSBTestInvitation",
                               "https://example.invalid/link?token=MMMM-NNNN-PPPP-QQQQ-RRRR"]
        app.launch()
        XCTAssertTrue(app.navigationBars["Guardian invitation"].firstMatch.waitForExistence(timeout: 15))
        app.buttons["Use invitation"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Link a student"].firstMatch.waitForExistence(timeout: 5))
        let draft = app.textFields["invitation.manual.guardian"].firstMatch
        XCTAssertTrue(draft.waitForExistence(timeout: 5))
        XCTAssertEqual(draft.value as? String, "MMMM-NNNN-PPPP-QQQQ-RRRR")
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
    }

    func testTrackShortcutReplacesInvitationReviewInBackStack() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = [
            "-ITSSBScenario", "accessUnavailable", "-ITSSBEnrollmentVariant", "empty",
            "-ITSSBTestInvitation", "https://example.invalid/link?token=MMMM-NNNN-PPPP-QQQQ-RRRR"
        ]
        app.launch()
        XCTAssertTrue(app.navigationBars["Guardian invitation"].firstMatch.waitForExistence(timeout: 15))
        app.buttons["tab-track"].firstMatch.tap()
        let setup = app.scrollViews["family-access-setup"].firstMatch
        let join = setup.buttons["Join a route"].firstMatch
        XCTAssertTrue(join.waitForExistence(timeout: 5))
        join.tap()

        let draft = app.navigationBars["Join a route"].firstMatch
        XCTAssertTrue(draft.waitForExistence(timeout: 5))
        let back = draft.buttons["BackButton"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 5))
        back.tap()
        XCTAssertTrue(app.navigationBars["My route"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Route actions"].firstMatch.isHittable)
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
