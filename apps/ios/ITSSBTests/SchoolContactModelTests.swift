import Combine
import Observation
import XCTest
@testable import ITSSB

@MainActor
final class SchoolContactModelTests: XCTestCase {
    func testHelpOpenedDuringAnExistingDisconnectReceivesThatState() async {
        let updates = PassthroughSubject<Bool, Never>()
        let connection = ConvexConnectionState(updates.eraseToAnyPublisher())
        updates.send(false)

        let model = SchoolContactModel()
        let applied = expectation(description: "Late Help sees the current connection state")
        let watch = Task {
            for await connected in connection.states() {
                model.connectionChanged(connected)
                applied.fulfill()
                break
            }
        }
        defer { watch.cancel() }
        await fulfillment(of: [applied], timeout: 2)
        XCTAssertEqual(model.state, .reconnecting)
    }

    func testDisconnectClearsLinksAndRetiredReplyCannotRestoreThem() async {
        let model = SchoolContactModel()
        let first = ContactStream()
        let firstID = model.readID
        let firstRead = Task { await model.watch(first, readID: firstID) }
        defer { firstRead.cancel() }
        let shown = expectation(description: "Contact is shown")
        withObservationTracking { _ = model.state } onChange: { shown.fulfill() }
        first.continuation.yield(.ready(first.contact))
        await fulfillment(of: [shown], timeout: 2)
        XCTAssertEqual(model.state, .ready(first.contact))

        model.connectionChanged(false)
        XCTAssertEqual(model.state, .reconnecting)
        model.connectionChanged(true)
        XCTAssertNotEqual(model.readID, firstID)
        first.continuation.yield(.ready(first.contact))
        await firstRead.value
        XCTAssertEqual(model.state, .checking)

        let second = ContactStream()
        let secondID = model.readID
        let secondRead = Task { await model.watch(second, readID: secondID) }
        defer { secondRead.cancel() }
        let unpublished = expectation(description: "Withdrawal is shown")
        withObservationTracking { _ = model.state } onChange: { unpublished.fulfill() }
        second.continuation.yield(.unpublished)
        await fulfillment(of: [unpublished], timeout: 2)
        XCTAssertEqual(model.state, .unpublished)
    }

    func testEmptyReadFailsAndRetryReceivesDeniedState() async {
        let model = SchoolContactModel()
        let failed = ContactStream()
        let readID = model.readID
        failed.continuation.finish()
        await model.watch(failed, readID: readID)
        XCTAssertEqual(model.state, .failed)

        model.retry()
        XCTAssertNotEqual(model.readID, readID)
        let retry = ContactStream()
        let retryID = model.readID
        let task = Task { await model.watch(retry, readID: retryID) }
        defer { task.cancel() }
        let denied = expectation(description: "Denial is shown")
        withObservationTracking { _ = model.state } onChange: { denied.fulfill() }
        retry.continuation.yield(.signedOut)
        await fulfillment(of: [denied], timeout: 2)
        XCTAssertEqual(model.state, .signedOut)
    }
}

private struct ContactStream: SchoolContactSource {
    let stream: AsyncThrowingStream<SchoolContactState, Error>
    let continuation: AsyncThrowingStream<SchoolContactState, Error>.Continuation
    let contact = SchoolTransportContactDTO(
        officeName: "Example School Transport", phone: "202-555-0142", email: nil, hours: nil)

    init() { (stream, continuation) = AsyncThrowingStream.makeStream() }

    func connection() -> AsyncStream<Bool> { AsyncStream { $0.yield(true) } }
    func updates(readID: UUID) -> AsyncThrowingStream<SchoolContactState, Error> { stream }
}
