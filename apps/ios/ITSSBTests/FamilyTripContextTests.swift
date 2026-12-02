import Observation
import XCTest
@testable import ITSSB

final class FamilyTripContextTests: XCTestCase {
    private func assignment(_ id: String, child: String? = "one", direction: TripDirection? = .toSchool)
        -> AssignmentSummary {
        AssignmentSummary(assignmentId: id, relationship: .guardian, studentDisplayName: "Sam Fictional",
                          routeLabel: "Same route", stopLabel: "Oak", studentId: child, direction: direction)
    }

    func testDirectionsBelongToOneChildAndSameNameSiblingsStaySeparate() {
        let groups = ChildTrips.groups([assignment("am"), assignment("pm", direction: .fromSchool),
                                        assignment("sibling", child: "two")])
        XCTAssertEqual(groups.count, 2)
        XCTAssertEqual(groups[0].trips.map(\.assignmentId), ["am", "pm"])
        XCTAssertNotEqual(groups[0].label, groups[1].label)
        XCTAssertNotEqual(groups[0].tripTitle(groups[0].trips[0]), groups[0].tripTitle(groups[0].trips[1]))
    }

    func testLegacyNamesNeverMergeAndUnknownDirectionIsNotParsed() {
        let groups = ChildTrips.groups([assignment("am", child: nil, direction: nil),
                                        assignment("pm", child: nil, direction: nil)])
        XCTAssertEqual(groups.count, 2)
        XCTAssertNil(groups[0].trips[0].direction)
        XCTAssertNotEqual(groups[0].label, groups[1].label)
    }

    func testDuplicateTripOptionsRemainDistinctAndOrderingDoesNotRenameRecords() {
        let first = assignment("a"), second = assignment("b"), sibling = assignment("c", child: "two")
        let groups = ChildTrips.groups([first, second, sibling])
        XCTAssertNotEqual(groups[0].tripTitle(first), groups[0].tripTitle(second))
        XCTAssertEqual(ChildTrips.groups([sibling, second, first]).map(\.label), groups.map(\.label))
    }

    func testOldAssignmentResponsesStillDecodeWithoutGroupingFields() throws {
        let data = Data("""
        {"assignmentId":"old","relationship":"self","studentDisplayName":"Sam Fictional",
        "routeLabel":"Morning","stopLabel":"Oak"}
        """.utf8)
        let dto = try JSONDecoder().decode(AssignmentSummaryDTO.self, from: data)
        XCTAssertNil(dto.studentId)
        XCTAssertNil(dto.direction)
    }

    func testCheckInKeepsDirectionsAndStopsWithoutOfferingGuardianAssignments() throws {
        let data = Data("""
        {"status":"ready","schemaVersion":1,"serverNowMs":1000,"assignments":[
          {"assignmentId":"am","studentId":"a","relationship":"self","studentDisplayName":"Sam",
           "routeLabel":"Route 17","stopLabel":"Oak","direction":"to_school"},
          {"assignmentId":"pm","studentId":"a","relationship":"self","studentDisplayName":"Sam",
           "routeLabel":"Route 17","stopLabel":"Maple","direction":"from_school"},
          {"assignmentId":"linked","studentId":"b","relationship":"guardian","studentDisplayName":"Sam",
           "routeLabel":"Route 17","stopLabel":"Oak","direction":"to_school"},
          {"assignmentId":"legacy","relationship":"self","studentDisplayName":"Alex",
           "routeLabel":"Morning","stopLabel":"Hill"}
        ]}
        """.utf8)
        let assignments = try EnrollmentMapping.ownAssignments(JSONDecoder().decode(MyAssignmentsDTO.self, from: data))
        XCTAssertEqual(assignments.map(\.id), ["am", "pm", "legacy"])
        XCTAssertEqual(assignments.map(\.direction), [.toSchool, .fromSchool, nil])
        XCTAssertEqual(assignments.map(\.stopLabel), ["Oak", "Maple", "Hill"])
        XCTAssertEqual(assignments[0].studentLabel, assignments[1].studentLabel)
        XCTAssertNotEqual(assignments[0].studentLabel, "Sam")
        XCTAssertNotEqual(assignments[0].tripTitle, assignments[1].tripTitle)
        XCTAssertEqual(assignments[2].tripTitle, "Direction unavailable · Morning")
    }

