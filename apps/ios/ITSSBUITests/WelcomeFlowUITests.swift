import XCTest

/// Fictional sign-in exercises the real welcome, email and verification views without a network.
@MainActor
final class WelcomeFlowUITests: XCTestCase {
    func testWelcomeContinuesThroughEmailAndCanCorrectTheAddress() {
        let app = launch("welcome")
        let start = app.buttons["Get started"].firstMatch
        XCTAssertTrue(start.waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["Sign in"].firstMatch.isHittable)
        capture("welcome-actions", app: app)
        start.tap()
        let email = app.textFields["Email address"].firstMatch
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        email.tap()
        email.typeText("family@example.com")
        let send = app.buttons["Email me a code"].firstMatch
        reveal(send, in: app)
        send.tap()
        XCTAssertTrue(app.staticTexts["Check your email"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Enter the code we sent to family@example.com."].exists)
        XCTAssertTrue(app.textFields["Code"].firstMatch.exists)
        capture("welcome-code-step", app: app)
        let changeEmail = app.buttons["Use a different email"].firstMatch
        reveal(changeEmail, in: app)
        changeEmail.tap()
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        XCTAssertFalse(app.textFields["Code"].exists)
    }

    func testLargestTextWelcomeKeepsBothActionsReachable() {
        let app = launch("welcome", largestText: true)
        let start = app.buttons["Get started"].firstMatch
        XCTAssertTrue(start.waitForExistence(timeout: 15))
        reveal(app.buttons["Sign in"].firstMatch, in: app)
        XCTAssertTrue(start.isHittable)
        capture("welcome-largest-text-actions", app: app)
        app.buttons["Sign in"].firstMatch.tap()
        XCTAssertTrue(app.textFields["Email address"].waitForExistence(timeout: 5))
        reveal(app.buttons["Email me a code"].firstMatch, in: app)
        capture("email-largest-text-action", app: app)
    }

    func testLargestTextCodeKeepsDestinationErrorAndRecovery() {
        let app = launch("codeWrong", largestText: true)
        XCTAssertTrue(app.staticTexts["Check your email"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["Enter the code we sent to sam.example@example.com."].exists)
        XCTAssertTrue(app.staticTexts["That code isn't right. Check the email and try again."].exists)
        let recovery = app.buttons["Use a different email"].firstMatch
        reveal(recovery, in: app)
        capture("code-largest-text-recovery", app: app)
        recovery.tap()
        XCTAssertTrue(app.textFields["Email address"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.textFields["Code"].exists)
    }

    private func launch(_ scenario: String, largestText: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBAuthScenario", scenario]
        if largestText {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        app.launch()
        return app
    }

    private func reveal(_ element: XCUIElement, in app: XCUIApplication) {
        let scroll = app.scrollViews.firstMatch
        for _ in 0..<6 where !element.isHittable { scroll.swipeUp() }
        XCTAssertTrue(element.isHittable)
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
