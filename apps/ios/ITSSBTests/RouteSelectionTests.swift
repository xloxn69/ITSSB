import Observation
import XCTest
@testable import ITSSB

@MainActor
final class RouteSelectionTests: XCTestCase {
    func testStopGuidanceAndDirectionFollowCurrentAuthorizedData() async {
        let source = MockLiveRunSource()
        let model = MyRouteViewModel(source: source)
        var assignment = PreviewFixtures.assignment
        assignment.direction = .fromSchool
        model.start()
        _ = await eventually { source.assignmentsContinuation != nil }
        source.assignmentsContinuation?.yield(.ready([assignment]))
        _ = await eventually { source.routeContinuation(assignment.assignmentId) != nil }
        source.routeContinuation(assignment.assignmentId)?.yield(.ready(PreviewFixtures.route))
        _ = await eventually { model.currentStop(id: PreviewFixtures.stop.stopId) != nil }
        XCTAssertEqual(model.currentStop(id: PreviewFixtures.stop.stopId)?.direction, .fromSchool)
        XCTAssertEqual(model.currentStop(id: PreviewFixtures.stop.stopId)?.stop.schoolInstructions,
                       "North corner beside the fictional library")
        let screen = StopDetailsView.destination(model: model, stop: PreviewFixtures.stop)
        var updatedStop = PreviewFixtures.stop
        updatedStop.instructions = "South gate for the homeward trip"
        let updatedRoute = RouteGeometry(assignmentId: assignment.assignmentId,
                                        routeVersionId: PreviewFixtures.route.routeVersionId,
                                        routeLabel: PreviewFixtures.route.routeLabel,
                                        path: PreviewFixtures.route.path, assignedStop: updatedStop)
        source.routeContinuation(assignment.assignmentId)?.yield(.ready(updatedRoute))
        let updated = await eventually {
            screen.content == .available(updatedStop, routeLabel: updatedRoute.routeLabel)
        }
        XCTAssertTrue(updated, "an already-open stop detail follows changed school guidance")
        source.assignmentsContinuation?.yield(.ready([]))
        let cleared = await eventually { screen.content == .noLongerAvailable }
        XCTAssertTrue(cleared, "losing the assignment removes its guidance and directions")
        model.stop()
    }

    func testOpenStopWaitsForFreshAuthorizationAfterReconnect() async {
        let source = MockLiveRunSource()
        let model = MyRouteViewModel(source: source)
        let assignment = PreviewFixtures.assignment
        let route = PreviewFixtures.route
        model.start()
        _ = await eventually { source.assignmentsContinuation != nil && source.connectionSubscriptionCount == 1 }
        source.assignmentsContinuation?.yield(.ready([assignment]))
        _ = await eventually { source.routeContinuation(assignment.assignmentId) != nil }
        let previous = source.routeContinuation(assignment.assignmentId)
        previous?.yield(.ready(route))
        _ = await eventually { model.currentStop(id: route.assignedStop.stopId) != nil }
        let screen = StopDetailsView.destination(model: model, stop: route.assignedStop)
        XCTAssertEqual(screen.content, .available(route.assignedStop, routeLabel: route.routeLabel))

        source.setConnected(false)
        let offline = await eventually { screen.content == .offline }
        XCTAssertTrue(offline)
        source.setConnected(true)
        let checking = await eventually { screen.content == .checking }
        XCTAssertTrue(checking)
        previous?.yield(.ready(route))
        XCTAssertNil(model.currentStop(id: route.assignedStop.stopId))

        _ = await eventually { source.routeSubscriptionCount == 2 }
        source.routeContinuation(assignment.assignmentId)?.yield(.accessUnavailable(.notPermitted))
        let unavailable = await eventually { screen.content == .noLongerAvailable }
        XCTAssertTrue(unavailable)
        model.stop()
    }

