import Observation
import XCTest
@testable import ITSSB

private final class ControlledReceiptSource: FamilyReceiptSource, Sendable {
    struct CurrentRequest: Sendable {
        let assignmentId: String
        let continuation: AsyncThrowingStream<TripCheckIn, Error>.Continuation
    }
    struct HistoryRequest: Sendable {
        let assignmentId: String
        let cursor: String?
        let continuation: AsyncThrowingStream<FamilyReceiptPage, Error>.Continuation
    }
    let current = AsyncStream<CurrentRequest>.makeStream()
    let history = AsyncStream<HistoryRequest>.makeStream()

    func tripCheckIn(assignmentId: String) -> AsyncThrowingStream<TripCheckIn, Error> {
        let pair = AsyncThrowingStream<TripCheckIn, Error>.makeStream()
        current.continuation.yield(CurrentRequest(assignmentId: assignmentId, continuation: pair.continuation))
        return pair.stream
    }

    func receipts(assignmentId: String, cursor: String?) -> AsyncThrowingStream<FamilyReceiptPage, Error> {
        let pair = AsyncThrowingStream<FamilyReceiptPage, Error>.makeStream()
        history.continuation.yield(HistoryRequest(assignmentId: assignmentId, cursor: cursor,
                                                continuation: pair.continuation))
        return pair.stream
    }
}

@MainActor
final class FamilyReceiptTests: XCTestCase {
    private let scan = CheckInRecord(id: "scan", boarded: true, source: .studentQrClaim,
                                    recordedAt: Date(timeIntervalSince1970: 100),
                                    receivedAt: Date(timeIntervalSince1970: 200))
    private let correction = CheckInRecord(id: "fix", boarded: false, source: .staffCorrection,
                                          recordedAt: Date(timeIntervalSince1970: 300),
                                          receivedAt: Date(timeIntervalSince1970: 400))

    private func page(_ assignmentId: String = "a", run: String = "run", next: String? = nil) -> FamilyReceiptPage {
        FamilyReceiptPage(assignmentId: assignmentId, receipts: [FamilyTripReceipt(
            id: run, routeLabel: "Fictional morning route", studentDisplayName: "Sam Example",
            stopLabel: "Oak & Pine", state: .completed, rosterReceivedAt: Date(timeIntervalSince1970: 90),
            startedAt: Date(timeIntervalSince1970: 95), endedAt: Date(timeIntervalSince1970: 500),
            record: correction)], nextCursor: next)
    }

    /// Observe real model delivery without a wall-clock sleep or a repeated request.
    private func deliver<Value>(_ state: () -> Value, _ send: () -> Void) async {
        let changed = expectation(description: "subscription changes protected receipt state")
        withObservationTracking { _ = state() } onChange: { changed.fulfill() }
        send()
        await fulfillment(of: [changed], timeout: 2)
    }

    func testCurrentRecordReplacesScanWithCorrectionAndClearsForANewRun() async throws {
        let source = ControlledReceiptSource()
        let model = CurrentFamilyRecordModel()
        var requests = source.current.stream.makeAsyncIterator()
        let task = Task { await model.watch(source: source, assignmentId: "a") }
        defer { task.cancel() }
        let requestValue = await requests.next()
        let request = try XCTUnwrap(requestValue)
        let original = TripCheckIn(runId: "r1", record: scan)
        await deliver({ model.state }) { request.continuation.yield(original) }
        XCTAssertEqual(model.state, .ready(original))
        let corrected = TripCheckIn(runId: "r1", record: correction)
        await deliver({ model.state }) { request.continuation.yield(corrected) }
        XCTAssertEqual(model.state, .ready(corrected), "source and capture/receipt times survive a correction")
        let nextRun = TripCheckIn(runId: "r2", record: nil)
        await deliver({ model.state }) { request.continuation.yield(nextRun) }
        XCTAssertEqual(model.state, .ready(nextRun), "a previous run's outcome cannot carry into the next run")
    }

