import XCTest
@testable import ITSSB

final class TripUpdateTests: XCTestCase {
    func testMixedInboxRetainsFactsWithoutInventingAnEstimate() throws {
        let alerts = try XCTUnwrap(NotificationMapping.alerts(from: ContractFixture.decode(
            MyAlertsDTO.self, "myAlerts.tripUpdates")))
        XCTAssertEqual(alerts.count, 3)
        XCTAssertEqual(alerts.first?.tripUpdate?.kind, .replacementStarted)
        let cancelled = try XCTUnwrap(alerts.first { $0.tripUpdate?.kind == .cancelled })
        XCTAssertNil(cancelled.estimate)
        XCTAssertNil(cancelled.predictedArrivalAt)
        XCTAssertNil(cancelled.predictionGeneratedAt)
        XCTAssertEqual(cancelled.tripUpdate?.serviceDate, "2026-11-25")
        XCTAssertEqual(alerts.filter { $0.estimate != nil }.count, 1)
    }

    func testOperationalFactCannotConfirmTheCurrentTripOrAnotherAssignmentsState() throws {
        let alerts = try XCTUnwrap(NotificationMapping.alerts(from: ContractFixture.decode(
            MyAlertsDTO.self, "myAlerts.tripUpdates")))
        let alert = try XCTUnwrap(alerts.first)
        let snapshot = RunSnapshot.noActiveRun(assignmentId: alert.assignmentId, routeVersionId: "route",
                                                clock: .deviceOnly, notices: .none)
        XCTAssertEqual(AlertCurrency.make(alert: alert, snapshot: nil, failed: false), .checking)
        XCTAssertEqual(AlertCurrency.make(alert: alert, snapshot: snapshot, failed: false), .recordedUpdate)
        XCTAssertEqual(AlertCurrency.make(alert: alert, snapshot: snapshot, failed: true), .unknown)
        XCTAssertEqual(AlertCurrency.make(alert: alert, snapshot: snapshot, failed: false,
                                          connectionLost: true), .unconfirmed)
        let other = RunSnapshot.noActiveRun(assignmentId: "other", routeVersionId: "route",
                                             clock: .deviceOnly, notices: .none)
        XCTAssertEqual(AlertCurrency.make(alert: alert, snapshot: other, failed: false), .unknown)
    }

    func testOperationalOptInIsIndependentAndDefaultsOffOnOlderResponses() throws {
        let old = try XCTUnwrap(NotificationMapping.preference(from: ContractFixture.decode(
            MyPreferenceDTO.self, "myPreference.default")))
        let enabled = try XCTUnwrap(NotificationMapping.preference(from: ContractFixture.decode(
            MyPreferenceDTO.self, "myPreference.tripUpdates")))
        XCTAssertFalse(old.tripUpdatesEnabled)
        XCTAssertTrue(enabled.tripUpdatesEnabled)
        XCTAssertFalse(enabled.approachingEnabled)
    }
}
