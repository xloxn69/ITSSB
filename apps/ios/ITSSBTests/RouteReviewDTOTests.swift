import Foundation
import XCTest
@testable import ITSSB

final class RouteReviewDTOTests: XCTestCase {
    func testOlderServerCanOmitComparison() throws {
        let value = try JSONDecoder().decode(DraftComparisonFieldsDTO.self, from: Data("{}".utf8))
        XCTAssertNil(value.currentApprovedVersion)
    }

    func testComparisonDecodesSourceAndStopOrder() throws {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("packages/contracts/fixtures/routeReview.comparison.json")
        let value = try JSONDecoder().decode(DraftComparisonFieldsDTO.self, from: Data(contentsOf: file))
        XCTAssertEqual(value.currentApprovedVersion?.routeVersionId, "demo_review_version_001")
        XCTAssertEqual(value.currentApprovedVersion?.stops.first?.sequence, 0)
        XCTAssertEqual(value.currentApprovedVersion?.approvedAtMs, 1_795_609_085_000)
    }
}
