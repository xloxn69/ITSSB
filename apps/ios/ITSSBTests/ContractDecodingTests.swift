import XCTest
@testable import ITSSB

/// Decodes the shared contract fixtures (docs/08 §10) and maps them into domain types.
final class ContractDecodingTests: XCTestCase {
    func testPublishedSchoolContactDecodesBeforeEnrollment() throws {
        let reply = try ContractFixture.decode(SchoolTransportContactReplyDTO.self, "schoolContact.get.ready")
        XCTAssertEqual(reply.contact?.officeName, "Example School Transport Office")
        XCTAssertEqual(reply.contact?.email, "transport@example.invalid")
    }

    func testDevicePreparationAndAdditiveStartRosterDecode() throws {
        let preparation = try ContractFixture.decode(DeviceRouteRosterDTO.self, "routeRoster.response")
        XCTAssertEqual(preparation.direction, "to_school")
        XCTAssertEqual(preparation.students.count, 2)
        XCTAssertTrue(preparation.students.allSatisfy { $0.checkIn == nil })
        XCTAssertGreaterThan(preparation.authorizedUntilMs, preparation.serverNowMs)
        let receipt = try ContractFixture.decode(DeviceTripReceiptDTO.self, "tripEvent.startRun.prepared")
        XCTAssertEqual(receipt.preparedRoster?.runId, receipt.runId)
        XCTAssertEqual(receipt.preparedRoster?.students.count, 2)
        XCTAssertEqual(receipt.tripIdentity?.routeVersionId, receipt.preparedRoster?.routeVersionId)
        XCTAssertEqual(receipt.tripIdentity?.startedAtMs, receipt.startedAtMs)
        XCTAssertEqual(receipt.tripIdentity?.direction, "to_school")
        let older = try ContractFixture.decode(DeviceTripReceiptDTO.self, "tripEvent.startRun.accepted")
        XCTAssertNil(older.preparedRoster)
        XCTAssertNil(older.tripIdentity)
    }

    func testGuardedDeviceCorrectionDecodesWithAndWithoutOptionalTarget() throws {
        let name = "rosterAction.guardedCorrection.request"
        let guarded = try ContractFixture.decode(DeviceAttendanceCorrectionDTO.self, name)
        XCTAssertEqual(guarded.expectedCurrentCheckInId, guarded.correctsCheckInId)
        var older = try XCTUnwrap(JSONSerialization.jsonObject(with: ContractFixture.data(name)) as? [String: Any])
        older.removeValue(forKey: "expectedCurrentCheckInId")
        let decoded = try JSONDecoder().decode(
            DeviceAttendanceCorrectionDTO.self, from: JSONSerialization.data(withJSONObject: older)
        )
        XCTAssertNil(decoded.expectedCurrentCheckInId)
        XCTAssertEqual(decoded.correctsCheckInId, guarded.correctsCheckInId)
    }

    func testFamilyTripReceiptsKeepCorrectionsAndMissingRecordsDistinct() throws {
        let page = try ContractFixture.decode(FamilyTripReceiptsDTO.self, "checkIns.receiptsForAssignment.ready")
        XCTAssertEqual(page.assignmentId, "demo_assignment_001")
        let receipts = try XCTUnwrap(page.receipts)
        XCTAssertEqual(receipts.count, 2)
        XCTAssertEqual(receipts[0].state, "completed")
        XCTAssertEqual(receipts[0].checkIn?.source, "staff_correction")
        XCTAssertEqual(receipts[0].checkIn?.status, "not_boarded")
        let amendment = try XCTUnwrap(receipts[0].checkIn)
        XCTAssertLessThan(try XCTUnwrap(amendment.originalRecordedAtMs), amendment.recordedAtMs)
        XCTAssertLessThan(amendment.recordedAtMs, amendment.receivedAtMs)
        let record = try XCTUnwrap(EnrollmentMapping.record(amendment))
        let familyLine = record.familyLine(time: "07:30")
        XCTAssertTrue(familyLine.contains("Historical amendment by staff"))
        XCTAssertTrue(familyLine.contains("Original record"))
        XCTAssertEqual(receipts[1].state, "cancelled")
        XCTAssertNil(receipts[1].checkIn)
        XCTAssertNil(page.nextCursor)
    }

