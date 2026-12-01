import XCTest
@testable import ITSSB

@MainActor
final class FamilyAccessTests: XCTestCase {
    private let alex = PreviewFixtures.assignment

    private func started(_ source: MockLiveRunSource) async -> TrackViewModel {
        let model = TrackViewModel(source: source)
        model.start()
        let subscribed = await eventually { source.assignmentsContinuation != nil }
        XCTAssertTrue(subscribed)
        return model
    }

    private func ready(_ assignmentId: String) -> RunSnapshot {
        .ready(assignmentId: assignmentId, routeVersionId: PreviewFixtures.route.routeVersionId,
               run: PreviewFixtures.run(position: PreviewFixtures.position(capturedSecondsAgo: 2)),
               clock: .deviceOnly, notices: .none)
    }

    func testSchoolApprovalMovesSetupToTheApprovedTrip() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        defer { model.stop() }
        source.assignmentsContinuation?.yield(.ready([]))
        let setup = await eventually { model.state == .noApprovedTrips }
        XCTAssertTrue(setup)
        source.assignmentsContinuation?.yield(.ready([alex]))
        let subscribed = await eventually { source.runContinuation(alex.assignmentId) != nil }
        XCTAssertTrue(subscribed)
        source.runContinuation(alex.assignmentId)?.yield(ready(alex.assignmentId))
        let tracking = await eventually { if case .tracking = model.state { return true }; return false }
        XCTAssertTrue(tracking)
        XCTAssertEqual(model.selectedAssignmentId, alex.assignmentId)
    }

    func testUnprovisionedWireResponseKeepsTrackingClosed() async throws {
        let source = MockLiveRunSource()
        let model = await started(source)
        defer { model.stop() }
        let response = Data(#"""
            {"schemaVersion":1,"serverNowMs":1795609085500,"status":"access_unavailable","reason":"not_permitted"}
            """#.utf8)
        let dto = try JSONDecoder().decode(MyAssignmentsDTO.self, from: response)
        source.assignmentsContinuation?.yield(try DomainMapping.assignments(from: dto))
        let denied = await eventually { model.state == .accessUnavailable }
        XCTAssertTrue(denied)
        XCTAssertNil(model.selectedAssignmentId)
        XCTAssertEqual(source.runSubscriptionCount, 0)
    }

    func testMissingNotificationTripDoesNotBecomeFirstUseSetup() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        defer { model.stop() }
        model.open(assignmentId: "removed_assignment")
        source.assignmentsContinuation?.yield(.ready([]))
        let denied = await eventually { model.state == .accessUnavailable }
        XCTAssertTrue(denied)
        XCTAssertTrue(model.requestedTripUnavailable)
        XCTAssertEqual(source.runSubscriptionCount, 0)
    }

    func testNotificationAfterConfirmedEmptyAssignmentsImmediatelyShowsMissingTrip() async {
        let source = MockLiveRunSource()
        let model = await started(source)
        defer { model.stop() }
        source.assignmentsContinuation?.yield(.ready([]))
        let setup = await eventually { model.state == .noApprovedTrips }
        XCTAssertTrue(setup)
        model.open(assignmentId: "removed_assignment")
        XCTAssertEqual(model.state, .accessUnavailable)
        XCTAssertTrue(model.requestedTripUnavailable)
        XCTAssertNil(model.selectedAssignmentId)
        XCTAssertNil(model.pendingAssignmentId)
        XCTAssertEqual(source.runSubscriptionCount, 0)
    }
}
