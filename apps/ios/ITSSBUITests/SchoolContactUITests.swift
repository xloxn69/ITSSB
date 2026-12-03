import XCTest

@MainActor
final class SchoolContactUITests: ITSSBUITestCase {
    func testPublishedContactIsReachableFromAccount() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBAuthScenario", "account", "-ITSSBSchoolContact", "published"]
        app.launch()
        let account = app.collectionViews.firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 15))
        let help = app.buttons["Transport help"].firstMatch
        for _ in 0..<4 where !help.isHittable { account.swipeUp() }
        XCTAssertTrue(help.isHittable)
        help.tap()
        XCTAssertTrue(app.navigationBars["Transport help"].waitForExistence(timeout: 5))
        let phone = app.descendants(matching: .any)["school-contact-phone"].firstMatch
        let email = app.descendants(matching: .any)["school-contact-email"].firstMatch
        XCTAssertTrue(phone.waitForExistence(timeout: 5))
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        XCTAssertTrue(email.isHittable)
    }

    func testDeniedTrackingDoesNotBlockPublishedSchoolContact() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "accessDenied", "-ITSSBEnrollmentVariant", "empty",
                               "-ITSSBSheet", "large", "-ITSSBSchoolContact", "published"]
        app.launch()
        let sheet = app.scrollViews["track-state-message"].firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout: 15))
        let help = sheet.buttons["Ask the school for help"].firstMatch
        for _ in 0..<4 where !help.isHittable { sheet.swipeUp() }
        XCTAssertTrue(help.isHittable)
        help.tap()
        XCTAssertTrue(sheet.staticTexts["Example School Transport"].waitForExistence(timeout: 5))
        XCTAssertTrue(sheet.descendants(matching: .any)["school-contact-phone"].firstMatch.exists)
        XCTAssertFalse(app.buttons["Check in"].exists)
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = "first-use-denied-school-contact"
        capture.lifetime = .keepAlways
        add(capture)
    }

    func testRouteWithoutAccessCanOpenHelp() {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", "accessDenied", "-ITSSBEnrollmentScreen", "home",
                               "-ITSSBSchoolContact", "published"]
        app.launch()
        XCTAssertTrue(app.staticTexts["No approved route"].waitForExistence(timeout: 15))
        app.buttons["Transport help"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Transport help"].waitForExistence(timeout: 5))
        let phone = app.descendants(matching: .any)["school-contact-phone"].firstMatch
        XCTAssertTrue(phone.waitForExistence(timeout: 5))
        XCTAssertTrue(phone.isHittable)
    }
}