    func testDriverShiftInstallationKeepsExpiryAndAcknowledgementsDistinct() throws {
        let receipt = try ContractFixture.decode(DriverSessionDTO.self, "driverSession.installed")
        XCTAssertEqual(receipt.status, .installed)
        let grant = try XCTUnwrap(receipt.grant)
        XCTAssertEqual(grant.driverUserId, "demo_driver_001")
        XCTAssertEqual(grant.routeVersions.first?.routeVersionId, "demo_route_version_003")
        XCTAssertLessThan(try XCTUnwrap(receipt.downloadedAtMs), try XCTUnwrap(receipt.installedAtMs))
        XCTAssertGreaterThan(grant.expiresAtMs, receipt.serverNowMs)
    }

    private let received = Date(timeIntervalSince1970: 1_795_609_085.6)

    private func runSnapshot(_ name: String) throws -> RunSnapshot {
        try DomainMapping.snapshot(from: ContractFixture.decode(MyRunDTO.self, name), receivedAt: received)
    }

    private func runSnapshot(data: Data) throws -> RunSnapshot {
        try DomainMapping.snapshot(from: JSONDecoder().decode(MyRunDTO.self, from: data), receivedAt: received)
    }

    func testDriverRouteMapDecodesAsAnOptionalAdditiveField() throws {
        struct RosterEnvelope: Decodable { let routeMap: DeviceRouteMapDTO? }
        let withMap = try ContractFixture.decode(RosterEnvelope.self, "roster.response")
        XCTAssertEqual(withMap.routeMap?.busLabel, "Bus 12 (demo)")
        XCTAssertEqual(withMap.routeMap?.path.count, 2)
        XCTAssertEqual(withMap.routeMap?.progressCapturedAtMs, 1795608399000)
        XCTAssertNil(withMap.routeMap?.eta)
        let oldServer = try JSONDecoder().decode(RosterEnvelope.self, from: Data("{}".utf8))
        XCTAssertNil(oldServer.routeMap)
    }

    func testReadyRunDecodesEveryField() throws {
        guard case let .ready(assignmentId, routeVersionId, run, clock, _) = try runSnapshot("myRun.ready") else {
            return XCTFail("expected ready")
        }
        XCTAssertEqual(assignmentId, "demo_assignment_001")
        XCTAssertEqual(routeVersionId, "demo_route_version_003")
        XCTAssertEqual(run.runId, "demo_run_001")
        XCTAssertEqual(run.state, .active)
        XCTAssertEqual(run.liveRevision, 27)
        XCTAssertEqual(run.busLabel, "Bus 12")
        XCTAssertEqual(run.gpsStatus, .valid)
        XCTAssertEqual(run.assignedStop.label, "Oak & Pine")
        XCTAssertEqual(run.assignedStop.status, .upcoming)
        XCTAssertEqual(run.assignedStop.coordinate, Coordinate(latitude: 34.105971, longitude: -83.977736))
        XCTAssertEqual(clock.serverNow.timeIntervalSince1970, 1_795_609_085.5, accuracy: 0.000_1)

        let position = try XCTUnwrap(run.position)
        XCTAssertEqual(position.eventId, "5fe2a60d-7c11-45b9-995d-f50192adea42")
        XCTAssertEqual(position.latitude, 34.112587)
        XCTAssertEqual(position.longitude, -83.99113)
        XCTAssertEqual(position.speedMps, 7.2)
        XCTAssertEqual(position.headingDegrees, 130)
        XCTAssertNil(position.horizontalAccuracyM, "explicit null decodes as nil")
    }

