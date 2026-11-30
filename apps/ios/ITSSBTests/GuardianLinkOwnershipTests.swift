import XCTest
@testable import ITSSB

@MainActor
private final class GuardianLinkAuth: AuthSession {
    let isConfigured = true
    var accountId: String? = "fictional-account-A"
    var accountLabel: String? = "guardian@example.com"
    var cleanup: (() -> Void)?
    func restore() async throws -> Bool { true }
    func sendEmailCode(to email: String) async throws {}
    func resendEmailCode() async throws {}
    func verifyEmailCode(_ code: String) async throws {}
    func signInWithApple() async throws {}
    func signOut() async { cleanup?() }
}

@MainActor
final class GuardianLinkOwnershipTests: XCTestCase {
    private let code = "AAAA-BBBB-CCCC-DDDD-EEEE"

    private func waitUntil(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<10_000 {
            if condition() { return }
            await Task.yield()
        }
        XCTFail("Driven guardian-link event was not consumed", file: file, line: line)
    }

    /// Recreating Account represents both Back → Link and closing/reopening
    /// its sheet. These are the same accessors used by the actual destinations.
    func testAccountReopeningAndMyRouteRetryTheSameUncertainCommand() async throws {
        let session = SessionStore(auth: GuardianLinkAuth())
        await session.restore()
        let source = EnrollmentRetrySource()
        let first = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        first.codeText = code
        first.guardianName = "Jordan Guardian"
        let sending = Task { await first.send() }
        await waitUntil { source.calls.count == 1 }
        let reopened = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        XCTAssertTrue(reopened === first, "Back and reopening must keep the in-flight command")
        XCTAssertTrue(reopened.sending)
        source.lose(0, afterCommit: true)
        await sending.value
        let route = FamilyActionsView(source: source, session: session)
        let fromRoute = try XCTUnwrap(route.linkStudentModel)
        XCTAssertTrue(fromRoute === reopened, "Account and My Route must share command ownership")
        XCTAssertEqual(fromRoute.outcome, .unconfirmed)
        XCTAssertTrue(fromRoute.fieldsLocked)
        XCTAssertEqual(fromRoute.codeText, code)
        XCTAssertEqual(fromRoute.guardianName, "Jordan Guardian")
        XCTAssertFalse(fromRoute.startAnotherRequest())
        let retry = Task { await fromRoute.retryPendingSubmission() }
        await waitUntil { source.calls.count == 2 }
        XCTAssertEqual(source.calls[1], source.calls[0])
        source.accept(1)
        await retry.value
        XCTAssertEqual(source.acceptedCount, 1)
        let receipt = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        XCTAssertEqual(receipt.outcome, .sent)
        XCTAssertTrue(receipt.startAnotherRequest())
        XCTAssertTrue(fromRoute.codeText.isEmpty)
        XCTAssertTrue(fromRoute.guardianName.isEmpty)
        XCTAssertNil(fromRoute.outcome)
        XCTAssertFalse(fromRoute.fieldsLocked)
        XCTAssertNotEqual(fromRoute.requestId, source.calls[0].requestId)
    }

    func testSignOutDiscardsTheDraftBeforeProviderCleanupAndSameAccountSignInStartsFresh() async throws {
        let auth = GuardianLinkAuth()
        let session = SessionStore(auth: auth)
        await session.restore()
        let source = EnrollmentRetrySource()
        let originalId: String
        weak var retained: LinkStudentViewModel?
        do {
            let first = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
            first.codeText = code
            first.guardianName = "Jordan Guardian"
            originalId = first.requestId
            retained = first
        }
        auth.cleanup = {
            XCTAssertNil(retained, "The session must drop private drafts before asynchronous sign-out cleanup")
            XCTAssertNil(AccountView(session: session, enrollment: source).linkStudentModel)
        }
        // Only the session retains the draft before signing out.
        XCTAssertNotNil(retained)
        await session.signOut()
        auth.cleanup = nil
        XCTAssertNil(retained)
        await session.restore()
        let next = try XCTUnwrap(FamilyActionsView(source: source, session: session).linkStudentModel)
        XCTAssertTrue(next.codeText.isEmpty)
        XCTAssertTrue(next.guardianName.isEmpty)
        XCTAssertNil(next.outcome)
        XCTAssertNotEqual(next.requestId, originalId)
    }

