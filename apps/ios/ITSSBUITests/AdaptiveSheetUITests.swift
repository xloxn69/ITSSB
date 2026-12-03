import XCTest

/// Fictional installed acceptance for useful compact summaries and one reachable set of controls.
@MainActor
final class AdaptiveSheetUITests: ITSSBUITestCase {
    func testCompactStudentsOpenTheCorrectTrip() { assertStudentSelection(largeText: false) }
    func testCompactStudentsRemainUsableAtLargestText() { assertStudentSelection(largeText: true) }

    private func assertStudentSelection(largeText: Bool) {
        let app = XCUIApplication.itssb()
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
        XCTAssertTrue(trip.label.contains("Oak & Pine"))
        capture(largeText ? "students-expanded-largest-text" : "students-expanded", app: app)
        trip.tap()
        let selected = app.otherElements["tracking-assignment-demo_assignment_001"].firstMatch
        XCTAssertTrue(selected.waitForExistence(timeout: 5))
        XCTAssertTrue(selected.staticTexts["Sam Example"].firstMatch.exists)
        XCTAssertFalse(selected.staticTexts["Riley Example"].exists)
        capture(largeText ? "students-selected-largest-text" : "students-selected", app: app)
    }

    func testMapControlsStayBehindTheSheet() {
        let app = XCUIApplication.itssb()
        continueAfterFailure = false
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "live", "-ITSSBSheet", "collapsed"]
        app.launch()
        let account = app.buttons["map-account"].firstMatch
        let follow = app.buttons["map-follow"].firstMatch
        let route = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Selected trip:")).firstMatch
        let controls = [route, account, follow]
        for control in controls {
            XCTAssertTrue(control.waitForExistence(timeout: 15))
            XCTAssertTrue(control.isHittable)
        }
        let originalFrames = controls.map(\.frame)
        let grabber = app.buttons["Sheet Grabber"].firstMatch
        XCTAssertTrue(grabber.waitForExistence(timeout: 5))
        let stop = app.staticTexts["track-stop-detail"].firstMatch
        XCTAssertFalse(stop.exists)
        let middle = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: middle)
        XCTAssertTrue(stop.waitForExistence(timeout: 5))
        for (control, frame) in zip(controls, originalFrames) {
            XCTAssertTrue(control.isHittable)
            XCTAssertEqual(control.frame.midX, frame.midX, accuracy: 2)
            XCTAssertEqual(control.frame.midY, frame.midY, accuracy: 2)
        }
        capture("map-controls-medium", app: app)

        app.buttons["Alerts"].firstMatch.tap()
        for control in controls { XCTAssertFalse(control.isHittable) }
        capture("map-controls-covered", app: app)
        app.buttons["Track"].firstMatch.tap()
        let bottom = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95))
        grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: bottom)
        expectation(for: NSPredicate(format: "hittable == true"), evaluatedWith: follow)
        waitForExpectations(timeout: 5)
        for (control, frame) in zip(controls, originalFrames) {
            XCTAssertEqual(control.frame.midX, frame.midX, accuracy: 2)
            XCTAssertEqual(control.frame.midY, frame.midY, accuracy: 2)
        }
        follow.tap()
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: follow)
        waitForExpectations(timeout: 5)
        capture("map-controls-following", app: app)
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
