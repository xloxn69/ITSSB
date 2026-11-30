import XCTest
@testable import ITSSB

/// Fictional commands with manually completed replies, including lost replies
/// before and after acceptance. No network, clock sleeps, or persistent drafts.
final class EnrollmentRetrySource: EnrollmentSource, @unchecked Sendable {
    enum Submission: Equatable {
        case join(EnrollmentRequestInput)
        case link(requestId: String, token: String, guardianName: String)

        var requestId: String {
            switch self {
            case .join(let input): input.requestId
            case .link(let requestId, _, _): requestId
            }
        }
    }

    private let lock = NSLock()
    private var submissions: [Submission] = []
    private var replies: [CheckedContinuation<CommandOutcome, Error>] = []
    private var accepted: [String: Submission] = [:]
    var calls: [Submission] { lock.withLock { submissions } }
    var acceptedCount: Int { lock.withLock { accepted.count } }

    private func commit(_ index: Int) {
        lock.withLock {
            let command = submissions[index]
            if let original = accepted[command.requestId] { XCTAssertEqual(original, command) }
            accepted[command.requestId] = command
        }
    }

    func lose(_ index: Int, afterCommit: Bool) {
        if afterCommit { commit(index) }
        reply(index, .failure(URLError(.networkConnectionLost)))
    }

    func accept(_ index: Int) { commit(index); reply(index, .success(.sent)) }

    func reply(_ index: Int, _ result: Result<CommandOutcome, Error>) {
        lock.withLock { replies[index] }.resume(with: result)
    }

    private func submit(_ command: Submission) async throws -> CommandOutcome {
        try await withCheckedThrowingContinuation { reply in
            lock.withLock {
                submissions.append(command)
                replies.append(reply)
            }
        }
    }

    func preview(token: String) async throws -> PreviewResult {
        .ready(InvitationPreview(routeLabel: "Fictional morning route", towardSchool: true, expiresAt: .distantFuture,
                                 stops: [EligibleStop(id: "stopA", label: "Fictional Oak stop",
                                                      sequence: 0, instructions: nil)]))
    }
    func requestEnrollment(_ input: EnrollmentRequestInput) async throws -> CommandOutcome {
        try await submit(.join(input))
    }
    func requestLink(requestId: String, token: String, guardianName: String) async throws -> CommandOutcome {
        try await submit(.link(requestId: requestId, token: token, guardianName: guardianName))
    }
    func requests() -> AsyncThrowingStream<RequestsSnapshot, Error> { AsyncThrowingStream { $0.finish() } }
    func ownAssignments() -> AsyncThrowingStream<[OwnAssignment], Error> { AsyncThrowingStream { $0.finish() } }
    func tripCheckIn(assignmentId: String) -> AsyncThrowingStream<TripCheckIn, Error> {
        AsyncThrowingStream { $0.finish() }
    }
    func recordCheckIn(requestId: String, token: String, runId: String) async throws -> CommandOutcome { .unconfirmed }
}

@MainActor
final class EnrollmentRetryTests: XCTestCase {
    private let code = "AAAA-BBBB-CCCC-DDDD-EEEE"
    private let otherCode = "FFFF-GGGG-HHHH-JJJJ-KKKK"

    private func waitUntil(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<10_000 {
            if condition() { return }
            await Task.yield()
        }
        XCTFail("Driven enrollment event was not consumed", file: file, line: line)
    }

    private func join(_ source: EnrollmentRetrySource) async -> JoinRouteViewModel {
        let model = JoinRouteViewModel(source: source, initialCode: code, requestId: "requestA")
        await model.checkCode()
        model.relationship = .student
        model.studentName = "Alex Fictional"
        model.address = "12 Fictional Lane"
        model.stop = .stop("stopA")
        model.note = "Fictional note"
        return model
    }

    func testJoinReplaysTheExactCommandEvenIfAllDraftFieldsAreChanged() async {
        for committed in [false, true] {
            let source = EnrollmentRetrySource()
            let model = await join(source)
            let first = Task { await model.send() }
            await waitUntil { source.calls.count == 1 }
            source.lose(0, afterCommit: committed)
            await first.value
            XCTAssertEqual(model.outcome, .unconfirmed)
            XCTAssertTrue(model.fieldsLocked)
            XCTAssertFalse(model.canSend)
            // Defend against stale bindings as well as disabling the controls.
            model.studentName = "Sam Example"
            model.address = "99 Fictional Avenue"
            model.stop = .schoolChooses
            model.note = "Edited fictional note"
            model.codeText = otherCode
            model.edited()
            await model.checkCode()
            let retry = Task { await model.send() }
            await waitUntil { source.calls.count == 2 }
            XCTAssertEqual(source.calls[1], source.calls[0])
            source.accept(1)
            await retry.value
            XCTAssertEqual(model.outcome, .sent)
            XCTAssertEqual(source.acceptedCount, 1)
            await model.send()
            await model.retryPendingSubmission()
            XCTAssertEqual(source.calls.count, 2, "A receipt must end this command")
        }
    }