    @MainActor
    func testOneChildWithTwoDirectionsDoesNotBecomeTwoStudents() async {
        let source = MockLiveRunSource()
        let model = TrackViewModel(source: source)
        model.start()
        _ = await eventually { source.assignmentsContinuation != nil }
        source.assignmentsContinuation?.yield(.ready([assignment("am"), assignment("pm", direction: .fromSchool)]))
        _ = await eventually { model.assignments.count == 2 }
        XCTAssertFalse(model.dashboardAvailable)
        model.stop()
    }
    @MainActor
    func testWarmRemovedTripRequestAndSelectedTripRevocationNeverFallBack() async {
        let source = MockLiveRunSource()
        let model = TrackViewModel(source: source)
        let alex = PreviewFixtures.guardianAssignments[0]
        let jordan = PreviewFixtures.guardianAssignments[1]
        model.start()
        _ = await eventually { source.assignmentsContinuation != nil }
        source.assignmentsContinuation?.yield(.ready([alex, jordan]))
        _ = await eventually { model.selectedAssignmentId == alex.assignmentId }
        model.open(assignmentId: "removed")
        XCTAssertTrue(model.requestedTripUnavailable)
        XCTAssertNil(model.selectedAssignmentId)
        source.assignmentsContinuation?.yield(.ready([alex, jordan]))
        _ = await eventually { model.state == .accessUnavailable }
        XCTAssertNil(model.selectedAssignmentId)
        model.retry()
        _ = await eventually { source.assignmentSubscriptionCount == 2 }
        source.assignmentsContinuation?.yield(.ready([alex, jordan]))
        _ = await eventually { model.selectedAssignmentId == alex.assignmentId }
        source.assignmentsContinuation?.yield(.ready([jordan]))
        _ = await eventually { model.state == .accessUnavailable }
        XCTAssertTrue(model.requestedTripUnavailable)
        XCTAssertNil(model.selectedAssignmentId)
        XCTAssertTrue(model.assignments.isEmpty)
        model.stop()
    }

    @MainActor
    func testDenialBeforeAssignmentRemovalNeverChoosesAnotherChild() async {
        for denial in ["run", "route", "assignments"] {
            let source = MockLiveRunSource()
            let model = TrackViewModel(source: source)
            let first = PreviewFixtures.guardianAssignments[0]
            let second = PreviewFixtures.guardianAssignments[1]
            model.start()
            _ = await eventually { source.assignmentsContinuation != nil }
            source.assignmentsContinuation?.yield(.ready([first, second]))
            _ = await eventually { source.runContinuation(first.assignmentId) != nil
                && source.routeContinuation(first.assignmentId) != nil }
            if denial == "run" {
                source.runContinuation(first.assignmentId)?.yield(.accessUnavailable(.notPermitted))
            } else if denial == "route" {
                source.routeContinuation(first.assignmentId)?.yield(.accessUnavailable(.notPermitted))
            } else {
                source.assignmentsContinuation?.yield(.accessUnavailable(.notPermitted))
            }
            _ = await eventually { model.state == .accessUnavailable }
            let applied = expectation(description: "Removal snapshot applied")
            withObservationTracking { _ = model.assignments } onChange: { applied.fulfill() }
            source.assignmentsContinuation?.yield(.ready([second]))
            await fulfillment(of: [applied], timeout: 2)
            XCTAssertEqual(model.state, .accessUnavailable, denial)
            XCTAssertTrue(model.requestedTripUnavailable, denial)
            XCTAssertNil(model.selectedAssignmentId, denial)
            model.stop()
        }
    }
}