    func testMountedRouteFollowsSharedSelectionAndDropsOldGeometry() async {
        let source = MockLiveRunSource()
        let model = MyRouteViewModel(source: source)
        model.start()
        _ = await eventually { source.assignmentsContinuation != nil }
        let second = AssignmentSummary(assignmentId: "second", relationship: .guardian,
                                       studentDisplayName: "Other Fictional", routeLabel: "Route 4", stopLabel: "Pine")
        source.assignmentsContinuation?.yield(.ready([PreviewFixtures.assignment, second]))
        _ = await eventually { source.routeContinuation(PreviewFixtures.assignment.assignmentId) != nil }
        source.routeContinuation(PreviewFixtures.assignment.assignmentId)?.yield(.ready(PreviewFixtures.route))
        _ = await eventually { if case .ready = model.state { return true }; return false }
        model.prefer(assignmentId: second.assignmentId)
        XCTAssertEqual(model.selectedAssignmentId, second.assignmentId)
        XCTAssertEqual(model.state, .loading)
        _ = await eventually { source.routeContinuation(second.assignmentId) != nil }
        source.routeContinuation(PreviewFixtures.assignment.assignmentId)?.yield(.ready(PreviewFixtures.route))
        XCTAssertEqual(model.state, .loading)
        model.stop()
    }

    func testColdSharedSelectionWithNoTripNeverChoosesAnApprovedFallback() async {
        let source = MockLiveRunSource()
        let model = MyRouteViewModel(source: source)
        model.prefer(assignmentId: nil)
        model.start()
        _ = await eventually { source.assignmentsContinuation != nil }
        source.assignmentsContinuation?.yield(.ready(PreviewFixtures.guardianAssignments))
        _ = await eventually { model.assignments.count == 2 }
        XCTAssertEqual(model.state, .unavailable)
        XCTAssertNil(model.selectedAssignmentId)
        XCTAssertNil(source.routeContinuation(PreviewFixtures.assignment.assignmentId))
        model.stop()
    }

    func testRouteTabStartsWithTheAssignmentSelectedOnTrack() async {
        await checkSelection(preferred: "a_second", expected: "a_second")
    }

    func testClearingSelectionDropsRouteAndDoesNotRestoreItOnReplay() async {
        let source = MockLiveRunSource()
        let model = MyRouteViewModel(source: source)
        let first = PreviewFixtures.assignment
        model.start()
        _ = await eventually { source.assignmentsContinuation != nil }
        source.assignmentsContinuation?.yield(.ready([first]))
        _ = await eventually { source.routeContinuation(first.assignmentId) != nil }
        source.routeContinuation(first.assignmentId)?.yield(.ready(PreviewFixtures.route))
        _ = await eventually { if case .ready = model.state { return true }; return false }
        model.prefer(assignmentId: nil)
        XCTAssertNil(model.selectedAssignmentId)
        XCTAssertNil(model.currentStop(id: PreviewFixtures.stop.stopId))
        let applied = expectation(description: "Replay applied")
        withObservationTracking { _ = model.assignments } onChange: { applied.fulfill() }
        source.assignmentsContinuation?.yield(.ready([first, PreviewFixtures.guardianAssignments[1]]))
        await fulfillment(of: [applied], timeout: 2)
        XCTAssertEqual(model.state, .unavailable)
        XCTAssertNil(model.selectedAssignmentId)
        model.stop()
    }

    func testNewSharedSelectionWaitsForItsAssignmentListInsteadOfRetainingOldRoute() async {
        let source = MockLiveRunSource()
        let model = MyRouteViewModel(source: source)
        let first = PreviewFixtures.assignment
        let second = AssignmentSummary(assignmentId: "second", relationship: .guardian,
                                       studentDisplayName: "Other Fictional", routeLabel: "Route 4", stopLabel: "Pine")
        model.start()
        _ = await eventually { source.assignmentsContinuation != nil }
        source.assignmentsContinuation?.yield(.ready([first]))
        _ = await eventually { source.routeContinuation(first.assignmentId) != nil }
        model.prefer(assignmentId: second.assignmentId)
        XCTAssertNil(model.selectedAssignmentId)
        source.assignmentsContinuation?.yield(.ready([first, second]))
        _ = await eventually { source.routeContinuation(second.assignmentId) != nil }
        XCTAssertEqual(model.selectedAssignmentId, second.assignmentId)
        source.assignmentsContinuation?.yield(.ready([first]))
        _ = await eventually { model.state == .unavailable }
        XCTAssertNil(model.selectedAssignmentId)
        model.stop()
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
