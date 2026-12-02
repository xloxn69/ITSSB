import XCTest

/// A changed route code can never send the route checked under the previous code (A2-IOS-01).
@MainActor
final class JoinCodeChangeUITests: ITSSBUITestCase {
    func testChangingTheCheckedCodeClearsItsRouteAndStop() {
        let app = launchJoin()
        let field = app.textFields["invitation.manual.route"].firstMatch
        enter("ABCD-EFGH-JKMN-PQRS-TVWX", into: field, app: app)
        checkCode(app)
        XCTAssertTrue(app.staticTexts["Route 17 Morning"].waitForExistence(timeout: 5))
        let oak = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Oak & Pine")).firstMatch
        scrollTo(oak, app: app)
        oak.tap()
        XCTAssertTrue(oak.isSelected)
        // Complete every other field, so only the stop can keep Send disabled after the change.
        for (label, text) in [("Student's name", "Alex Fictional"), ("Home address", "12 Fictional Lane")] {
            let field = app.textFields[label].firstMatch
            scrollTo(field, app: app)
            enter(text, into: field, app: app)
        }
        let sendA = app.buttons["Send request"]
        scrollTo(sendA, app: app)
        XCTAssertTrue(sendA.isEnabled, "The reviewed invitation A is ready to send")

        // Type a different invitation without checking it: the old route and stop are gone.
        scrollTo(field, app: app)
        enter("AFTN-2345-6789-ABCD-EFGH", into: field, app: app, replacing: true)
        XCTAssertFalse(app.staticTexts["Route 17 Morning"].waitForExistence(timeout: 2))
        XCTAssertFalse(app.buttons["Send request"].exists)
        capture("join-code-changed", app: app)

        checkCode(app)
        XCTAssertTrue(app.staticTexts["Route 17 Afternoon"].waitForExistence(timeout: 5))
        let cedar = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Cedar Park")).firstMatch
        scrollTo(cedar, app: app)
        XCTAssertFalse(cedar.isSelected)
        let send = app.buttons["Send request"]
        scrollTo(send, app: app)
        XCTAssertFalse(send.isEnabled)
        capture("join-code-rechecked", app: app)
    }

    func testReformattingTheSameCodeKeepsTheReviewedRoute() {
        let app = launchJoin()
        let field = app.textFields["invitation.manual.route"].firstMatch
        enter("ABCD-EFGH-JKMN-PQRS-TVWX", into: field, app: app)
        checkCode(app)
        XCTAssertTrue(app.staticTexts["Route 17 Morning"].waitForExistence(timeout: 5))
        enter("abcdefghjkmnpqrstvwx", into: field, app: app, replacing: true)
        XCTAssertTrue(app.staticTexts["Route 17 Morning"].exists)
    }

    private func launchJoin() -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        // Camera denied keeps the manual code field in view without a scanner sheet.
        app.launchArguments = ["-ITSSBEnrollmentScreen", "joinScan", "-ITSSBEnrollmentVariant", "cameraDenied"]
        app.launch()
        XCTAssertTrue(app.navigationBars["Join a route"].firstMatch.waitForExistence(timeout: 15))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "I'm a student")).firstMatch.tap()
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

    private func checkCode(_ app: XCUIApplication) {
        let check = app.buttons["Check code"].firstMatch
        XCTAssertTrue(check.waitForExistence(timeout: 5))
        scrollTo(check, app: app)
        settle(check)
        check.tap()
    }

    /// Closing the keyboard lowers the whole sheet with an animation, and a tap computed
    /// mid-animation lands beside the button. Each frame read is a fresh accessibility
    /// snapshot, so this waits for real layout without a clock.
    private func settle(_ element: XCUIElement) {
        var last = element.frame
        var unchanged = 0
        for _ in 0..<30 {
            let now = element.frame
            unchanged = now == last ? unchanged + 1 : 0
            if unchanged >= 2, element.isHittable { return }
            last = now
        }
        XCTFail("\(element) kept moving")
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
