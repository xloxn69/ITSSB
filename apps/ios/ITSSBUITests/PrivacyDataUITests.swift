import XCTest

@MainActor
final class PrivacyDataUITests: ITSSBUITestCase {
    func testAccountProvidesTheConfiguredPolicyLink() {
        let app = launchAccount(policy: "available")
        let entry = app.buttons["Privacy and data"].firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 10))
        entry.tap()
        XCTAssertTrue(app.navigationBars["Privacy and data"].firstMatch.waitForExistence(timeout: 5))
        let policy = app.descendants(matching: .any).matching(identifier: "privacy-policy-link").firstMatch
        XCTAssertTrue(policy.exists)
        XCTAssertTrue(policy.isHittable)
    }

    func testMissingPolicyOffersSchoolFallback() {
        let app = launchAccount(policy: "unavailable", opensPrivacyData: true)
        XCTAssertTrue(app.navigationBars["Privacy and data"].firstMatch.waitForExistence(timeout: 10))
        let message = "The privacy policy is unavailable in this build. Ask your school for its current policy."
        XCTAssertTrue(app.staticTexts[message].firstMatch.exists)
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "privacy-policy-link").firstMatch.exists)
    }

    private func launchAccount(policy: String, opensPrivacyData: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBAuthScenario", "account", "-ITSSBPrivacyPolicyFixture", policy]
        if opensPrivacyData { app.launchArguments += ["-ITSSBOpen", "privacyData"] }
        app.launch()
        return app
    }
}