    func testTrackingRunChangeHidesEarlierRecordBeforeReceiptDelivery() async throws {
        let source = ControlledReceiptSource()
        let model = CurrentFamilyRecordModel()
        var requests = source.current.stream.makeAsyncIterator()
        let task = Task { await model.watch(source: source, assignmentId: "a") }
        defer { task.cancel() }
        let requestValue = await requests.next()
        let request = try XCTUnwrap(requestValue)
        let first = TripCheckIn(runId: "r1", record: scan)
        await deliver({ model.state }) { request.continuation.yield(first) }
        XCTAssertEqual(model.displayedState(for: "r1"), .ready(first))
        XCTAssertEqual(model.displayedState(for: "r2"), .loading,
                       "tracking advances before the receipt stream; the old scan must disappear immediately")
        await deliver({ model.state }) { request.continuation.yield(TripCheckIn(runId: "r1", record: correction)) }
        XCTAssertEqual(model.displayedState(for: "r2"), .loading, "a late old-run correction stays hidden")
        let next = TripCheckIn(runId: "r2", record: nil)
        await deliver({ model.state }) { request.continuation.yield(next) }
        XCTAssertEqual(model.displayedState(for: "r2"), .ready(next))
        XCTAssertEqual(model.displayedState(for: nil), .loading,
                       "ending the displayed trip hides its record before the receipt stream catches up")
        let ended = TripCheckIn(runId: nil, record: nil)
        await deliver({ model.state }) { request.continuation.yield(ended) }
        XCTAssertEqual(model.displayedState(for: nil), .ready(ended))
    }

    func testReceiptDeliveryWaitsForTheDisplayedTrackingRun() async throws {
        let source = ControlledReceiptSource()
        let model = CurrentFamilyRecordModel()
        var requests = source.current.stream.makeAsyncIterator()
        let task = Task { await model.watch(source: source, assignmentId: "a") }
        defer { task.cancel() }
        let requestValue = await requests.next()
        let request = try XCTUnwrap(requestValue)
        let newer = TripCheckIn(runId: "r2", record: correction)
        await deliver({ model.state }) { request.continuation.yield(newer) }
        XCTAssertEqual(model.displayedState(for: "r1"), .loading,
                       "a new-run correction cannot appear under the previous tracking run")
        XCTAssertEqual(model.displayedState(for: "r2"), .ready(newer))
        request.continuation.finish(throwing: EnrollmentAccessError.notPermitted)
        await task.value
        XCTAssertEqual(model.displayedState(for: "r2"), .notPermitted,
                       "the run gate cannot replace an access denial with loading")
    }

    func testSupersededAssignmentCannotRepopulateCurrentRecord() async throws {
        let source = ControlledReceiptSource()
        let model = CurrentFamilyRecordModel()
        var requests = source.current.stream.makeAsyncIterator()
        let old = Task { await model.watch(source: source, assignmentId: "a") }
        defer { old.cancel() }
        let firstValue = await requests.next()
        let first = try XCTUnwrap(firstValue)
        let current = Task { await model.watch(source: source, assignmentId: "b") }
        defer { current.cancel() }
        let secondValue = await requests.next()
        let second = try XCTUnwrap(secondValue)
        XCTAssertEqual(second.assignmentId, "b")
        first.continuation.yield(TripCheckIn(runId: "private-old-run", record: scan))
        first.continuation.finish()
        await old.value
        XCTAssertEqual(model.state, .loading)
        let result = TripCheckIn(runId: "new-run", record: nil)
        await deliver({ model.state }) { second.continuation.yield(result) }
        XCTAssertEqual(model.state, .ready(result))
    }

    func testCurrentAccessLossClearsReceivedRecord() async throws {
        for access in [EnrollmentAccessError.signedOut, .notPermitted] {
            let source = ControlledReceiptSource()
            let model = CurrentFamilyRecordModel()
            var requests = source.current.stream.makeAsyncIterator()
            let task = Task { await model.watch(source: source, assignmentId: "a") }
            let requestValue = await requests.next()
            let request = try XCTUnwrap(requestValue)
            await deliver({ model.state }) { request.continuation.yield(TripCheckIn(runId: "r", record: scan)) }
            request.continuation.finish(throwing: access)
            await task.value
            XCTAssertEqual(model.state, access == .signedOut ? .signedOut : .notPermitted)
        }
    }
}