    func testLinkReplaysTheExactCommandEvenIfItsCodeAndNameAreChanged() async {
        for committed in [false, true] {
            let source = EnrollmentRetrySource()
            let model = LinkStudentViewModel(source: source, initialCode: code, requestId: "linkA")
            model.guardianName = "Jordan Guardian"
            let first = Task { await model.send() }
            await waitUntil { source.calls.count == 1 }
            source.lose(0, afterCommit: committed)
            await first.value
            XCTAssertEqual(model.outcome, .unconfirmed)
            XCTAssertTrue(model.fieldsLocked)
            XCTAssertFalse(model.canSend)
            model.codeText = otherCode
            model.guardianName = "Taylor Example"
            model.edited()
            let retry = Task { await model.send() }
            await waitUntil { source.calls.count == 2 }
            XCTAssertEqual(source.calls[1], source.calls[0])
            source.accept(1)
            await retry.value
            XCTAssertEqual(model.outcome, .sent)
            XCTAssertEqual(source.acceptedCount, 1)
            await model.send()
            await model.retryPendingSubmission()
            XCTAssertEqual(source.calls.count, 2)
        }
    }

    func testJoinDoubleTapsAndRetryUseOnePendingCommand() async {
        let source = EnrollmentRetrySource()
        let model = await join(source)
        let first = Task { await model.send() }
        await waitUntil { source.calls.count == 1 }
        XCTAssertTrue(model.fieldsLocked)
        await model.send()
        await model.retryPendingSubmission()
        XCTAssertEqual(source.calls.count, 1)
        source.reply(0, .success(.unconfirmed))
        await first.value
        let retry = Task { await model.retryPendingSubmission() }
        await waitUntil { source.calls.count == 2 }
        await model.retryPendingSubmission()
        XCTAssertEqual(source.calls.count, 2)
        XCTAssertEqual(source.calls[1], source.calls[0])
        source.accept(1)
        await retry.value
    }

    func testLinkDoubleTapsAndRetryUseOnePendingCommand() async {
        let source = EnrollmentRetrySource()
        let model = LinkStudentViewModel(source: source, initialCode: code)
        model.guardianName = "Jordan Guardian"
        let first = Task { await model.send() }
        await waitUntil { source.calls.count == 1 }
        XCTAssertTrue(model.fieldsLocked)
        await model.send()
        await model.retryPendingSubmission()
        XCTAssertEqual(source.calls.count, 1)
        source.reply(0, .success(.unconfirmed))
        await first.value
        let retry = Task { await model.retryPendingSubmission() }
        await waitUntil { source.calls.count == 2 }
        await model.retryPendingSubmission()
        XCTAssertEqual(source.calls.count, 2)
        XCTAssertEqual(source.calls[1], source.calls[0])
        source.accept(1)
        await retry.value
    }

    func testJoinDefinitiveRefusalAllowsAnIntentionalEditWithANewIdentity() async {
        let source = EnrollmentRetrySource()
        let model = await join(source)
        let first = Task { await model.send() }
        await waitUntil { source.calls.count == 1 }
        source.reply(0, .success(.refused(code: "stop_not_eligible", message: "Choose another stop.")))
        await first.value
        XCTAssertFalse(model.fieldsLocked)
        model.stop = .schoolChooses
        model.note = "Please choose a stop."
        model.codeText = otherCode
        model.edited()
        await model.checkCode()
        XCTAssertNil(model.outcome)
        let next = Task { await model.send() }
        await waitUntil { source.calls.count == 2 }
        guard case .join(let sent) = source.calls[1] else { return XCTFail("Expected enrollment") }
        XCTAssertNotEqual(sent.requestId, source.calls[0].requestId)
        XCTAssertEqual(sent.token, "FFFFGGGGHHHHJJJJKKKK")
        XCTAssertNil(sent.stopId)
        XCTAssertEqual(sent.note, "Please choose a stop.")
        source.accept(1)
        await next.value
    }

