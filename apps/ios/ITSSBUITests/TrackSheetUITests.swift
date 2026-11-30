import XCTest

/// Installed layout checks use the same fictional trip at every sheet height.
@MainActor
final class TrackSheetUITests: XCTestCase {
    func testSummaryAndStopFitAtEveryHeight() {
        continueAfterFailure = false
        let app = XCUIApplication()
        for height in ["collapsed", "medium", "large"] {
            app.launchArguments = ["-ITSSBScenario", "eta", "-ITSSBSheet", height]
            app.launch()
            let summary = app.descendants(matching: .any)
                .matching(identifier: "tracking-assignment-demo_assignment_001").firstMatch
            XCTAssertTrue(summary.waitForExistence(timeout: 15))
            let trackTab = app.buttons["Track"]
            XCTAssertTrue(trackTab.waitForExistence(timeout: 5))
            XCTAssertGreaterThan(summary.frame.height, 0)
            XCTAssertLessThanOrEqual(summary.frame.maxY, trackTab.frame.minY)
            XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Updated "))
                .firstMatch.exists)
            XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Estimate made "))
                .firstMatch.exists)
            let stop = app.descendants(matching: .any).matching(identifier: "track-stop-detail").firstMatch
            if height == "collapsed" {
                XCTAssertFalse(stop.exists)
                XCTAssertFalse(app.buttons["Check in"].exists)
            } else {
                XCTAssertTrue(stop.exists)
                if height == "medium" { XCTAssertTrue(stop.isHittable) }
            }
            capture("track-fit-\(height)", app: app)
            app.terminate()
        }
    }

    func testCollapsingAfterScrollReturnsToTheSummary() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-ITSSBScenario", "eta", "-ITSSBSheet", "large"]
        app.launch()
        let sheet = app.descendants(matching: .any).matching(identifier: "persistent-map-sheet").firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout: 15))
        let scroll = app.scrollViews.firstMatch
        scroll.swipeUp()
        let start = sheet.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95))
        start.press(forDuration: 0.1, thenDragTo: end)
        let stop = app.descendants(matching: .any).matching(identifier: "track-stop-detail").firstMatch
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: stop)
        waitForExpectations(timeout: 5)
        let summary = app.descendants(matching: .any)
            .matching(identifier: "tracking-assignment-demo_assignment_001").firstMatch
        XCTAssertTrue(summary.isHittable)
        XCTAssertLessThanOrEqual(summary.frame.maxY, app.buttons["Track"].frame.minY)
        capture("track-fit-scrolled-then-collapsed", app: app)
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