extension FamilyReceiptTests {
    func testPagingReplacesRowsAndRejectsLatePageDelivery() async throws {
        let source = ControlledReceiptSource()
        let model = FamilyReceiptHistoryModel()
        var requests = source.history.stream.makeAsyncIterator()
        let firstTask = Task { await model.watch(source: source, assignmentId: "a") }
        defer { firstTask.cancel() }
        let firstValue = await requests.next()
        let first = try XCTUnwrap(firstValue)
        let firstPage = page(next: "older")
        await deliver({ model.state }) { first.continuation.yield(firstPage) }
        model.next()
        XCTAssertEqual(model.state, .loading, "the previous page must be hidden immediately")
        let secondTask = Task { await model.watch(source: source, assignmentId: "a") }
        defer { secondTask.cancel() }
        let secondValue = await requests.next()
        let second = try XCTUnwrap(secondValue)
        XCTAssertEqual(second.cursor, "older")
        first.continuation.yield(page(run: "late-private-run"))
        first.continuation.finish()
        await firstTask.value
        XCTAssertEqual(model.state, .loading)
        let olderPage = page(run: "older-run")
        await deliver({ model.state }) { second.continuation.yield(olderPage) }
        XCTAssertEqual(model.state, .ready(olderPage))
        model.back()
        XCTAssertNil(model.cursor)
        XCTAssertTrue(model.previous.isEmpty)
        XCTAssertEqual(model.state, .loading)
    }

    func testAssignmentChangeResetsAllPaginationAndFencesOldHistory() async throws {
        let source = ControlledReceiptSource()
        let model = FamilyReceiptHistoryModel()
        var requests = source.history.stream.makeAsyncIterator()
        let firstTask = Task { await model.watch(source: source, assignmentId: "a") }
        defer { firstTask.cancel() }
        let firstValue = await requests.next()
        let first = try XCTUnwrap(firstValue)
        await deliver({ model.state }) { first.continuation.yield(page(next: "older")) }
        model.next()
        model.select("b")
        XCTAssertNil(model.cursor)
        XCTAssertTrue(model.previous.isEmpty)
        first.continuation.yield(page())
        first.continuation.finish()
        await firstTask.value
        XCTAssertEqual(model.state, .loading)
        let secondTask = Task { await model.watch(source: source, assignmentId: "b") }
        defer { secondTask.cancel() }
        let secondValue = await requests.next()
        let second = try XCTUnwrap(secondValue)
        XCTAssertEqual(second.assignmentId, "b")
        XCTAssertNil(second.cursor)
        let secondPage = page("b", run: "b-run")
        await deliver({ model.state }) { second.continuation.yield(secondPage) }
        XCTAssertEqual(model.state, .ready(secondPage))
    }

    func testHistoryRevocationHidesAllRows() async throws {
        let source = ControlledReceiptSource()
        let model = FamilyReceiptHistoryModel()
        var requests = source.history.stream.makeAsyncIterator()
        let task = Task { await model.watch(source: source, assignmentId: "a") }
        let requestValue = await requests.next()
        let request = try XCTUnwrap(requestValue)
        await deliver({ model.state }) { request.continuation.yield(page()) }
        request.continuation.finish(throwing: EnrollmentAccessError.notPermitted)
        await task.value
        XCTAssertEqual(model.state, .notPermitted)
    }

    func testHistoryFailureIsNotEmptyAndRetryKeepsTheSamePage() async throws {
        let source = ControlledReceiptSource()
        let model = FamilyReceiptHistoryModel()
        var requests = source.history.stream.makeAsyncIterator()
        let firstTask = Task { await model.watch(source: source, assignmentId: "a") }
        let firstValue = await requests.next()
        let first = try XCTUnwrap(firstValue)
        first.continuation.yield(page(next: "older"))
        first.continuation.finish()
        await firstTask.value
        model.next()
        let failedTask = Task { await model.watch(source: source, assignmentId: "a") }
        let failedValue = await requests.next()
        let failed = try XCTUnwrap(failedValue)
        failed.continuation.finish(throwing: URLError(.networkConnectionLost))
        await failedTask.value
        XCTAssertEqual(model.state, .failed)
        model.reload()
        let retryTask = Task { await model.watch(source: source, assignmentId: "a") }
        let retryValue = await requests.next()
        let retry = try XCTUnwrap(retryValue)
        XCTAssertEqual(retry.cursor, "older")
        let empty = FamilyReceiptPage(assignmentId: "a", receipts: [], nextCursor: nil)
        retry.continuation.yield(empty)
        retry.continuation.finish()
        await retryTask.value
        XCTAssertEqual(model.state, .ready(empty))
        XCTAssertFalse(model.previous.isEmpty, "an empty tail must still allow returning to the newer page")
    }

