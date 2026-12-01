import XCTest

/// Read-only family trip records, driven by fictional authorized assignments.
@MainActor
final class FamilyReceiptUITests: XCTestCase {
    func testGuardianCanOpenExactChildRecordsWithoutCheckInControls() {
        let app = launch(variant: "receiptsCorrected", guardian: true)
        let first = app.buttons["family-receipts-demo_assignment_001"].firstMatch
        let list = app.collectionViews.firstMatch
        reveal(first, in: list)
        XCTAssertTrue(first.isHittable)
        XCTAssertTrue(app.staticTexts["Corrected to not boarded by staff"].firstMatch.exists)
        XCTAssertFalse(app.buttons["Check in"].exists)
        capture("receipt-guardian-current-correction", app: app)
        first.tap()
        let receipt = row("receipt_0", app: app)
        XCTAssertTrue(receipt.waitForExistence(timeout: 5))
        XCTAssertTrue(receipt.label.contains("Sam Example"))
        XCTAssertTrue(receipt.label.contains("Route 17 Morning"))
        XCTAssertTrue(receipt.label.contains("Former Oak stop"), "history keeps the captured stop label")
        XCTAssertTrue(receipt.label.contains("Corrected to not boarded by staff"))
        XCTAssertTrue(receipt.label.contains("Recorded"))
        XCTAssertTrue(receipt.label.contains("Received by school"))
        XCTAssertFalse(app.buttons["Check in"].exists)
        capture("receipt-guardian-history", app: app)
        app.buttons["Done"].tap()
        let second = app.buttons["family-receipts-demo_assignment_002"].firstMatch
        reveal(second, in: list)
        second.tap()
        let other = row("receipt_0", app: app)
        XCTAssertTrue(other.waitForExistence(timeout: 5))
        XCTAssertTrue(other.label.contains("Riley Example"))
        XCTAssertTrue(other.label.contains("Route 4 Afternoon"))
        XCTAssertFalse(other.label.contains("Sam Example"))
        XCTAssertFalse(app.buttons["Check in"].exists)
        capture("receipt-guardian-other-child", app: app)
    }

    func testCollapsingGuardianSheetStopsReadsAndExpansionGetsAFreshRecord() {
        let app = launch(variant: "receiptsCollapse", guardian: true)
        XCTAssertTrue(app.staticTexts["Student scan recorded"].firstMatch.waitForExistence(timeout: 15))
        let grabber = app.buttons["Sheet Grabber"].firstMatch
        XCTAssertTrue(grabber.isHittable)
        let start = grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        start.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
        let history = app.buttons["family-receipts-demo_assignment_001"].firstMatch
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: history)
        waitForExpectations(timeout: 5)
        capture("receipt-guardian-collapsed", app: app)
        let lowered = grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        lowered.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)))
        // The fixture changes only after the old subscription's termination callback.
        // Hiding accessibility alone cannot make the correction appear.
        XCTAssertTrue(app.staticTexts["Corrected to not boarded by staff"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(history.exists)
        capture("receipt-guardian-expanded-fresh-record", app: app)
    }

    func testOlderAndNewerPagesReplaceEachOther() {
        let app = launch(variant: "receipts", history: true)
        let list = app.collectionViews.firstMatch
        let first = row("receipt_0", app: app)
        XCTAssertTrue(first.waitForExistence(timeout: 10))
        let missing = row("receipt_3", app: app)
        reveal(missing, in: list)
        XCTAssertTrue(missing.label.contains("No check-in recorded"))
        let older = app.buttons["Older trips"].firstMatch
        reveal(older, in: list)
        older.tap()
        let olderRow = row("receipt_10", app: app)
        XCTAssertTrue(olderRow.waitForExistence(timeout: 5))
        XCTAssertFalse(first.exists)
        let newer = app.buttons["Newer trips"].firstMatch
        reveal(newer, in: list)
        XCTAssertTrue(newer.isEnabled)
        XCTAssertFalse(older.isEnabled)
        capture("receipt-older-page", app: app)
        newer.tap()
        XCTAssertTrue(first.waitForExistence(timeout: 5))
        XCTAssertFalse(olderRow.exists)
        capture("receipt-newer-page", app: app)
    }

    func testFailedHistoryRetriesIntoRecords() {
        let app = launch(variant: "receiptsRetry", history: true)
        let retry = app.buttons["Try records again"].firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["No recent trip records"].exists)
        capture("receipt-failed-history", app: app)
        retry.tap()
        XCTAssertTrue(row("receipt_0", app: app).waitForExistence(timeout: 5))
        XCTAssertFalse(retry.exists)
        capture("receipt-recovered-history", app: app)
    }

    func testDeniedHistoryNeverShowsRowsOrEmptySuccess() {
        let app = launch(variant: "receiptsDenied", history: true)
        XCTAssertTrue(app.staticTexts["Trip records are no longer available for this assignment."]
            .waitForExistence(timeout: 10))
        XCTAssertFalse(row("receipt_0", app: app).exists)
        XCTAssertFalse(app.staticTexts["No recent trip records"].exists)
        XCTAssertFalse(app.buttons["Older trips"].exists)
        capture("receipt-denied-history", app: app)
    }

    func testEmptyHistoryAtLargestTextFitsAndKeepsDoneReachable() {
        let app = launch(variant: "receiptsEmpty", history: true, largeText: true)
        let empty = app.staticTexts["No recent trip records"]
        let list = app.collectionViews.firstMatch
        XCTAssertTrue(list.waitForExistence(timeout: 10))
        reveal(empty, in: list)
        let explanation = app.staticTexts[
            "Only trips with a captured approved roster appear here. No record does not mean absent."]
        reveal(explanation, in: list)
        XCTAssertTrue(explanation.isHittable)
        XCTAssertGreaterThan(explanation.frame.height, 0)
        XCTAssertGreaterThanOrEqual(explanation.frame.minX, app.frame.minX)
        XCTAssertLessThanOrEqual(explanation.frame.maxX, app.frame.maxX)
        XCTAssertGreaterThanOrEqual(explanation.frame.minY, list.frame.minY)
        XCTAssertLessThanOrEqual(explanation.frame.maxY, list.frame.maxY)
        let done = app.buttons["Done"].firstMatch
        XCTAssertTrue(done.isHittable)
        capture("receipt-empty-largest-text", app: app)
        done.tap()
        XCTAssertTrue(app.buttons["sheet-account"].waitForExistence(timeout: 5))
    }

    private func launch(variant: String, guardian: Bool = false, history: Bool = false,
                        largeText: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-ITSSBScenario", guardian ? "guardians" : "eta", "-ITSSBSheet", "large",
                               "-ITSSBEnrollmentVariant", variant]
        if history { app.launchArguments += ["-ITSSBReceiptHistory", "demo_assignment_001"] }
        if largeText {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        app.launch()
        return app
    }

    private func row(_ runId: String, app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: "family-receipt-\(runId)").firstMatch
    }

    private func reveal(_ element: XCUIElement, in list: XCUIElement) {
        XCTAssertTrue(list.waitForExistence(timeout: 10))
        for _ in 0..<16 {
            if element.exists, element.isHittable { break }
            list.swipeUp()
        }
        XCTAssertTrue(element.exists)
        XCTAssertTrue(element.isHittable)
    }

    private func capture(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
