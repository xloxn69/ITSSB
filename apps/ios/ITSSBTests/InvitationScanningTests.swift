import XCTest
@testable import ITSSB

@MainActor
final class InvitationScanningTests: XCTestCase {
    private let code = "ABCD-EFGH-JKMN-PQRS-TVWX"
    private let replacement = "FFFF-GGGG-HHHH-JJJJ-KKKK"

    func testControlledHostsAreExplicitAndRejectPathsWildcardsAndCredentials() {
        let hosts = EnrollmentLinks.hosts(from: " School.Example.Invalid, *.invalid, user@untrusted.invalid, "
                                         + "bad.invalid/join, bad.invalid?token=x, port.invalid:443, bad.invalid:0")
        XCTAssertEqual(hosts, ["example.invalid", "school.example.invalid", "port.invalid:443"])
        XCTAssertNotNil(ScopedToken.parse("https://school.example.invalid/join?token=\(code)",
                                          purpose: .routeEnrollment, allowedHosts: hosts))
        XCTAssertNil(ScopedToken.parse("https://other.invalid/join?token=\(code)",
                                       purpose: .routeEnrollment, allowedHosts: hosts))
    }

    func testRouteScanRequiresMatchingPurposeAndExplicitReview() async {
        let source = EnrollmentRetrySource()
        let model = JoinRouteViewModel(source: source, initialCode: replacement)
        for text in ["https://example.invalid/link?token=\(code)",
                     "https://example.invalid/checkin?token=\(code)",
                     "https://untrusted.invalid/join?token=\(code)", "bad code"] {
            XCTAssertFalse(model.useScannedInvitation(text))
            XCTAssertEqual(model.codeText, replacement)
        }
        XCTAssertTrue(model.useScannedInvitation("https://example.invalid/join?token=\(code)"))
        XCTAssertEqual(model.codeText, code)
        XCTAssertEqual(model.phase, .enterCode)
        XCTAssertFalse(model.canSend)
        XCTAssertTrue(source.calls.isEmpty)
        await model.checkCode()
        guard case .form = model.phase else { return XCTFail("The route must be reviewed") }
        XCTAssertFalse(model.canSend)
    }

    func testGuardianScanNeverSubmitsOrAcceptsOtherPurposes() {
        let source = EnrollmentRetrySource()
        let model = LinkStudentViewModel(source: source, initialCode: replacement)
        for text in ["https://example.invalid/join?token=\(code)",
                     "https://example.invalid/checkin?token=\(code)", "bad code"] {
            XCTAssertFalse(model.useScannedInvitation(text))
            XCTAssertEqual(model.codeText, replacement)
        }
        XCTAssertTrue(model.useScannedInvitation("https://example.invalid/link?token=\(code)"))
        XCTAssertEqual(model.codeText, code)
        XCTAssertFalse(model.canSend)
        XCTAssertTrue(source.calls.isEmpty)
        model.guardianName = "Jordan Fictional"
        XCTAssertTrue(model.canSend)
        XCTAssertTrue(source.calls.isEmpty)
    }

    func testScanningAnotherRouteClearsThePreviousStopAndPreview() async {
        let model = JoinRouteViewModel(source: EnrollmentRetrySource(), initialCode: code)
        await model.checkCode()
        model.stop = .stop("stopA")
        model.relationship = .guardian
        model.applicantName = "Jordan Fictional"
        XCTAssertTrue(model.useScannedInvitation(replacement))
        XCTAssertEqual(model.phase, .enterCode)
        XCTAssertNil(model.stop)
        XCTAssertEqual(model.relationship, .guardian)
        XCTAssertEqual(model.applicantName, "Jordan Fictional")
    }

    func testLateRouteScanCannotChangeAnUnansweredOrAcceptedCommand() async {
        let source = EnrollmentRetrySource()
        let model = JoinRouteViewModel(source: source, initialCode: code)
        await model.checkCode()
        model.relationship = .student
        model.studentName = "Alex Fictional"
        model.address = "12 Fictional Lane"
        model.stop = .schoolChooses
        let send = Task { await model.send() }
        await waitForCall(1, source)
        XCTAssertFalse(model.useScannedInvitation(replacement))
        source.lose(0, afterCommit: true)
        await send.value
        XCTAssertFalse(model.useScannedInvitation(replacement))
        XCTAssertEqual(model.codeText, code)
        let retry = Task { await model.retryPendingSubmission() }
        await waitForCall(2, source)
        XCTAssertEqual(source.calls[0], source.calls[1])
        source.accept(1)
        await retry.value
        XCTAssertFalse(model.useScannedInvitation(replacement))
    }

    func testLateGuardianScanCannotChangeAnUnansweredOrAcceptedCommand() async {
        let source = EnrollmentRetrySource()
        let model = LinkStudentViewModel(source: source, initialCode: code)
        model.guardianName = "Jordan Fictional"
        let send = Task { await model.send() }
        await waitForCall(1, source)
        XCTAssertFalse(model.useScannedInvitation(replacement))
        source.lose(0, afterCommit: true)
        await send.value
        XCTAssertFalse(model.useScannedInvitation(replacement))
        XCTAssertEqual(model.codeText, code)
        let retry = Task { await model.retryPendingSubmission() }
        await waitForCall(2, source)
        XCTAssertEqual(source.calls[0], source.calls[1])
        source.accept(1)
        await retry.value
        XCTAssertFalse(model.useScannedInvitation(replacement))
    }

    private func waitForCall(_ count: Int, _ source: EnrollmentRetrySource) async {
        for _ in 0..<10_000 {
            if source.calls.count == count { return }
            await Task.yield()
        }
        XCTFail("Expected invitation submission did not arrive")
    }
}