    func testExplicitNullsDecodeAsNil() throws {
        guard case let .ready(_, _, run, _, _) = try runSnapshot("myRun.readyNoPosition") else {
            return XCTFail("expected ready")
        }
        XCTAssertNil(run.position, "no position must never become a marker")
        XCTAssertNil(run.gpsStatus)
        XCTAssertNil(run.lastDeviceContactAt)
        XCTAssertEqual(run.liveRevision, 0)
        XCTAssertEqual(run.assignedStop.status, .unknown)
    }

    func testStaleFixtureCarriesAccuracy() throws {
        guard case let .ready(_, _, run, _, _) = try runSnapshot("myRun.stale") else {
            return XCTFail("expected ready")
        }
        XCTAssertEqual(run.position?.horizontalAccuracyM, 12.5)
        XCTAssertNil(run.position?.speedMps)
    }

    func testNoActiveRun() throws {
        XCTAssertEqual(try runSnapshot("myRun.noActiveRun"),
                       .noActiveRun(assignmentId: "demo_assignment_001", routeVersionId: "demo_route_version_003",
                                    clock: ServerClock(serverNow: Date(timeIntervalSince1970: 1_795_609_085.5),
                                                       receivedAt: received),
                                    notices: .none))
    }

    func testAccessUnavailable() throws {
        XCTAssertEqual(try runSnapshot("myRun.accessUnavailable"), .accessUnavailable(.notPermitted))
        let route = try DomainMapping.route(from: ContractFixture.decode(MyRouteDTO.self, "myRoute.accessUnavailable"))
        XCTAssertEqual(route, .accessUnavailable(.unauthenticated))
    }

    func testRouteGeometry() throws {
        guard case let .ready(route) = try DomainMapping.route(
            from: ContractFixture.decode(MyRouteDTO.self, "myRoute.ready")) else { return XCTFail("expected ready") }
        XCTAssertEqual(route.routeVersionId, "demo_route_version_003")
        XCTAssertEqual(route.routeLabel, "Route 17 Morning")
        XCTAssertEqual(route.path.count, 373)
        XCTAssertEqual(route.path.first, Coordinate(latitude: 34.093164, longitude: -83.998823))
        // Previews draw the same road-following line as the shared fixture.
        XCTAssertEqual(route.path, PreviewFixtures.route.path)
        XCTAssertEqual(route.assignedStop.coordinate, PreviewFixtures.stop.coordinate)
        XCTAssertEqual(route.assignedStop.stopId, "demo_stop_003")
        XCTAssertEqual(route.stopChange, PreviewFixtures.route.stopChange)
        XCTAssertEqual(route.assignedStop.schoolInstructions, "North corner beside the fictional library")
    }

    func testOlderRouteWithoutStopInstructionsStillDecodes() throws {
        var root = try XCTUnwrap(JSONSerialization.jsonObject(with: ContractFixture.data("myRoute.ready"))
                                 as? [String: Any])
        var stop = try XCTUnwrap(root["assignedStop"] as? [String: Any])
        stop.removeValue(forKey: "instructions")
        root["assignedStop"] = stop
        let data = try JSONSerialization.data(withJSONObject: root)
        let dto = try JSONDecoder().decode(MyRouteDTO.self, from: data)
        guard case let .ready(route) = try DomainMapping.route(from: dto) else { return XCTFail("expected ready") }
        XCTAssertNil(route.assignedStop.schoolInstructions)
        XCTAssertEqual(route.assignedStop.stopId, "demo_stop_003")
    }

    func testAssignments() throws {
        let result = try DomainMapping.assignments(
            from: ContractFixture.decode(MyAssignmentsDTO.self, "myAssignments.ready"))
        guard case let .ready(list) = result else { return XCTFail("expected ready") }
        XCTAssertEqual(list.map(\.assignmentId), ["demo_assignment_001"])
        XCTAssertEqual(list.first?.relationship, .self)
        XCTAssertEqual(list.first?.studentDisplayName, "Sam Example")
    }