    func testDifferentIdentityWithTheSameDisplayLabelDropsThePreviousDraft() async throws {
        let auth = GuardianLinkAuth()
        let session = SessionStore(auth: auth)
        await session.restore()
        let source = EnrollmentRetrySource()
        let originalId: String
        weak var retained: LinkStudentViewModel?
        do {
            let first = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
            first.codeText = code
            first.guardianName = "Jordan Guardian"
            originalId = first.requestId
            retained = first
            let sending = Task { await first.send() }
            await waitUntil { source.calls.count == 1 }
            source.lose(0, afterCommit: true)
            await sending.value
            XCTAssertEqual(first.outcome, .unconfirmed)
        }
        auth.accountId = "fictional-account-B"
        XCTAssertEqual(session.accountId, "fictional-account-B", "The shell observes the provider identity")
        XCTAssertNil(retained, "Account identity changes drop the old draft even before another link screen opens")
        let next = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        XCTAssertTrue(next.codeText.isEmpty)
        XCTAssertTrue(next.guardianName.isEmpty)
        XCTAssertNil(next.outcome)
        XCTAssertNotEqual(next.requestId, originalId)
    }

    func testChangingOnlyTheDisplayLabelRetainsTheExactPendingCommand() async throws {
        let auth = GuardianLinkAuth()
        let session = SessionStore(auth: auth)
        await session.restore()
        let source = EnrollmentRetrySource()
        let first = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        first.codeText = code
        first.guardianName = "Jordan Guardian"
        let sending = Task { await first.send() }
        await waitUntil { source.calls.count == 1 }
        source.lose(0, afterCommit: false)
        await sending.value
        auth.accountLabel = "changed-guardian@example.com"
        let reopened = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        XCTAssertTrue(reopened === first)
        XCTAssertEqual(reopened.outcome, .unconfirmed)
        let retry = Task { await reopened.retryPendingSubmission() }
        await waitUntil { source.calls.count == 2 }
        XCTAssertEqual(source.calls[1], source.calls[0])
        source.accept(1)
        await retry.value
    }

    func testLateOldAccountReplyCannotRestoreItsCommandIntoTheNextAccount() async throws {
        let auth = GuardianLinkAuth()
        let session = SessionStore(auth: auth)
        await session.restore()
        let source = EnrollmentRetrySource()
        let first = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        first.codeText = code
        first.guardianName = "Jordan Guardian"
        let sending = Task { await first.send() }
        await waitUntil { source.calls.count == 1 }
        await session.signOut()
        auth.accountId = "fictional-account-B"
        await session.restore()
        let next = try XCTUnwrap(FamilyActionsView(source: source, session: session).linkStudentModel)
        XCTAssertFalse(next === first)
        source.lose(0, afterCommit: true)
        await sending.value
        let reopened = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        XCTAssertTrue(reopened === next)
        XCTAssertTrue(reopened.codeText.isEmpty)
        XCTAssertTrue(reopened.guardianName.isEmpty)
        XCTAssertNil(reopened.outcome)
        XCTAssertFalse(reopened.fieldsLocked)
        XCTAssertNotEqual(reopened.requestId, first.requestId)
    }

    func testMissingProviderIdentityNeverReusesAnEarlierDraftOrItsDisplayLabel() async throws {
        let auth = GuardianLinkAuth()
        let session = SessionStore(auth: auth)
        await session.restore()
        let source = EnrollmentRetrySource()
        let first = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        first.codeText = code
        auth.accountId = nil
        XCTAssertNil(session.accountId)
        XCTAssertNil(AccountView(session: session, enrollment: source).linkStudentModel)
        XCTAssertNil(FamilyActionsView(source: source, session: session).linkStudentModel)
        auth.accountId = "fictional-account-A"
        let next = try XCTUnwrap(AccountView(session: session, enrollment: source).linkStudentModel)
        XCTAssertFalse(next === first)
        XCTAssertTrue(next.codeText.isEmpty)
    }
}
