import XCTest
@testable import ITSSB

private final class RequestsRecoverySource: EnrollmentSource, @unchecked Sendable {
    private let lock = NSLock()
    private var streams: [AsyncThrowingStream<RequestsSnapshot, Error>.Continuation] = []
    var count: Int { lock.withLock { streams.count } }

    func requests() -> AsyncThrowingStream<RequestsSnapshot, Error> {
        AsyncThrowingStream { continuation in lock.withLock { streams.append(continuation) } }
    }

    func emit(_ index: Int, _ value: RequestsSnapshot) { lock.withLock { streams[index] }.yield(value) }
    func finish(_ index: Int, error: Error? = nil) { lock.withLock { streams[index] }.finish(throwing: error) }

    func preview(token: String) async throws -> PreviewResult { .signedOut }
    func requestEnrollment(_ input: EnrollmentRequestInput) async throws -> CommandOutcome { .unconfirmed }
    func requestLink(requestId: String, token: String, guardianName: String) async throws -> CommandOutcome {
        .unconfirmed
    }
    func ownAssignments() -> AsyncThrowingStream<[OwnAssignment], Error> { AsyncThrowingStream { $0.finish() } }
    func tripCheckIn(assignmentId: String) -> AsyncThrowingStream<TripCheckIn, Error> {
        AsyncThrowingStream { $0.finish() }
    }
    func recordCheckIn(requestId: String, token: String, runId: String) async throws -> CommandOutcome { .unconfirmed }
}

@MainActor
final class RequestsRecoveryTests: XCTestCase {
    private func waitUntil(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        let deadline = ContinuousClock.now.advanced(by: .seconds(5))
        while !condition(), ContinuousClock.now < deadline { await Task.yield() }
        XCTAssertTrue(condition(), "Expected request history transition", file: file, line: line)
    }

    private let empty = RequestsSnapshot(enrollment: [], links: [])
    private let pending = RequestsSnapshot(enrollment: [
        EnrollmentRequestItem(id: "fictional-request", studentName: "Alex Fictional", routeLabel: "Route 17",
                              requestedStopLabel: nil, status: .pending,
                              submittedAt: Date(timeIntervalSince1970: 1_000), decisionReason: nil)
    ], links: [])

    func testFailedHistoryCanRestartAndReceiveTheServersNewStatus() async {
        let source = RequestsRecoverySource()
        let model = RequestsViewModel(source: source)
        let first = Task { await model.watch() }
        await waitUntil { source.count == 1 }
        source.finish(0, error: URLError(.notConnectedToInternet))
        await first.value
        XCTAssertEqual(model.state, .failed)
        let retry = Task { await model.watch() }
        await waitUntil { source.count == 2 }
        XCTAssertEqual(model.state, .loading, "A list retry must visibly leave the failure state")
        source.emit(1, pending)
        await waitUntil { model.state == .ready(self.pending) }
        retry.cancel()
        await retry.value
        XCTAssertEqual(model.state, .ready(pending))
    }

    func testAnOldSubscriptionCannotReplaceTheRetrySnapshotOrItsFailure() async {
        let source = RequestsRecoverySource()
        let model = RequestsViewModel(source: source)
        let old = Task { await model.watch() }
        await waitUntil { source.count == 1 }
        let retry = Task { await model.watch() }
        await waitUntil { source.count == 2 }
        source.emit(1, pending)
        await waitUntil { model.state == .ready(self.pending) }
        source.emit(0, empty)
        source.finish(0, error: EnrollmentAccessError.signedOut)
        await old.value
        XCTAssertEqual(model.state, .ready(pending), "A finished older watch must not change current history")
        source.finish(1, error: URLError(.networkConnectionLost))
        await retry.value
        XCTAssertEqual(model.state, .failed)
    }

    func testAStreamEndingWithoutAValueOffersRecoveryInsteadOfLoadingForever() async {
        let source = RequestsRecoverySource()
        let model = RequestsViewModel(source: source)
        let watch = Task { await model.watch() }
        await waitUntil { source.count == 1 }
        source.finish(0)
        await watch.value
        XCTAssertEqual(model.state, .failed)
    }

    func testSignedOutAnswersClearPriorRequestDetailsAndCanRecover() async {
        let source = RequestsRecoverySource()
        let model = RequestsViewModel(source: source)
        let watch = Task { await model.watch() }
        await waitUntil { source.count == 1 }
        source.emit(0, pending)
        await waitUntil { model.state == .ready(self.pending) }
        source.finish(0, error: EnrollmentAccessError.signedOut)
        await watch.value
        XCTAssertEqual(model.state, .signedOut)
        let retry = Task { await model.watch() }
        await waitUntil { source.count == 2 }
        source.emit(1, empty)
        await waitUntil { model.state == .ready(self.empty) }
        retry.cancel()
        await retry.value
        XCTAssertEqual(model.state, .ready(empty))
    }
}
