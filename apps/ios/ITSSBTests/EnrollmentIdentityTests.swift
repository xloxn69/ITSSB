import XCTest
@testable import ITSSB

@MainActor
final class EnrollmentIdentityTests: XCTestCase {
    private func draft(_ source: EnrollmentRetrySource) async -> JoinRouteViewModel {
        let model = JoinRouteViewModel(source: source, initialCode: "AAAA-BBBB-CCCC-DDDD-EEEE")
        await model.checkCode()
        model.studentName = "Alex Fictional"
        model.address = "12 Fictional Lane"
        model.stop = .schoolChooses
        return model
    }

    private func waitForCalls(_ count: Int, _ source: EnrollmentRetrySource) async {
        for _ in 0..<10_000 {
            if source.calls.count == count { return }
            await Task.yield()
        }
        XCTFail("Expected enrollment command did not arrive")
    }

    func testRequiresExplicitRelationshipAndGuardiansOwnName() async {
        let source = EnrollmentRetrySource()
        let model = await draft(source)
        XCTAssertFalse(model.canSend)
        await model.send()
        XCTAssertTrue(source.calls.isEmpty)
        model.relationship = .guardian
        XCTAssertFalse(model.canSend)
        model.applicantName = "Jordan Guardian"
        XCTAssertTrue(model.canSend)
        model.relationship = .student
        model.applicantName = ""
        XCTAssertTrue(model.canSend)
    }

    func testGuardianRetryKeepsExactRelationshipAndOwnNameThroughStaleEdits() async {
        let source = EnrollmentRetrySource()
        let model = await draft(source)
        model.relationship = .guardian
        model.applicantName = "Jordan Guardian"
        let first = Task { await model.send() }
        await waitForCalls(1, source)
        source.lose(0, afterCommit: true)
        await first.value
        model.relationship = .student
        model.applicantName = "Changed Name"
        model.edited()
        let retry = Task { await model.retryPendingSubmission() }
        await waitForCalls(2, source)
        XCTAssertEqual(source.calls[0], source.calls[1])
        guard case let .join(input) = source.calls[1] else { return XCTFail("Expected join") }
        XCTAssertEqual(input.relationship, .guardian)
        XCTAssertEqual(input.applicantName, "Jordan Guardian")
        XCTAssertEqual(model.submittedRequest, input)
        source.accept(1)
        await retry.value
        XCTAssertTrue(model.startAnotherRequest())
        XCTAssertNil(model.relationship)
        XCTAssertTrue(model.applicantName.isEmpty)
    }

    func testLegacyPreviewStillDecodesWithoutAccountContext() throws {
        let data = Data("""
        {"status":"ready","routeLabel":"Fictional route","direction":"to_school",
        "expiresAtMs":1900000000000,"stops":[]}
        """.utf8)
        let dto = try JSONDecoder().decode(PreviewInvitationDTO.self, from: data)
        guard case let .ready(preview) = try EnrollmentMapping.preview(dto) else { return XCTFail("Expected preview") }
        XCTAssertNil(preview.applicantAccount)
    }
}
