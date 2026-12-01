import XCTest

/// Fictional installed acceptance for useful compact summaries and one reachable set of controls.
@MainActor
final class AdaptiveSheetUITests: XCTestCase {
    func testCompactStudentsOpenTheCorrectTrip() { assertStudentSelection(largeText: false) }
    func testCompactStudentsRemainUsableAtLargestText() { assertStudentSelection(largeText: true) }

    private func assertStudentSelection(largeText: Bool) {
        let app = XCUIApplication()
        continueAfterFailure = false
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "guardians", "-ITSSBSheet", "collapsed"]
        if largeText {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName",
                                    "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        app.launch()
        let summary = app.buttons["guardian-compact-summary"].firstMatch
        XCTAssertTrue(summary.waitForExistence(timeout: 15))
        XCTAssertTrue(summary.label.contains("Sam Example"))
        XCTAssertTrue(summary.label.contains("Riley Example"))
        XCTAssertTrue(summary.isHittable)
        XCTAssertLessThanOrEqual(summary.frame.maxY, app.buttons["Track"].firstMatch.frame.minY)
        XCTAssertFalse(app.buttons["dashboard-trip-demo_assignment_001"].exists)
        capture(largeText ? "students-compact-largest-text" : "students-compact", app: app)
        summary.tap()
        let trip = app.buttons["dashboard-trip-demo_assignment_001"].firstMatch
        XCTAssertTrue(trip.waitForExistence(timeout: 5))
        XCTAssertTrue(trip.isHittable)
        capture(largeText ? "students-expanded-largest-text" : "students-expanded", app: app)
        trip.tap()
        let selected = app.otherElements["tracking-assignment-demo_assignment_001"].firstMatch
        XCTAssertTrue(selected.waitForExistence(timeout: 5))
        XCTAssertTrue(selected.staticTexts["Sam Example"].firstMatch.exists)
        XCTAssertFalse(selected.staticTexts["Riley Example"].exists)
        capture(largeText ? "students-selected-largest-text" : "students-selected", app: app)
    }

    func testExpandedSheetOwnsAccountAndFollow() {
        let app = XCUIApplication()
        continueAfterFailure = false
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "live", "-ITSSBSheet", "medium"]
        app.launch()
        let account = app.buttons["sheet-account"].firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 15))
        XCTAssertTrue(account.isHittable)
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", "Account")).count, 1)
        let follow = app.buttons["sheet-follow"].firstMatch
        XCTAssertTrue(follow.waitForExistence(timeout: 5))
        XCTAssertTrue(follow.isHittable)
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", "Follow bus")).count, 1)
        follow.tap()
        XCTAssertTrue(app.buttons["sheet-follow"].firstMatch.isHittable)
        capture("sheet-owned-map-controls", app: app)
        account.tap()
        XCTAssertTrue(app.navigationBars["Account"].waitForExistence(timeout: 5))
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(account.waitForExistence(timeout: 5))
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
