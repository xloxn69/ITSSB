import XCTest
@testable import ITSSB

/// A driven subscription and individually completed requests, without network or camera access.
private final class CheckInRetrySource: EnrollmentSource, @unchecked Sendable {
    struct Submission: Equatable {
        let requestId: String
        let token: String
        let runId: String
    }

    private let lock = NSLock()
    private var continuation: AsyncThrowingStream<TripCheckIn, Error>.Continuation?
    private var assignmentContinuation: AsyncThrowingStream<[OwnAssignment], Error>.Continuation?
    private var submissions: [Submission] = []
    private var replies: [CheckedContinuation<CommandOutcome, Error>] = []
    var calls: [Submission] { lock.withLock { submissions } }
    var subscribed: Bool { lock.withLock { continuation != nil } }
    var assignmentsSubscribed: Bool { lock.withLock { assignmentContinuation != nil } }

    func emit(_ runId: String?, record: CheckInRecord? = nil) {
        lock.withLock { continuation }?.yield(TripCheckIn(runId: runId, record: record))
    }

    func finish() { lock.withLock { continuation }?.finish() }
    func fail() { lock.withLock { continuation }?.finish(throwing: URLError(.networkConnectionLost)) }

    func emitAssignments(_ assignments: [OwnAssignment]) {
        lock.withLock { assignmentContinuation }?.yield(assignments)
    }

    func reply(_ index: Int, _ result: Result<CommandOutcome, Error>) {
        lock.withLock { replies[index] }.resume(with: result)
    }

    func tripCheckIn(assignmentId: String) -> AsyncThrowingStream<TripCheckIn, Error> {
        AsyncThrowingStream { stream in lock.withLock { continuation = stream } }
    }

    func recordCheckIn(requestId: String, token: String, runId: String) async throws -> CommandOutcome {
        try await withCheckedThrowingContinuation { reply in
            lock.withLock {
                submissions.append(Submission(requestId: requestId, token: token, runId: runId))
                replies.append(reply)
            }
        }
    }

    func preview(token: String) async throws -> PreviewResult { .problem(.invalid) }
    func requestEnrollment(_ input: EnrollmentRequestInput) async throws -> CommandOutcome { .unconfirmed }
    func requestLink(requestId: String, token: String, guardianName: String) async throws -> CommandOutcome {
        .unconfirmed
    }
    func requests() -> AsyncThrowingStream<RequestsSnapshot, Error> { AsyncThrowingStream { $0.finish() } }
    func ownAssignments() -> AsyncThrowingStream<[OwnAssignment], Error> {
        AsyncThrowingStream { stream in lock.withLock { assignmentContinuation = stream } }
    }
}

@MainActor
final class CheckInRetryTests: XCTestCase {
    private let code = "AAAA-BBBB-CCCC-DDDD-EEEE"
    private let receipt = CheckInRecord(id: "scanA", boarded: true, source: .studentQrClaim,
                                       recordedAt: Date(timeIntervalSince1970: 2),
                                       receivedAt: Date(timeIntervalSince1970: 2))
    private let correction = CheckInRecord(id: "correctionA", boarded: false, source: .staffCorrection,
                                          recordedAt: Date(timeIntervalSince1970: 1),
                                          receivedAt: Date(timeIntervalSince1970: 3))

    private func loaded(_ source: CheckInRetrySource) async -> (CheckInViewModel, Task<Void, Never>) {
        let model = CheckInViewModel(source: source, assignment: OwnAssignment(id: "a1", routeLabel: "Fictional route"),
                                     requestId: "scan-request-A")
        let watch = Task { await model.watch() }
        await waitUntil { source.subscribed }
        source.emit("runA")
        await waitUntil { model.trip == .ready(TripCheckIn(runId: "runA", record: nil)) }
        return (model, watch)
    }

    /// Yield to driven tasks; no sleeps, network, or clock-dependent fixtures.
    private func waitUntil(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<10_000 {
            if condition() { return }
            await Task.yield()
        }
        XCTFail("Driven check-in event was not consumed", file: file, line: line)
    }