    func testSchoolFamilyLabelsStayWithTheirAuthorizedChild() throws {
        let result = try DomainMapping.assignments(
            from: ContractFixture.decode(MyAssignmentsDTO.self, "myAssignments.familyLabels"))
        guard case let .ready(list) = result else { return XCTFail("expected ready") }
        XCTAssertEqual(ChildTrips.groups(list).map(\.label), ["Sam Example · Sam A", "Sam Example · Sam B"])
        let remaining = try XCTUnwrap(list.last)
        XCTAssertEqual(ChildTrips.label(for: remaining, in: [remaining]), "Sam Example · Sam B")
        var duplicate = remaining
        duplicate.familyLabel = "Sam A"
        let literal = AssignmentSummary(assignmentId: "literal", relationship: .guardian,
                                        studentDisplayName: "Sam Example", routeLabel: "Route", stopLabel: "Stop",
                                        studentId: "third", familyLabel: "Sam A · School record 1")
        XCTAssertEqual(Set(ChildTrips.groups([list[0], duplicate, literal]).map(\.label)).count, 3)
    }

    // MARK: Validation

    func testInvalidCoordinatesDropThePositionButKeepTheRun() throws {
        for (key, value) in [("latitude", 91.0), ("longitude", -181.0)] {
            let data = try ContractFixture.patched("myRun.ready", "run.lastPosition.\(key)", value)
            guard case let .ready(_, _, run, _, _) = try runSnapshot(data: data) else {
                return XCTFail("expected ready")
            }
            XCTAssertNil(run.position, "\(key) out of range must not become a marker")
            XCTAssertEqual(run.assignedStop.label, "Oak & Pine")
        }
    }

    func testFarFutureCaptureTimeIsRejected() throws {
        let future = 1_795_609_085_500.0 + 10 * 60 * 1000
        let data = try ContractFixture.patched("myRun.ready", "run.lastPosition.capturedAtMs", future)
        guard case let .ready(_, _, run, _, _) = try runSnapshot(data: data) else { return XCTFail("expected ready") }
        XCTAssertNil(run.position)
    }

    func testNegativeAccuracyIsRejected() throws {
        let data = try ContractFixture.patched("myRun.ready", "run.lastPosition.horizontalAccuracyM", -1.0)
        guard case let .ready(_, _, run, _, _) = try runSnapshot(data: data) else { return XCTFail("expected ready") }
        XCTAssertNil(run.position)
    }

    func testFractionalRevisionIsAnError() throws {
        let data = try ContractFixture.patched("myRun.ready", "run.liveRevision", 1.5)
        XCTAssertThrowsError(try runSnapshot(data: data)) {
            XCTAssertEqual($0 as? MappingError, .invalidField("run.liveRevision"))
        }
    }

    func testUnknownRunStateIsAnError() throws {
        let data = try ContractFixture.patched("myRun.ready", "run.state", "paused")
        XCTAssertThrowsError(try runSnapshot(data: data))
    }

    func testUnsupportedSchemaVersionIsAnError() throws {
        let data = try ContractFixture.patched("myRun.noActiveRun", "schemaVersion", 2)
        XCTAssertThrowsError(try runSnapshot(data: data)) {
            XCTAssertEqual($0 as? MappingError, .unsupportedSchemaVersion(2))
        }
    }

    func testUnknownStatusFailsToDecode() throws {
        let data = try ContractFixture.patched("myRun.noActiveRun", "status", "maybe")
        XCTAssertThrowsError(try JSONDecoder().decode(MyRunDTO.self, from: data))
    }

    func testConvexSpecialFloatEncodingDecodes() throws {
        // Convex sends non-finite floats as {"$float": base64 little-endian}; NaN must not become a marker.
        var nan = Double.nan
        let encoded = Data(bytes: &nan, count: MemoryLayout<Double>.size).base64EncodedString()
        let data = try ContractFixture.patched("myRun.ready", "run.lastPosition.latitude", ["$float": encoded])
        guard case let .ready(_, _, run, _, _) = try runSnapshot(data: data) else { return XCTFail("expected ready") }
        XCTAssertNil(run.position)
    }
}