    func testLinkDefinitiveRefusalAllowsAnIntentionalEditWithANewIdentity() async {
        let source = EnrollmentRetrySource()
        let model = LinkStudentViewModel(source: source, initialCode: code, requestId: "linkA")
        model.guardianName = "Jordan Guardian"
        let first = Task { await model.send() }
        await waitUntil { source.calls.count == 1 }
        source.reply(0, .success(.problem(.expired)))
        await first.value
        XCTAssertFalse(model.fieldsLocked)
        model.codeText = otherCode
        model.guardianName = "Taylor Example"
        model.edited()
        XCTAssertNil(model.outcome)
        let next = Task { await model.send() }
        await waitUntil { source.calls.count == 2 }
        guard case let .link(requestId, token, guardianName) = source.calls[1] else { return XCTFail("Expected link") }
        XCTAssertNotEqual(requestId, source.calls[0].requestId)
        XCTAssertEqual(token, "FFFFGGGGHHHHJJJJKKKK")
        XCTAssertEqual(guardianName, "Taylor Example")
        source.accept(1)
        await next.value
    }

    func testJoinCanStartAnotherRequestOnlyAfterAnAcceptedReceipt() async {
        let source = EnrollmentRetrySource()
        let model = await join(source)
        XCTAssertFalse(model.startAnotherRequest())
        let first = Task { await model.send() }
        await waitUntil { source.calls.count == 1 }
        XCTAssertFalse(model.startAnotherRequest(), "An in-flight command must not be cleared")
        source.accept(0)
        await first.value
        XCTAssertTrue(model.startAnotherRequest())
        XCTAssertNil(model.outcome)
        XCTAssertEqual(model.phase, .enterCode)
        XCTAssertTrue(model.codeText.isEmpty)
        XCTAssertTrue(model.studentName.isEmpty)
        XCTAssertTrue(model.address.isEmpty)
        XCTAssertTrue(model.note.isEmpty)
        XCTAssertNil(model.stop)
        XCTAssertFalse(model.fieldsLocked)
        XCTAssertNotEqual(model.requestId, source.calls[0].requestId)

        model.codeText = otherCode
        await model.checkCode()
        model.relationship = .student
        model.studentName = "Sam Example"
        model.address = "99 Fictional Avenue"
        model.stop = .schoolChooses
        let second = Task { await model.send() }
        await waitUntil { source.calls.count == 2 }
        source.lose(1, afterCommit: true)
        await second.value
        let secondId = model.requestId
        XCTAssertFalse(model.startAnotherRequest(), "An uncertain command must not be cleared")
        XCTAssertEqual(model.requestId, secondId)
        XCTAssertEqual(model.codeText, otherCode)
        XCTAssertEqual(model.outcome, .unconfirmed)
        XCTAssertTrue(model.fieldsLocked)
        let retry = Task { await model.retryPendingSubmission() }
        await waitUntil { source.calls.count == 3 }
        XCTAssertEqual(source.calls[2], source.calls[1])
        XCTAssertNotEqual(source.calls[1].requestId, source.calls[0].requestId)
        source.accept(2)
        await retry.value
        XCTAssertEqual(model.outcome, .sent)
        XCTAssertEqual(source.acceptedCount, 2)
    }

    func testLinkCanStartAnotherRequestOnlyAfterAnAcceptedReceipt() async {
        let source = EnrollmentRetrySource()
        let model = LinkStudentViewModel(source: source, initialCode: code, requestId: "linkA")
        model.guardianName = "Jordan Guardian"
        XCTAssertFalse(model.startAnotherRequest())
        let first = Task { await model.send() }
        await waitUntil { source.calls.count == 1 }
        XCTAssertFalse(model.startAnotherRequest(), "An in-flight command must not be cleared")
        source.accept(0)
        await first.value
        XCTAssertTrue(model.startAnotherRequest())
        XCTAssertNil(model.outcome)
        XCTAssertTrue(model.codeText.isEmpty)
        XCTAssertTrue(model.guardianName.isEmpty)
        XCTAssertFalse(model.fieldsLocked)
        XCTAssertNotEqual(model.requestId, source.calls[0].requestId)

        model.codeText = otherCode
        model.guardianName = "Taylor Example"
        let second = Task { await model.send() }
        await waitUntil { source.calls.count == 2 }
        source.lose(1, afterCommit: true)
        await second.value
        let secondId = model.requestId
        XCTAssertFalse(model.startAnotherRequest(), "An uncertain command must not be cleared")
        XCTAssertEqual(model.requestId, secondId)
        XCTAssertEqual(model.codeText, otherCode)
        XCTAssertEqual(model.guardianName, "Taylor Example")
        XCTAssertEqual(model.outcome, .unconfirmed)
        XCTAssertTrue(model.fieldsLocked)
        let retry = Task { await model.retryPendingSubmission() }
        await waitUntil { source.calls.count == 3 }
        XCTAssertEqual(source.calls[2], source.calls[1])
        XCTAssertNotEqual(source.calls[1].requestId, source.calls[0].requestId)
        source.accept(2)
        await retry.value
        XCTAssertEqual(model.outcome, .sent)
        XCTAssertEqual(source.acceptedCount, 2)
    }
}