    func testOpenCheckInUsesChangedStopForSameAssignmentAndNoContextAfterRemoval() async {
        let source = CheckInRetrySource()
        let (model, tripWatch) = await loaded(source)
        let assignmentWatch = Task { await model.watchAssignment() }
        defer { tripWatch.cancel(); assignmentWatch.cancel() }
        let oak = OwnAssignment(id: "a1", routeLabel: "Route 17", direction: .fromSchool, stopLabel: "Oak")
        var maple = oak
        maple.stopLabel = "Maple"
        let other = OwnAssignment(id: "a2", routeLabel: "Route 17", direction: .fromSchool, stopLabel: "Birch")

        await waitUntil { source.assignmentsSubscribed }
        XCTAssertNil(model.currentAssignment)
        source.emitAssignments([oak, other])
        await waitUntil { model.currentAssignment == oak }

        let scan = Task { await model.submit(scanned: code) }
        await waitUntil { source.calls.count == 1 }
        source.emitAssignments([other, maple])
        await waitUntil { model.currentAssignment == maple }
        XCTAssertEqual(model.requestId, "scan-request-A")
        XCTAssertEqual(source.calls.map(\.runId), ["runA"])
        source.reply(0, .success(.recorded(receipt, alreadyRecorded: false)))
        await scan.value
        XCTAssertEqual(model.record, receipt)

        source.emit("runB", record: correction)
        await waitUntil { model.record == correction }
        XCTAssertEqual(model.currentAssignment, maple)
        source.emitAssignments([other])
        await waitUntil { model.currentAssignment == nil }
    }

    func testCameraRetryUsesTheCapturedCommandDespiteAnEmptyOrEditedManualField() async {
        let source = CheckInRetrySource()
        let (model, watch) = await loaded(source)
        defer { source.finish(); watch.cancel() }
        let scan = Task { await model.submit(scanned: code) }
        await waitUntil { source.calls.count == 1 }
        XCTAssertTrue(model.codeText.isEmpty)
        source.reply(0, .failure(URLError(.networkConnectionLost)))
        await scan.value
        XCTAssertEqual(model.outcome, .unconfirmed)
        model.codeText = "FFFF-GGGG-HHHH-JJJJ-KKKK"
        await model.submit(scanned: model.codeText)
        XCTAssertEqual(source.calls.count, 1, "An unresolved command must not be replaced by edited input")
        let retry = Task { await model.retryPendingSubmission() }
        await waitUntil { source.calls.count == 2 }
        XCTAssertEqual(source.calls[0], source.calls[1])
        source.reply(1, .success(.recorded(receipt, alreadyRecorded: true)))
        await retry.value
        XCTAssertEqual(model.record, receipt)
    }

    func testCorrectionSupersedesReceiptAndNewRunClearsIt() async {
        let source = CheckInRetrySource()
        let (model, watch) = await loaded(source)
        defer { source.finish(); watch.cancel() }
        model.codeText = code
        let scan = Task { await model.submit(scanned: code) }
        await waitUntil { source.calls.count == 1 }
        source.reply(0, .success(.recorded(receipt, alreadyRecorded: true)))
        await scan.value
        XCTAssertEqual(model.record, receipt)
        source.emit("runA", record: correction)
        await waitUntil { model.record == correction }
        XCTAssertFalse(model.alreadyRecorded)
        source.emit(nil)
        await waitUntil { model.trip == .ready(TripCheckIn(runId: nil, record: nil)) }
        XCTAssertNil(model.record)
        source.emit("runB")
        await waitUntil { model.trip == .ready(TripCheckIn(runId: "runB", record: nil)) }
        XCTAssertNil(model.outcome)
        XCTAssertTrue(model.codeText.isEmpty)
        XCTAssertNotEqual(model.requestId, source.calls[0].requestId)
    }

    func testAcceptedReceiptAndTypedTokenDisappearOnDirectRunChange() async {
        let source = CheckInRetrySource()
        let (model, watch) = await loaded(source)
        defer { source.finish(); watch.cancel() }
        model.codeText = code
        let scan = Task { await model.submit(scanned: model.codeText) }
        await waitUntil { source.calls.count == 1 }
        source.reply(0, .success(.recorded(receipt, alreadyRecorded: false)))
        await scan.value
        source.emit("runB")
        await waitUntil { model.trip == .ready(TripCheckIn(runId: "runB", record: nil)) }
        XCTAssertNil(model.record)
        XCTAssertNil(model.outcome)
        XCTAssertTrue(model.codeText.isEmpty)
        XCTAssertTrue(model.canStartSubmission)
        XCTAssertNotEqual(model.requestId, source.calls[0].requestId)
    }

