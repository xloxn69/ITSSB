import CoreGraphics
import XCTest

/// Installed layout checks use the same fictional trip at every sheet height.
@MainActor
final class TrackSheetUITests: ITSSBUITestCase {
    func testCollapsedSummaryFits() { assertFit(at: "collapsed") }
    func testMediumSummaryAndStopFit() { assertFit(at: "medium") }
    func testFullSummaryAndStopFit() { assertFit(at: "large") }

    func testNearbyBusLeadsTheTripSummary() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "atStop", "-ITSSBSheet", "medium"]
        app.launch()
        let summary = trackingSummary(in: app)
        XCTAssertTrue(summary.waitForExistence(timeout: 15))
        let progress = summary.staticTexts["Bus reported near your stop."].firstMatch
        XCTAssertTrue(progress.exists)
        let locationAge = summary.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Updated "))
            .firstMatch
        XCTAssertTrue(locationAge.exists)
        XCTAssertLessThan(progress.frame.minY, locationAge.frame.minY)
        XCTAssertFalse(app.staticTexts["Arrival estimate unavailable"].exists)
        XCTAssertTrue(app.buttons["Scan bus code"].exists)
        capture("track-near-stop-summary", app: app)
    }

    private func assertFit(at height: String) {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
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
        let app = XCUIApplication.itssb()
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
        sheet.swipeUp()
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
        let app = XCUIApplication.itssb()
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
        capture("track-fit-accessibility-expanded", app: app)
        collapseAndOpenMapAccount(app)
        assertAccountOpens(app)
    }

    func testAccessibilityNotificationExpansionKeepsAccountReachable() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "eta", "-ITSSBSheet", "collapsed",
                               "-ITSSBOpen", "notificationTrip",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        let stop = trackingStop(in: app)
        XCTAssertTrue(stop.waitForExistence(timeout: 15))
        capture("track-fit-accessibility-notification", app: app)
        collapseAndOpenMapAccount(app)
        assertAccountOpens(app)
    }

    private func collapseAndOpenMapAccount(_ app: XCUIApplication) {
        let grabber = app.buttons["Sheet Grabber"].firstMatch
        XCTAssertTrue(grabber.waitForExistence(timeout: 5))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95))
        grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: end)
        // Accessibility hit testing over the sheet's container is not what a finger meets:
        // tap the visible button, and assertAccountOpens proves the tap reached it.
        let account = app.buttons["map-account"].firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 5))
        XCTAssertTrue(app.frame.contains(account.frame), "The map's Account button must be on screen")
        account.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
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
        let elements = [summary, summary.staticTexts["Sam Example"].firstMatch, age]
        let tab = app.buttons["Track"].firstMatch
        var geometry: SummaryFitGeometry?
        // The age can wrap and resize the collapsed detent between remote queries.
        // Accept a measurement only when its surrounding sheet/tab bounds agree.
        // This waits for coherent coordinates, never for a containment assertion to pass.
        let coherent = NSPredicate { _, _ in
            geometry = SummaryFitGeometry.capture(sheet: { sheet.frame }, app: { app.frame },
                                                  tab: { tab.frame }, elements: { elements.map(\.frame) })
            return geometry != nil
        }
        let measurement = XCTNSPredicateExpectation(predicate: coherent, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [measurement], timeout: 15), .completed,
                       "The sheet must stop moving during the fit measurement")
        guard let geometry else { return }
        for (element, frame) in zip(elements, geometry.elements) {
            XCTAssertGreaterThan(frame.height, 0)
            XCTAssertTrue(element.isHittable)
            XCTAssertGreaterThanOrEqual(frame.minY, max(geometry.sheet.minY, geometry.app.minY))
            XCTAssertGreaterThanOrEqual(frame.minX, geometry.app.minX)
            XCTAssertLessThanOrEqual(frame.maxX, geometry.app.maxX)
            XCTAssertLessThanOrEqual(frame.maxY, geometry.tab.minY)
        }
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

/// One measurement bracketed by matching container bounds; clipping is still asserted separately.
private struct SummaryFitGeometry {
    let sheet: CGRect
    let app: CGRect
    let tab: CGRect
    let elements: [CGRect]

    static func capture(sheet: () -> CGRect, app: () -> CGRect, tab: () -> CGRect,
                        elements: () -> [CGRect]) -> SummaryFitGeometry? {
        let sheetBefore = sheet()
        let appBefore = app()
        let tabBefore = tab()
        let frames = elements()
        guard sheet() == sheetBefore, app() == appBefore, tab() == tabBefore else { return nil }
        return SummaryFitGeometry(sheet: sheetBefore, app: appBefore, tab: tabBefore, elements: frames)
    }
}
