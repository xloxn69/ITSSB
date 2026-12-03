import XCTest

/// Installed-page acceptance with fictional reads and drafts, without real sign-in or mutations.
@MainActor
final class TabLifecycleUITests: ITSSBUITestCase {
    func testReturningToFailedAlertsRecoversWithoutResettingOtherTabs() {
        let app = launch(["-ITSSBScenario", "inboxLoadFailure", "-ITSSBTab", "alerts"])
        XCTAssertTrue(app.staticTexts["Couldn't load alerts"].waitForExistence(timeout: 10))
        select("route", app: app)
        XCTAssertTrue(app.buttons["Route actions"].waitForExistence(timeout: 10))
        select("alerts", app: app)
        XCTAssertTrue(app.staticTexts["No alerts yet"].waitForExistence(timeout: 10))
        capture("tabs-alerts-recovered", app: app)
    }

    func testReturningToFailedFirstUseRechecksRequests() {
        let app = launch(["-ITSSBScenario", "accessUnavailable", "-ITSSBEnrollmentVariant", "requestsRetry"])
        XCTAssertTrue(app.staticTexts["Couldn't check your requests"].waitForExistence(timeout: 10))
        select("alerts", app: app)
        XCTAssertFalse(app.scrollViews["family-access-setup"].exists)
        select("track", app: app)
        XCTAssertTrue(app.staticTexts["Waiting for the school"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["View my requests"].isHittable)
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        capture("tabs-first-use-requests-recovered", app: app)
    }

    func testReselectingFailedAlertsRecoversInPlace() {
        let app = launch(["-ITSSBScenario", "inboxLoadFailure", "-ITSSBTab", "alerts"])
        XCTAssertTrue(app.staticTexts["Couldn't load alerts"].waitForExistence(timeout: 10))
        select("alerts", app: app)
        XCTAssertTrue(app.staticTexts["No alerts yet"].waitForExistence(timeout: 10))
    }

    func testTabSwitchKeepsGuardianDraftAndDismissesItsKeyboard() {
        let app = launch(["-ITSSBEnrollmentScreen", "link"])
        let code = app.textFields["Guardian invitation code"]
        XCTAssertTrue(code.waitForExistence(timeout: 10))
        code.tap()
        code.typeText("AAAA-BBBB-CCCC-DDDD-EEEE")
        XCTAssertEqual(code.value as? String, "AAAA-BBBB-CCCC-DDDD-EEEE")
        XCTAssertTrue(app.keyboards.firstMatch.exists)
        select("alerts", app: app)
        assertKeyboardHidden(app)
        XCTAssertTrue(app.buttons["tab-alerts"].isSelected)
        let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: code)
        XCTAssertEqual(XCTWaiter.wait(for: [hidden], timeout: 5), .completed,
                       "An offscreen form must be absent from accessibility traversal")
        select("route", app: app)
        XCTAssertTrue(code.waitForExistence(timeout: 10))
        XCTAssertEqual(code.value as? String, "AAAA-BBBB-CCCC-DDDD-EEEE")
        assertKeyboardHidden(app)
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        capture("tabs-retained-guardian-draft", app: app)
    }

