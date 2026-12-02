import XCTest

/// A changed route code can never send the route checked under the previous code (A2-IOS-01).
@MainActor
final class JoinCodeChangeUITests: ITSSBUITestCase {
    func testChangingTheCheckedCodeClearsItsRouteAndStop() {
        let app = launchCheckedJoin()
        let oak = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Oak & Pine")).firstMatch
        scrollTo(oak, app: app)
        oak.tap()
        XCTAssertTrue(oak.isSelected)
        // Complete every other field, so the reviewed invitation A is ready to send.
        for (label, text) in [("Student's name", "Alex Fictional"), ("Home address", "12 Fictional Lane")] {
            let field = app.textFields[label].firstMatch
            scrollTo(field, app: app)
            enter(text, into: field, app: app)
        }
        let send = app.buttons["Send request"]
        scrollTo(send, app: app)
        XCTAssertTrue(send.isEnabled, "The reviewed invitation A is ready to send")
        capture("join-code-reviewed", app: app)

        // Type a different invitation without checking it: A's route, stop and Send are gone.
        let field = app.textFields["invitation.manual.route"].firstMatch
        scrollTo(field, app: app)
        enter("AFTN-2345-6789-ABCD-EFGH", into: field, app: app, replacing: true)
        XCTAssertFalse(app.staticTexts["Route 17 Morning"].exists)
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Oak & Pine")).firstMatch.exists)
        XCTAssertFalse(app.buttons["Send request"].exists)
        let check = app.buttons["Check code"].firstMatch
        XCTAssertTrue(check.waitForExistence(timeout: 5), "The new code must be checked before anything is sent")
        capture("join-code-changed", app: app)
    }

    func testReformattingTheSameCodeKeepsTheReviewedRoute() {
        let app = launchCheckedJoin()
        let field = app.textFields["invitation.manual.route"].firstMatch
        scrollTo(field, app: app)
        enter("demx7k2m9qxr4tvw8zpn", into: field, app: app, replacing: true)
        XCTAssertTrue(app.staticTexts["Route 17 Morning"].exists)
    }

    /// The real Join screen with invitation A (DEMX-…) already checked on appear, as when a
    /// family opens a scanned or typed code; the edits under test are typed by hand.
    private func launchCheckedJoin() -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBEnrollmentScreen", "joinForm"]
        app.launch()
        XCTAssertTrue(app.staticTexts["Route 17 Morning"].waitForExistence(timeout: 15))
        return app
    }

    private func enter(_ text: String, into field: XCUIElement, app: XCUIApplication, replacing: Bool = false) {
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        if replacing, let current = field.value as? String, !current.isEmpty {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count))
        }
        field.typeText(text)
        // Return closes the keyboard, so actions below the field (Check code) can be tapped.
        field.typeText("\n")
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"),
                                               object: app.keyboards.firstMatch)
        XCTAssertEqual(XCTWaiter.wait(for: [closed], timeout: 5), .completed)
    }

    private func scrollTo(_ element: XCUIElement, app: XCUIApplication) {
        var attempts = 0
        while !element.isHittable && attempts < 6 {
            app.swipeUp()
            attempts += 1
        }
        if !element.isHittable {
            attempts = 0
            while !element.isHittable && attempts < 6 {
                app.swipeDown()
                attempts += 1
            }
        }
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
