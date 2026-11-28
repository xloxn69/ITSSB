import XCTest
@testable import ITSSBDesignSystem

final class StatusToneTests: XCTestCase {
    /// Status never depends on color alone: each tone needs its own symbol.
    func testEveryToneHasItsOwnSymbol() {
        let symbols = StatusTone.allCases.map(\.symbol)
        XCTAssertEqual(Set(symbols).count, symbols.count)
    }

    func testNewSpacingStaysOnTheGrid() {
        XCTAssertEqual(AppSpacing.xxxl.truncatingRemainder(dividingBy: 4), 0)
        XCTAssertGreaterThanOrEqual(AppSpacing.buttonHeight, AppSpacing.touchTarget)
    }
}