    func testAlertDetailNavigationSurvivesTabSwitchAndRevalidation() {
        let app = XCUIApplication.itssb()
        continueAfterFailure = false
        addTeardownBlock { app.terminate() }
        let namespace = UUID().uuidString
        app.launchEnvironment["ITSSB_INBOX_FIXTURE_NAMESPACE"] = namespace
        app.launchArguments = ["-ITSSBScenario", "inboxContext", "-ITSSBTab", "alerts"]
        app.launch()
        let row = app.buttons["inbox-alert-inbox_0_inbox_sam_pm_\(namespace)"]
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        row.tap()
        XCTAssertTrue(app.buttons["View current trip"].waitForExistence(timeout: 10))
        select("route", app: app)
        select("alerts", app: app)
        XCTAssertTrue(app.buttons["View current trip"].waitForExistence(timeout: 10))
        let route = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "Route 4", "Route 4")).firstMatch
        XCTAssertTrue(route.exists)
        capture("tabs-retained-alert-detail", app: app)
    }

    func testApprovedStopNavigationSurvivesTabSwitch() {
        let app = launch(["-ITSSBEnrollmentScreen", "home"])
        let stop = app.buttons["approved-stop-details"].firstMatch
        XCTAssertTrue(stop.waitForExistence(timeout: 10))
        stop.tap()
        XCTAssertTrue(app.buttons["Walking directions in Maps"].firstMatch.waitForExistence(timeout: 10))
        select("alerts", app: app)
        select("route", app: app)
        XCTAssertTrue(app.buttons["Walking directions in Maps"].firstMatch.waitForExistence(timeout: 10))
        capture("tabs-retained-approved-stop", app: app)
    }

    func testRouteCheckInKeepsItsUnansweredCommandAcrossTabSwitch() {
        assertRetainedCheckIn(throughActions: false)
    }

    func testCheckInListKeepsItsUnansweredCommandAcrossTabSwitch() {
        assertRetainedCheckIn(throughActions: true)
    }

    private func assertRetainedCheckIn(throughActions: Bool) {
        let app = launch(["-ITSSBEnrollmentScreen", "home", "-ITSSBEnrollmentVariant", "checkInRetry"])
        if throughActions {
            app.buttons["Route actions"].tap()
            app.buttons["Check in"].tap()
            let route = app.buttons["check-in-trip-demo_assignment_001"]
            XCTAssertTrue(route.waitForExistence(timeout: 10))
            route.tap()
        } else {
            let checkIn = app.buttons["Check in on the bus"]
            let route = app.collectionViews.firstMatch
            XCTAssertTrue(route.waitForExistence(timeout: 10))
            // Drag from the lower list, below the route map preview, which keeps its own gestures.
            let start = route.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9))
            let end = route.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
            start.press(forDuration: 0.05, thenDragTo: end)
            XCTAssertTrue(checkIn.waitForExistence(timeout: 10))
            XCTAssertTrue(checkIn.isHittable)
            checkIn.tap()
        }
        let code = app.textFields["Or type the check-in code"]
        XCTAssertTrue(code.waitForExistence(timeout: 10))
        code.tap()
        code.typeText("AAAA-BBBB-CCCC-DDDD-EEEE")
        XCTAssertEqual(code.value as? String, "AAAA-BBBB-CCCC-DDDD-EEEE")
        let submit = app.buttons["submit-trip-check-in"]
        XCTAssertTrue(submit.isHittable)
        submit.tap()
        XCTAssertTrue(app.staticTexts["Not confirmed yet"].waitForExistence(timeout: 10))
        select("alerts", app: app)
        assertKeyboardHidden(app)
        select("route", app: app)
        XCTAssertTrue(app.staticTexts["Not confirmed yet"].waitForExistence(timeout: 10))
        XCTAssertEqual(code.value as? String, "AAAA-BBBB-CCCC-DDDD-EEEE")
        XCTAssertFalse(code.isEnabled)
        let retry = app.buttons["Try again"]
        XCTAssertTrue(retry.isHittable)
        retry.tap()
        // The fictional source refuses a new request identity, token or run.
        let recorded = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Checked in at"))
            .firstMatch
        XCTAssertTrue(recorded.waitForExistence(timeout: 10))
        XCTAssertTrue(recorded.label.contains("your scan"))
        XCTAssertFalse(app.staticTexts["Not confirmed yet"].exists)
        capture(throughActions ? "tabs-retained-list-check-in" : "tabs-retained-route-check-in", app: app)
    }

    func testAccountDismissalKeepsTheGuardianDraft() {
        let app = launch(["-ITSSBEnrollmentScreen", "link"])
        let field = app.textFields["Guardian invitation code"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("AAAA-BBBB-CCCC-DDDD-EEEE")
        XCTAssertEqual(field.value as? String, "AAAA-BBBB-CCCC-DDDD-EEEE")
        // The keyboard lifts the sheet over the map toolbar; Return lowers it so Account shows again.
        field.typeText("\n")
        assertKeyboardHidden(app)
        tapMapAccount(app)
        XCTAssertTrue(app.buttons["Done"].waitForExistence(timeout: 10))
        app.buttons["Done"].tap()
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        XCTAssertEqual(field.value as? String, "AAAA-BBBB-CCCC-DDDD-EEEE")
        assertKeyboardHidden(app)
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        capture("tabs-account-return-draft", app: app)
    }

    func testBackgroundReturnRecoversAlerts() {
        let app = launch(["-ITSSBScenario", "inboxLoadFailure", "-ITSSBTab", "alerts"])
        XCTAssertTrue(app.staticTexts["Couldn't load alerts"].waitForExistence(timeout: 10))
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(app.staticTexts["No alerts yet"].waitForExistence(timeout: 10))
        capture("tabs-alerts-after-background", app: app)
    }

    private func launch(_ arguments: [String]) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = arguments
        app.launch()
        XCTAssertTrue(app.buttons["tab-track"].firstMatch.waitForExistence(timeout: 15))
        return app
    }

    private func select(_ tab: String, app: XCUIApplication) {
        let button = app.buttons["tab-\(tab)"].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        XCTAssertTrue(button.isHittable)
        button.tap()
    }

    /// The sheet's presentation container answers accessibility hit tests over the map
    /// toolbar even where touches pass through, so `isHittable` is not the user's view.
    /// A real tap at the visible button proves it: the next step requires Account to open.
    private func tapMapAccount(_ app: XCUIApplication) {
        let account = app.buttons["map-account"].firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 5))
        XCTAssertTrue(app.frame.contains(account.frame), "The map's Account button must be on screen")
        account.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    private func assertKeyboardHidden(_ app: XCUIApplication) {
        let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"),
                                               object: app.keyboards.firstMatch)
        XCTAssertEqual(XCTWaiter.wait(for: [hidden], timeout: 5), .completed)
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