final class StaffTripHistoryDecodingTests: XCTestCase {
    func testStaffTripHistoryKeepsSchoolDateSeparateFromReceipt() throws {
        struct HistoryPage: Decodable {
            let runs: [StaffTripHistoryTimingDTO]
        }
        let page = try ContractFixture.decode(HistoryPage.self, "checkIns.tripPage.ready")
        XCTAssertEqual(page.runs.first?.serviceDate, "2026-11-25")
        XCTAssertEqual(page.runs.first?.startCapturedAtMs, 1_795_607_999_000)
        XCTAssertEqual(page.runs.first?.receivedAtMs, 1_795_608_000_200)
        XCTAssertEqual(page.runs.first?.routeVersionId, "demo_route_version_001")
        XCTAssertEqual(page.runs.first?.deviceId, "demo_device_001")
        XCTAssertEqual(page.runs.first?.busLabelAtAcceptance, "Bus 12")
        XCTAssertNil(page.runs.last?.busLabelAtAcceptance)
        XCTAssertEqual(page.runs.first?.direction, "to_school")
        XCTAssertEqual(page.runs.first?.studentAttendance?.roster?.stopLabel, "Oak & Pine")
        XCTAssertEqual(page.runs.first?.studentAttendance?.checkIn?.source, "student_qr_claim")
        XCTAssertNil(page.runs.last?.studentAttendance)
        XCTAssertNil(page.runs.last?.serviceDate)
        XCTAssertNil(page.runs.last?.routeVersionId)
        XCTAssertNil(page.runs.last?.deviceId)
        XCTAssertNil(page.runs.last?.direction)
    }

    func testStaffRunAttendanceKeepsCapturedStartSeparateFromAcceptance() throws {
        let recorded = try ContractFixture.decode(StaffTripHistoryTimingDTO.self, "checkIns.runAttendance.recorded")
        let legacy = try ContractFixture.decode(StaffTripHistoryTimingDTO.self, "checkIns.runAttendance.legacy")
        XCTAssertEqual(recorded.startCapturedAtMs, 1_795_597_200_000)
        XCTAssertEqual(recorded.startedAtMs, 1_795_608_000_000)
        XCTAssertNil(legacy.startCapturedAtMs)
        XCTAssertEqual(legacy.startedAtMs, 1_795_521_600_000)
    }

    func testStaffRunHistoryDistinguishesAnUnnamedReplacement() throws {
        let replacement = try ContractFixture.decode(
            StaffTripHistoryTimingDTO.self, "checkIns.runAttendance.replacement"
        )
        let legacy = try ContractFixture.decode(StaffTripHistoryTimingDTO.self, "checkIns.runAttendance.legacy")
        XCTAssertEqual(replacement.history?.first?.replacementSelected, true)
        XCTAssertNil(legacy.history?.first?.replacementSelected)
    }

    func testStaffTripRouteChoicesDecodeOlderVersionsWithoutInventingDirection() throws {
        struct ChoicePage: Decodable {
            let versions: [StaffTripRouteChoiceDTO]
        }
        let page = try ContractFixture.decode(ChoicePage.self, "checkIns.tripRouteChoices.ready")
        XCTAssertEqual(page.versions.first?.versionNumber, 2)
        XCTAssertEqual(page.versions.first?.direction, "to_school")
        XCTAssertEqual(page.versions.first?.terminalStopLabel, "Fictional School")
        XCTAssertNil(page.versions.last?.terminalStopLabel)
        XCTAssertNil(page.versions.last?.versionNumber)
        XCTAssertNil(page.versions.last?.direction)
    }

    func testStaffTripBusChoicesDecodeRecordedNames() throws {
        struct BusPage: Decodable {
            let names: [StaffTripBusChoiceDTO]
        }
        let page = try ContractFixture.decode(BusPage.self, "checkIns.tripBusChoices.ready")
        XCTAssertEqual(page.names.map(\.label), ["Bus 12"])
    }
}
