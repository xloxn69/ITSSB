import XCTest

/// Read-only family trip records, driven by fictional authorized assignments.
@MainActor
final class FamilyReceiptUITests: ITSSBUITestCase {
    func testGuardianCanOpenExactChildRecordsWithoutCheckInControls() {
        let app = launch(variant: "receiptsCorrected", guardian: true)
        let first = app.buttons.matching(NSPredicate(
            format: "identifier == %@", "family-receipts-demo_assignment_001")).firstMatch
        let list = dashboard(app)
        reveal(first, in: list)
        XCTAssertTrue(first.isHittable)
        XCTAssertTrue(list.staticTexts["Corrected to not boarded by staff"].firstMatch.exists)
        XCTAssertFalse(app.buttons["Check in"].exists)
        capture("receipt-guardian-current-correction", app: app)
        first.tap()
        let receipt = row("receipt_0", app: app)
        XCTAssertTrue(receipt.waitForExistence(timeout: 5))
        XCTAssertTrue(receipt.label.contains("Sam Example"))
        XCTAssertTrue(receipt.label.contains("Route 17 Morning"))
        XCTAssertTrue(receipt.label.contains("Former Oak stop"), "history keeps the captured stop label")
        XCTAssertTrue(receipt.label.contains("Corrected to not boarded by staff"))
        let original = Date(timeIntervalSince1970: 1_796_092_200 - 300)
        let amended = Date(timeIntervalSince1970: 1_796_092_200 + 1_900)
        let originalTime = original.formatted(date: .abbreviated, time: .shortened)
        let amendedTime = amended.formatted(date: .abbreviated, time: .shortened)
        XCTAssertTrue(receipt.label.contains("Original record \(originalTime)"))
        XCTAssertTrue(receipt.label.contains("Amended \(amendedTime)"))
        XCTAssertTrue(receipt.label.contains("Received by school"))
        XCTAssertFalse(app.buttons["Check in"].exists)
        capture("receipt-guardian-history", app: app)
        historyDone(app).tap()
        let second = app.buttons.matching(NSPredicate(
            format: "identifier == %@", "family-receipts-demo_assignment_002")).firstMatch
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
        XCTAssertTrue(dashboard(app).staticTexts["Student scan recorded"].firstMatch.waitForExistence(timeout: 15))
        let grabber = app.buttons["Sheet Grabber"].firstMatch
        XCTAssertTrue(grabber.isHittable)
        let start = grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        start.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
        let history = app.buttons.matching(NSPredicate(
            format: "identifier == %@", "family-receipts-demo_assignment_001")).firstMatch
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: history)
        waitForExpectations(timeout: 5)
        capture("receipt-guardian-collapsed", app: app)
        let lowered = grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        lowered.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)))
        // The fixture changes only after the old subscription's termination callback.
        // Hiding accessibility alone cannot make the correction appear.
        let correction = dashboard(app).staticTexts["Corrected to not boarded by staff"].firstMatch
        XCTAssertTrue(correction.waitForExistence(timeout: 5))
        XCTAssertTrue(history.exists)
        capture("receipt-guardian-expanded-fresh-record", app: app)
    }

    func testOlderAndNewerPagesReplaceEachOther() {
        let app = launch(variant: "receipts", history: true)
        let list = historyList(app)
        let first = row("receipt_0", app: app)
        XCTAssertTrue(first.waitForExistence(timeout: 10))
        let missing = row("receipt_3", app: app)
        reveal(missing, in: list)
        XCTAssertTrue(missing.label.contains("No check-in recorded"))
        let older = app.buttons.matching(NSPredicate(format: "label == %@", "Older trips")).firstMatch
        XCTAssertTrue(older.isHittable, "Paging stays reachable without scrolling past every record")
        reveal(older, in: list)
        older.tap()
        let olderRow = row("receipt_10", app: app)
        XCTAssertTrue(olderRow.waitForExistence(timeout: 5))
        XCTAssertFalse(first.exists)
        let newer = app.buttons.matching(NSPredicate(format: "label == %@", "Newer trips")).firstMatch
        XCTAssertTrue(newer.isHittable, "Paging stays reachable after the page changes")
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
        let retry = historyList(app).buttons["Try records again"].firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["No recent trip records"].exists)
        capture("receipt-failed-history", app: app)
        retry.tap()
        XCTAssertTrue(row("receipt_0", app: app).waitForExistence(timeout: 5))
        XCTAssertFalse(retry.exists)
        capture("receipt-recovered-history", app: app)
    }

    func testLargestTextHistoryPagesFromSeparateListRows() {
        let app = launch(variant: "receipts", history: true, largeText: true)
        let list = historyList(app)
        XCTAssertTrue(list.waitForExistence(timeout: 10))
        let older = list.buttons["Older trips"].firstMatch
        for _ in 0..<16 {
            if older.exists, older.isHittable { break }
            list.swipeUp(velocity: .fast)
        }
        XCTAssertTrue(older.isHittable)
        XCTAssertTrue(older.isEnabled)
        let newer = list.buttons["Newer trips"].firstMatch
        XCTAssertTrue(newer.exists)
        XCTAssertLessThan(newer.frame.midY, older.frame.midY)
        capture("receipt-largest-text-pagination", app: app)
        older.tap()
        reveal(row("receipt_10", app: app), in: list)
        XCTAssertFalse(row("receipt_0", app: app).exists)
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
        let empty = historyList(app).staticTexts["No recent trip records"].firstMatch
        let list = historyList(app)
        XCTAssertTrue(list.waitForExistence(timeout: 10))
        reveal(empty, in: list)
        let explanation = list.staticTexts[
            "Only trips with a captured approved roster appear here. No record does not mean absent."]
        capture("receipt-empty-before-paragraph-scroll", app: app)
        let viewport = historyViewport(app, list: list)
        XCTAssertGreaterThan(viewport.height, 0)
        reveal(explanation, in: list, within: viewport)
        XCTAssertTrue(explanation.isHittable)
        XCTAssertGreaterThan(explanation.frame.height, 0)
        XCTAssertGreaterThanOrEqual(explanation.frame.minX, app.frame.minX)
        XCTAssertLessThanOrEqual(explanation.frame.maxX, app.frame.maxX)
        XCTAssertGreaterThanOrEqual(explanation.frame.minY, viewport.minY)
        XCTAssertLessThanOrEqual(explanation.frame.maxY, viewport.maxY)
        let done = historyDone(app)
        XCTAssertTrue(done.isHittable)
        capture("receipt-empty-largest-text", app: app)
        done.tap()
        let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: list)
        XCTAssertEqual(XCTWaiter.wait(for: [dismissed], timeout: 5), .completed)
        let account = app.buttons["map-account"].firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 5))
        XCTAssertTrue(app.frame.contains(account.frame))
        account.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["Done"].firstMatch.waitForExistence(timeout: 5))
    }

    private func launch(variant: String, guardian: Bool = false, history: Bool = false,
                        largeText: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication.itssb()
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

    private func dashboard(_ app: XCUIApplication) -> XCUIElement {
        app.scrollViews["guardian-dashboard"].firstMatch
    }

    private func historyList(_ app: XCUIApplication) -> XCUIElement {
        app.collectionViews["family-receipt-history-list"].firstMatch
    }

    private func historyDone(_ app: XCUIApplication) -> XCUIElement {
        app.navigationBars["Recent trip records"].buttons["Done"].firstMatch
    }

    private func row(_ runId: String, app: XCUIApplication) -> XCUIElement {
        historyList(app).descendants(matching: .any)
            .matching(NSPredicate(format: "identifier == %@", "family-receipt-\(runId)")).firstMatch
    }

    private func historyViewport(_ app: XCUIApplication, list: XCUIElement) -> CGRect {
        let frame = list.frame.intersection(app.frame)
        let top = max(frame.minY, app.navigationBars["Recent trip records"].frame.maxY)
        var bottom = frame.maxY
        for label in ["Newer trips", "Older trips"] {
            let button = app.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
            if button.exists { bottom = min(bottom, button.frame.minY) }
        }
        return CGRect(x: frame.minX, y: top, width: frame.width, height: max(0, bottom - top))
    }

    private func reveal(_ element: XCUIElement, in list: XCUIElement, within viewport: CGRect? = nil) {
        XCTAssertTrue(list.waitForExistence(timeout: 10))
        for _ in 0..<16 {
            if element.exists, element.isHittable {
                guard let bounds = viewport else { break }
                // The collection frame can extend behind navigation and fixed paging.
                // Require the whole paragraph inside the unobscured viewport.
                let frame = element.frame
                if bounds.contains(frame) { break }
                XCTAssertLessThanOrEqual(frame.height, bounds.height)
                let remaining = frame.maxY > bounds.maxY
                    ? frame.maxY - bounds.maxY : frame.minY - bounds.minY
                let distance = max(-bounds.height * 0.4, min(bounds.height * 0.4, remaining))
                let origin = list.frame.origin
                let start = list.coordinate(withNormalizedOffset: .zero)
                    .withOffset(CGVector(dx: bounds.midX - origin.x, dy: bounds.midY - origin.y))
                start.press(forDuration: 0.1,
                            thenDragTo: start.withOffset(CGVector(dx: 0, dy: -distance)))
            } else { list.swipeUp() }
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
