import XCTest

/// Fictional subscriptions exercise first-use navigation through the real signed-in shell.
@MainActor
final class FamilyAccessUITests: ITSSBUITestCase {
    func testStudentCanOpenRouteInvitationDirectlyFromTrack() {
        let (app, joinRoute) = launch(variant: "empty")
        joinRoute.tap()
        XCTAssertTrue(app.navigationBars["Join a route"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["invitation.manual.route"].firstMatch.exists)
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        capture("first-use-route-invitation", app: app)
    }

    func testGuardianCanOpenStudentLinkDirectlyFromTrack() {
        let app = launch(variant: "empty").app
        app.buttons["Link a student"].tap()
        XCTAssertTrue(app.navigationBars["Link a student"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["Guardian invitation code"].exists)
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        capture("first-use-guardian-invitation", app: app)
    }

    func testRelaunchWhilePendingKeepsSchoolDecisionAndHistoryReachable() {
        let app = launch(variant: "normal", scenario: "accessUnavailable").app
        let setup = app.scrollViews["family-access-setup"].firstMatch
        XCTAssertTrue(setup.staticTexts["Waiting for the school"].firstMatch.waitForExistence(timeout: 5))
        app.terminate()
        app.launch()
        XCTAssertTrue(setup.staticTexts["Waiting for the school"].firstMatch.waitForExistence(timeout: 10))
        capture("first-use-pending-after-relaunch", app: app)
        setup.buttons["View my requests"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["My requests"].firstMatch.waitForExistence(timeout: 5))
        let requests = app.descendants(matching: .any).matching(identifier: "family-requests-list").firstMatch
        XCTAssertTrue(requests.staticTexts.matching(NSPredicate(format: "label == %@", "Alex Fictional"))
            .firstMatch.exists)
        XCTAssertFalse(app.buttons["Check in"].firstMatch.exists)
    }

    func testRequestFailureDoesNotClaimNoRequestsAndCanRecover() {
        let app = launch(variant: "requestsRetry", scenario: "accessUnavailable").app
        XCTAssertTrue(app.staticTexts["Couldn't check your requests"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["View my requests"].exists)
        app.buttons["Try requests again"].tap()
        XCTAssertTrue(app.staticTexts["Waiting for the school"].waitForExistence(timeout: 5))
        capture("first-use-requests-recovered", app: app)
    }

    func testConfirmedEmptyAssignmentsKeepInvitationActions() {
        let app = launch(variant: "empty", scenario: "accessUnavailable").app
        XCTAssertTrue(app.staticTexts["No approved trips"].exists)
        XCTAssertTrue(app.buttons["Link a student"].isHittable)
        XCTAssertTrue(app.buttons["View my requests"].isHittable)
    }

    func testUnprovisionedAccountCanViewItsRequestsWithoutTrackingAccess() {
        let app = launch(variant: "normal").app
        let sheet = app.scrollViews["track-state-message"].firstMatch
        let title = sheet.staticTexts["Tracking not available"].firstMatch
        XCTAssertTrue(title.exists)
        let explanation = sheet.staticTexts["This account can't access the requested trip. "
                                            + "Your school can review or restore access."].firstMatch
        XCTAssertTrue(explanation.exists)
        let requests = sheet.buttons["View my requests"].firstMatch
        let explanationFrame = explanation.frame
        let titleFrame = title.frame
        let appFrame = app.frame
        let requestsFrame = requests.frame
        // The explanation must wrap rather than being compressed into the one-line ellipsis seen before.
        XCTAssertGreaterThan(explanationFrame.height, titleFrame.height)
        XCTAssertGreaterThanOrEqual(explanationFrame.minX, appFrame.minX)
        XCTAssertLessThanOrEqual(explanationFrame.maxX, appFrame.maxX)
        XCTAssertLessThanOrEqual(explanationFrame.maxY, requestsFrame.minY)
        XCTAssertFalse(app.buttons["Check in"].firstMatch.exists)
        XCTAssertTrue(requests.isHittable)
        capture("first-use-denied-before-requests", app: app)
        requests.tap()
        XCTAssertTrue(app.navigationBars["My requests"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts.matching(identifier: "Alex Fictional").firstMatch.exists)
    }

    func testUnprovisionedAccountCanReachInvitationsAtLargestText() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "accessDenied", "-ITSSBEnrollmentVariant", "empty",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        let scroll = app.scrollViews["track-state-message"].firstMatch
        XCTAssertTrue(scroll.staticTexts["Tracking not available"].firstMatch.waitForExistence(timeout: 15))
        let link = scroll.buttons.matching(identifier: "family-invitation-link").firstMatch
        for _ in 0..<4 where !link.isHittable || !scroll.frame.contains(link.frame) { scroll.swipeUp() }
        // Dismiss only the system setup banner observed during this installed flow.
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let banner = system.staticTexts["Ready for Apple Intelligence"].firstMatch
        if banner.exists { banner.swipeUp() }
        XCTAssertTrue(link.isHittable)
        XCTAssertTrue(scroll.frame.contains(link.frame), "The full invitation action should fit inside the scroll view")
        capture("first-use-denied-largest-text-actions", app: app)
        link.tap()
        XCTAssertTrue(app.navigationBars["Link a student"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["Guardian invitation code"].firstMatch.exists)
        XCTAssertFalse(app.staticTexts["Request sent"].firstMatch.exists)
    }

    private func launch(variant: String, scenario: String = "accessDenied")
        -> (app: XCUIApplication, joinRoute: XCUIElement) {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", scenario, "-ITSSBEnrollmentVariant", variant]
        app.launch()
        let root = scenario == "accessDenied" ? "track-state-message" : "family-access-setup"
        let sheet = app.scrollViews[root].firstMatch
        let joinRoute = sheet.buttons["family-invitation-join"].firstMatch
        XCTAssertTrue(joinRoute.waitForExistence(timeout: 15))
        XCTAssertTrue(joinRoute.isHittable)
        return (app, joinRoute)
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
