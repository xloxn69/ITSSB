import XCTest
@testable import ITSSB

/// Each code problem names where that kind of code comes from (A2-WEB-15, iOS side).
final class TokenProblemTextTests: XCTestCase {
    private let problems: [TokenProblem] = [.invalid, .expired, .wrongPurpose, .alreadyUsed, .unavailable]

    func testAnExpiredCodePointsToWhereThatKindOfCodeComesFrom() {
        let guardian = TokenProblem.expired.text(for: .guardianLink).detail
        XCTAssertTrue(guardian.contains("new guardian code"), guardian)
        XCTAssertFalse(guardian.localizedCaseInsensitiveContains("bus"), guardian)
        let checkIn = TokenProblem.expired.text(for: .tripCheckIn).detail
        XCTAssertTrue(checkIn.contains("bus screen") && checkIn.contains("driver to record you"), checkIn)
        XCTAssertTrue(TokenProblem.expired.text(for: .routeEnrollment).detail.contains("route code"))
    }

    func testOnlyCheckInSendsAFamilyToTheBus() {
        for problem in problems {
            for purpose in [ScopedToken.Purpose.routeEnrollment, .guardianLink] {
                let text = problem.text(for: purpose)
                XCTAssertFalse(text.detail.localizedCaseInsensitiveContains("on the bus"), text.detail)
                XCTAssertFalse(text.detail.localizedCaseInsensitiveContains("bus screen"), text.detail)
            }
        }
    }

    func testUnavailableNeverClaimsAnApprovalState() {
        for purpose in [ScopedToken.Purpose.routeEnrollment, .guardianLink, .tripCheckIn, nil] {
            let text = TokenProblem.unavailable.text(for: purpose)
            XCTAssertNil((text.title + " " + text.detail).range(of: "approv|isn't open|doesn't exist",
                                                                options: [.regularExpression, .caseInsensitive]))
        }
    }
}