    func testLateResponseFromPreviousRunCannotSettleNewSubmission() async {
        let source = CheckInRetrySource()
        let (model, watch) = await loaded(source)
        defer { source.finish(); watch.cancel() }
        let old = Task { await model.submit(scanned: code) }
        await waitUntil { source.calls.count == 1 }
        source.emit("runB")
        await waitUntil { model.trip == .ready(TripCheckIn(runId: "runB", record: nil)) }
        let next = Task { await model.submit(scanned: code) }
        await waitUntil { source.calls.count == 2 }
        source.reply(0, .success(.recorded(receipt, alreadyRecorded: false)))
        await old.value
        XCTAssertNil(model.record)
        XCTAssertNil(model.outcome)
        XCTAssertTrue(model.sending)
        XCTAssertEqual(source.calls[1].runId, "runB")
        XCTAssertNotEqual(source.calls[0].requestId, source.calls[1].requestId)
        source.reply(1, .failure(URLError(.timedOut)))
        await next.value
        XCTAssertEqual(model.outcome, .unconfirmed)
    }

    func testSubscriptionWinsEqualReceiptTimesEvenWhenCommandArrivesLast() async {
        let source = CheckInRetrySource()
        let (model, watch) = await loaded(source)
        defer { source.finish(); watch.cancel() }
        let scan = Task { await model.submit(scanned: code) }
        await waitUntil { source.calls.count == 1 }
        source.emit("runA", record: correction)
        await waitUntil { model.record == correction }
        let tied = CheckInRecord(id: "scanA", boarded: true, source: .studentQrClaim,
                                 recordedAt: Date(timeIntervalSince1970: 4), receivedAt: correction.receivedAt)
        source.reply(0, .success(.recorded(tied, alreadyRecorded: true)))
        await scan.value
        XCTAssertEqual(model.record, correction)
        XCTAssertFalse(model.alreadyRecorded)
    }

    func testFailedReadRetriesInPlaceAndKeepsTheSameRunCommand() async {
        let source = CheckInRetrySource()
        let (model, watch) = await loaded(source)
        let scan = Task { await model.submit(scanned: code) }
        await waitUntil { source.calls.count == 1 }
        source.reply(0, .failure(URLError(.networkConnectionLost)))
        await scan.value
        XCTAssertEqual(model.outcome, .unconfirmed)
        source.fail()
        await watch.value
        XCTAssertEqual(model.trip, .failed)
        let reread = Task { await model.watch() }
        await waitUntil { model.rereading && source.subscribed }
        source.emit("runA")
        await waitUntil { model.trip == .ready(TripCheckIn(runId: "runA", record: nil)) }
        XCTAssertFalse(model.rereading)
        let retry = Task { await model.retryPendingSubmission() }
        await waitUntil { source.calls.count == 2 }
        XCTAssertEqual(source.calls[0], source.calls[1], "Rereading the trip must not change the unanswered command")
        source.reply(1, .success(.recorded(receipt, alreadyRecorded: true)))
        await retry.value
        XCTAssertEqual(model.record, receipt)
        source.finish()
        reread.cancel()
    }

    func testRereadOnANewRunClearsTheOldCommand() async {
        let source = CheckInRetrySource()
        let (model, watch) = await loaded(source)
        let scan = Task { await model.submit(scanned: code) }
        await waitUntil { source.calls.count == 1 }
        source.reply(0, .failure(URLError(.timedOut)))
        await scan.value
        source.fail()
        await watch.value
        let reread = Task { await model.watch() }
        await waitUntil { source.subscribed && model.rereading }
        source.emit("runB")
        await waitUntil { model.trip == .ready(TripCheckIn(runId: "runB", record: nil)) }
        XCTAssertNil(model.outcome)
        XCTAssertNotEqual(model.requestId, "scan-request-A")
        await model.retryPendingSubmission()
        XCTAssertEqual(source.calls.count, 1, "A command for the old run must never be resent on the new one")
        source.finish()
        reread.cancel()
    }

    func testASubscriptionThatEndsBeforeAnyValueIsARetryableFailure() async {
        let source = CheckInRetrySource()
        let model = CheckInViewModel(source: source, assignment: OwnAssignment(id: "a1", routeLabel: "Fictional route"))
        let watch = Task { await model.watch() }
        await waitUntil { source.subscribed }
        source.finish()
        await watch.value
        XCTAssertEqual(model.trip, .failed)
    }
}
