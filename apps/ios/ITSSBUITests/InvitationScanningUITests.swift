import XCTest

/// Fictional capture drivers exercise the real camera sheet and invitation forms.
@MainActor
final class InvitationScanningUITests: ITSSBUITestCase {
    func testRouteScanFillsDraftAndRequiresReview() {
        let app = launch("joinScan", variant: "cameraRouteInvitation")
        app.buttons["Scan route invitation"].tap()
        let field = app.textFields["Route invitation code"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertTrue(field.isHittable)
        capture("invitation-route-after-scan", app: app)
        expectation(for: NSPredicate(format: "value == %@", "ABCD-EFGH-JKMN-PQRS-TVWX"), evaluatedWith: field)
        waitForExpectations(timeout: 5)
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "I'm a student")).firstMatch.tap()
        app.buttons["Check code"].tap()
        XCTAssertTrue(app.staticTexts["Route 17 Morning"].waitForExistence(timeout: 5))
        capture("invitation-route-reviewed", app: app)
    }

    func testGuardianScanFillsDraftWithoutSending() {
        let app = launch("linkScan", variant: "cameraGuardianInvitation")
        app.buttons["Scan guardian invitation"].firstMatch.tap()
        let field = app.textFields["invitation.manual.guardian"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        // XCTest can find the underlying field before the scanner sheet has finished dismissing.
        let restored = NSPredicate { _, _ in
            field.value as? String == "ABCD-EFGH-JKMN-PQRS-TVWX" && field.isHittable
        }
        expectation(for: restored, evaluatedWith: field)
        waitForExpectations(timeout: 5)
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        XCTAssertFalse(app.buttons["Send link request"].isEnabled)
        capture("invitation-guardian-draft", app: app)
    }

    func testGuardianScanKeepsRouteDraftUnchanged() {
        assertRejectedScan("joinScan", variant: "cameraGuardianInvitation",
                           title: "Scan route invitation", fieldId: "invitation.manual.route")
    }

    func testRouteScanKeepsGuardianDraftUnchanged() {
        assertRejectedScan("linkScan", variant: "cameraRouteInvitation",
                           title: "Scan guardian invitation", fieldId: "invitation.manual.guardian")
    }

    func testMalformedScanKeepsRouteDraftUnchanged() {
        assertRejectedScan("joinScan", variant: "cameraMalformedInvitation",
                           title: "Scan route invitation", fieldId: "invitation.manual.route")
    }

    private func assertRejectedScan(_ screen: String, variant: String, title: String, fieldId: String) {
        let app = launch(screen, variant: variant)
        let field = app.textFields[fieldId].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertTrue(field.isHittable)
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        field.typeText("AAAA-BBBB-CCCC-DDDD-EEEE")
        app.buttons[title].firstMatch.tap()
        let rejection = app.staticTexts["invitation.scan.rejection"].firstMatch
        XCTAssertTrue(rejection.waitForExistence(timeout: 5))
        XCTAssertTrue(rejection.label.hasPrefix("That isn't a supported"))
        XCTAssertEqual(field.value as? String, "AAAA-BBBB-CCCC-DDDD-EEEE")
        XCTAssertFalse(app.staticTexts["Request sent"].exists)
        capture("invitation-rejected-\(screen)-\(variant)", app: app)
    }

    func testDeniedCameraKeepsManualGuardianEntryAvailable() {
        let app = launch("linkScan", variant: "cameraDenied")
        XCTAssertTrue(app.buttons["Open Settings"].exists)
        XCTAssertFalse(app.buttons["Scan guardian invitation"].exists)
        let field = app.textFields["invitation.manual.guardian"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertTrue(field.isHittable)
        capture("invitation-denied-before-entry", app: app)
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        capture("invitation-denied-keyboard-ready", app: app)
        field.typeText("AAAA-BBBB-CCCC-DDDD-EEEE")
        XCTAssertEqual(field.value as? String, "AAAA-BBBB-CCCC-DDDD-EEEE")
        capture("invitation-denied-manual", app: app)
    }

    func testScannerKeepsManualEscapeAtLargestText() {
        let app = launch("linkScan", variant: "cameraReady", largeText: true)
        app.buttons["Scan guardian invitation"].firstMatch.tap()
        let manual = app.buttons["scanner.manual-entry"].firstMatch
        XCTAssertTrue(manual.waitForExistence(timeout: 5))
        if !manual.isHittable { app.swipeUp() }
        XCTAssertTrue(manual.isHittable)
        capture("invitation-scanner-large-text", app: app)
        manual.tap()
        capture("invitation-scanner-after-manual-escape", app: app)
        let scanner = app.navigationBars["Scan guardian invitation"].firstMatch
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: scanner)
        waitForExpectations(timeout: 5)
        XCTAssertTrue(app.textFields["invitation.manual.guardian"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    }

    private func launch(_ screen: String, variant: String, largeText: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBEnrollmentScreen", screen, "-ITSSBEnrollmentVariant", variant]
        if largeText {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        app.launch()
        let title = screen == "joinScan" ? "Join a route" : "Link a student"
        XCTAssertTrue(app.navigationBars[title].firstMatch.waitForExistence(timeout: 15))
        return app
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