    func testMalformedHistoryDoesNotExposeWrongOrDuplicateRows() async throws {
        let row = page().receipts[0]
        let malformed = [page("another-assignment"),
                         FamilyReceiptPage(assignmentId: "a", receipts: [row, row], nextCursor: nil),
                         FamilyReceiptPage(assignmentId: "a", receipts: Array(repeating: row, count: 11),
                                           nextCursor: nil)]
        for bad in malformed {
            let source = ControlledReceiptSource()
            let model = FamilyReceiptHistoryModel()
            var requests = source.history.stream.makeAsyncIterator()
            let task = Task { await model.watch(source: source, assignmentId: "a") }
            let requestValue = await requests.next()
            let request = try XCTUnwrap(requestValue)
            request.continuation.yield(bad)
            request.continuation.finish()
            await task.value
            XCTAssertEqual(model.state, .failed)
        }
    }

    func testNonadvancingCursorCannotStrandTheFamilyOnTheSamePage() async throws {
        let source = ControlledReceiptSource()
        let model = FamilyReceiptHistoryModel()
        var requests = source.history.stream.makeAsyncIterator()
        let firstTask = Task { await model.watch(source: source, assignmentId: "a") }
        let firstValue = await requests.next()
        let first = try XCTUnwrap(firstValue)
        first.continuation.yield(page(next: "older"))
        first.continuation.finish()
        await firstTask.value
        model.next()
        let secondTask = Task { await model.watch(source: source, assignmentId: "a") }
        let secondValue = await requests.next()
        let second = try XCTUnwrap(secondValue)
        second.continuation.yield(page(run: "old-run", next: "older"))
        second.continuation.finish()
        await secondTask.value
        XCTAssertEqual(model.state, .failed)
        model.back()
        XCTAssertNil(model.cursor)
    }

    func testSubscriptionsEndingWithoutAnAnswerAreFailuresNotEmptySuccess() async throws {
        let source = ControlledReceiptSource()
        let current = CurrentFamilyRecordModel()
        let history = FamilyReceiptHistoryModel()
        var currentRequests = source.current.stream.makeAsyncIterator()
        var historyRequests = source.history.stream.makeAsyncIterator()
        let currentTask = Task { await current.watch(source: source, assignmentId: "a") }
        let historyTask = Task { await history.watch(source: source, assignmentId: "a") }
        let firstValue = await currentRequests.next()
        let secondValue = await historyRequests.next()
        let first = try XCTUnwrap(firstValue)
        let second = try XCTUnwrap(secondValue)
        first.continuation.finish()
        second.continuation.finish()
        await currentTask.value
        await historyTask.value
        XCTAssertEqual(current.state, .failed)
        XCTAssertEqual(history.state, .failed)
    }

    func testHiddenContentClearsCurrentAndHistoryAndRejectsLateAnswers() async throws {
        let source = ControlledReceiptSource()
        let current = CurrentFamilyRecordModel()
        let history = FamilyReceiptHistoryModel()
        var currentRequests = source.current.stream.makeAsyncIterator()
        var historyRequests = source.history.stream.makeAsyncIterator()
        let currentTask = Task { await current.watch(source: source, assignmentId: "a") }
        let historyTask = Task { await history.watch(source: source, assignmentId: "a") }
        let firstValue = await currentRequests.next()
        let first = try XCTUnwrap(firstValue)
        let secondValue = await historyRequests.next()
        let second = try XCTUnwrap(secondValue)
        current.clear()
        history.clear()
        first.continuation.yield(TripCheckIn(runId: "private-run", record: scan))
        second.continuation.yield(page())
        first.continuation.finish()
        second.continuation.finish()
        await currentTask.value
        await historyTask.value
        XCTAssertEqual(current.state, .loading)
        XCTAssertEqual(history.state, .loading)
    }
}
