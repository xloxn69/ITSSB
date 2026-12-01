import XCTest

/// Installed layout checks use the same fictional trip at every sheet height.
@MainActor
final class TrackSheetUITests: XCTestCase {
    func testCollapsedSummaryFits() { assertFit(at: "collapsed") }
    func testMediumSummaryAndStopFit() { assertFit(at: "medium") }
    func testFullSummaryAndStopFit() { assertFit(at: "large") }

    private func assertFit(at height: String) {
        continueAfterFailure = false
        let app = XCUIApplication()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "eta", "-ITSSBSheet", height]
        app.launch()
        let summary = trackingSummary(in: app)
        XCTAssertTrue(summary.waitForExistence(timeout: 15))
        let trackTab = app.buttons["Track"].firstMatch
        XCTAssertTrue(trackTab.waitForExistence(timeout: 5))
        assertSummaryFits(summary, app: app)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Updated "))
            .firstMatch.exists)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Estimate made "))
            .firstMatch.exists)
        let stop = trackingStop(in: app)
        if height == "collapsed" {
            XCTAssertFalse(stop.exists)
            XCTAssertFalse(app.buttons["Check in"].exists)
        } else {
            XCTAssertTrue(stop.exists)
            if height == "medium" { XCTAssertTrue(stop.isHittable) }
        }
        capture("track-fit-\(height)", app: app)
    }

    func testCollapsingAfterScrollReturnsToTheSummary() {
        continueAfterFailure = false
        let app = XCUIApplication()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "eta", "-ITSSBSheet", "large",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        let sheet = app.scrollViews["persistent-map-sheet"].firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout: 15))
        let summary = trackingSummary(in: app)
        XCTAssertTrue(summary.waitForExistence(timeout: 5))
        let stop = trackingStop(in: app)
        let initialStopY = stop.frame.minY
        let scroll = app.scrollViews.firstMatch
        scroll.swipeUp()
        XCTAssertLessThan(stop.frame.minY, initialStopY, "The test must scroll real content before collapsing.")
        capture("track-fit-content-scrolled", app: app)
        let grabber = app.buttons["Sheet Grabber"].firstMatch
        XCTAssertTrue(grabber.waitForExistence(timeout: 5))
        let start = grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95))
        start.press(forDuration: 0.1, thenDragTo: end)
        // A first-run system notification interrupted this gesture in installed CI.
        // Dismiss only that observed banner, then keep the same collapse and fit assertions.
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let banner = system.staticTexts["Ready for Apple Intelligence"].firstMatch
        if banner.exists { banner.swipeUp() }
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: stop)
        waitForExpectations(timeout: 5)
        assertSummaryFits(summary, app: app)
        capture("track-fit-scrolled-then-collapsed", app: app)
    }

    func testAccessibilityExpansionKeepsAccountReachable() {
        continueAfterFailure = false
        let app = XCUIApplication()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "eta", "-ITSSBSheet", "collapsed",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        let summary = trackingSummary(in: app)
        XCTAssertTrue(summary.waitForExistence(timeout: 15))
        assertSummaryFits(summary, app: app)
        let stop = trackingStop(in: app)
        XCTAssertFalse(stop.exists)
        let grabber = app.buttons["Sheet Grabber"].firstMatch
        XCTAssertTrue(grabber.waitForExistence(timeout: 5))
        let start = grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1))
        start.press(forDuration: 0.1, thenDragTo: end)
        XCTAssertTrue(stop.waitForExistence(timeout: 5))
        let account = app.buttons["sheet-account"].firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 5))
        XCTAssertTrue(account.isHittable)
        capture("track-fit-accessibility-expanded-account", app: app)
        account.tap()
        assertAccountOpens(app)
    }

    func testAccessibilityNotificationExpansionKeepsAccountReachable() {
        continueAfterFailure = false
        let app = XCUIApplication()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "eta", "-ITSSBSheet", "collapsed",
                               "-ITSSBOpen", "notificationTrip",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        let stop = trackingStop(in: app)
        XCTAssertTrue(stop.waitForExistence(timeout: 15))
        let account = app.buttons["sheet-account"].firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 5))
        XCTAssertTrue(account.isHittable)
        capture("track-fit-accessibility-notification-account", app: app)
        account.tap()
        assertAccountOpens(app)
    }

    private func assertAccountOpens(_ app: XCUIApplication) {
        XCTAssertTrue(app.navigationBars["Account"].firstMatch.waitForExistence(timeout: 5))
        let form = app.collectionViews.firstMatch
        XCTAssertTrue(form.waitForExistence(timeout: 5))
        let signOut = app.buttons["Sign out"].firstMatch
        // Form creates its offscreen rows lazily; large text puts this action below the initial viewport.
        for _ in 0..<6 {
            if signOut.exists, signOut.isHittable { break }
            form.swipeUp()
        }
        XCTAssertTrue(signOut.exists)
        XCTAssertTrue(signOut.isHittable)
        capture("track-fit-accessibility-account-sign-out", app: app)
    }

    private func trackingSummary(in app: XCUIApplication) -> XCUIElement {
        app.scrollViews["persistent-map-sheet"].firstMatch
            .otherElements["tracking-assignment-demo_assignment_001"].firstMatch
    }

    private func trackingStop(in app: XCUIApplication) -> XCUIElement {
        app.scrollViews["persistent-map-sheet"].firstMatch
            .staticTexts["track-stop-detail"].firstMatch
    }

    private func assertSummaryFits(_ summary: XCUIElement, app: XCUIApplication) {
        let sheet = app.scrollViews["persistent-map-sheet"].firstMatch
        let age = summary.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Estimate made ")).firstMatch
        // Measure this settled layout once; each frame access performs another accessibility query.
        let sheetFrame = sheet.frame
        let appFrame = app.frame
        let trackTabTop = app.buttons["Track"].firstMatch.frame.minY
        for element in [summary, summary.staticTexts["Sam Example"], age] {
            let frame = element.frame
            XCTAssertGreaterThan(frame.height, 0)
            XCTAssertTrue(element.isHittable)
            XCTAssertGreaterThanOrEqual(frame.minY, max(sheetFrame.minY, appFrame.minY))
            XCTAssertGreaterThanOrEqual(frame.minX, appFrame.minX)
            XCTAssertLessThanOrEqual(frame.maxX, appFrame.maxX)
            XCTAssertLessThanOrEqual(frame.maxY, trackTabTop)
        }
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
