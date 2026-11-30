import XCTest
@testable import ITSSB

@MainActor
final class RouteSelectionTests: XCTestCase {
    func testRouteTabStartsWithTheAssignmentSelectedOnTrack() async {
        await checkSelection(preferred: "a_second", expected: "a_second")
    }

    func testAnUnavailablePreferredAssignmentFallsBackToAnApprovedAssignment() async {
        await checkSelection(preferred: "a_removed", expected: PreviewFixtures.assignment.assignmentId)
    }

    private func checkSelection(preferred: String, expected: String) async {
        let requested = expectation(description: "Approved route requested")
        let source = SelectionSource { assignmentId in
            XCTAssertEqual(assignmentId, expected)
            requested.fulfill()
        }
        let model = MyRouteViewModel(source: source, preferredAssignmentId: preferred)
        model.start()
        await fulfillment(of: [requested], timeout: 2)
        XCTAssertEqual(model.selectedAssignmentId, expected)
        model.stop()
    }
}

private struct SelectionSource: LiveRunSource {
    let onRoute: @Sendable (String) -> Void

    func assignments() -> AsyncThrowingStream<AssignmentsSnapshot, Error> {
        AsyncThrowingStream { continuation in
            continuation.yield(.ready([
                PreviewFixtures.assignment,
                AssignmentSummary(assignmentId: "a_second", relationship: .guardian,
                                  studentDisplayName: "Sam Example", routeLabel: "Route 9", stopLabel: "Pine")
            ]))
        }
    }

    func route(assignmentId: String) -> AsyncThrowingStream<RouteSnapshot, Error> {
        onRoute(assignmentId)
        return AsyncThrowingStream { _ in }
    }

    func run(assignmentId: String) -> AsyncThrowingStream<RunSnapshot, Error> {
        AsyncThrowingStream { _ in }
    }
}
