import Foundation
@testable import ITSSB

/// A `LiveRunSource` whose subscriptions the test drives by hand. Never touches the network.
final class MockLiveRunSource: LiveRunSource, @unchecked Sendable {
    private let lock = NSLock()
    private var assignmentStreams: [AsyncThrowingStream<AssignmentsSnapshot, Error>.Continuation] = []
    private var runStreams: [(String, AsyncThrowingStream<RunSnapshot, Error>.Continuation)] = []
    private var routeStreams: [(String, AsyncThrowingStream<RouteSnapshot, Error>.Continuation)] = []
    private(set) var cancelledRuns: [String] = []
    private(set) var cancelledRoutes: [String] = []
    /// When set, `reverifyServerTime()` waits until `releaseReverify()`.
    var holdsReverify = false
    private var reverifyWaiters: [CheckedContinuation<Void, Never>] = []
    private var connectionStreams: [AsyncStream<Bool>.Continuation] = []
    private var reverifies = 0
    private var cancelledAssignments = 0
    private var cancelledConnections = 0
    var cancelledAssignmentCount: Int { lock.withLock { cancelledAssignments } }
    var cancelledConnectionCount: Int { lock.withLock { cancelledConnections } }

    func reverifyServerTime() async {
        let hold = lock.withLock { () -> Bool in
            reverifies += 1
            return holdsReverify
        }
        guard hold else { return }
        await withCheckedContinuation { continuation in
            lock.withLock { reverifyWaiters.append(continuation) }
        }
    }

    var heldReverifies: Int { lock.withLock { reverifyWaiters.count } }

    func releaseReverify() {
        let waiters = lock.withLock { () -> [CheckedContinuation<Void, Never>] in
            defer { reverifyWaiters = [] }
            return reverifyWaiters
        }
        waiters.forEach { $0.resume() }
    }

    var reverifyCount: Int { lock.withLock { reverifies } }

    func connection() -> AsyncStream<Bool> {
        let (stream, continuation) = AsyncStream<Bool>.makeStream()
        continuation.onTermination = { [weak self] _ in
            self?.lock.withLock { self?.cancelledConnections += 1 }
        }
        lock.withLock { connectionStreams.append(continuation) }
        return stream
    }

    /// Reports the phone's link to the backend as the SDK would.
    func setConnected(_ connected: Bool) {
        lock.withLock { connectionStreams.last }?.yield(connected)
    }

    var connectionSubscriptionCount: Int { lock.withLock { connectionStreams.count } }

    func assignments() -> AsyncThrowingStream<AssignmentsSnapshot, Error> {
        let (stream, continuation) = AsyncThrowingStream<AssignmentsSnapshot, Error>.makeStream()
        continuation.onTermination = { [weak self] _ in
            self?.lock.withLock { self?.cancelledAssignments += 1 }
        }
        lock.withLock { assignmentStreams.append(continuation) }
        return stream
    }

    func run(assignmentId: String) -> AsyncThrowingStream<RunSnapshot, Error> {
        let (stream, continuation) = AsyncThrowingStream<RunSnapshot, Error>.makeStream()
        continuation.onTermination = { [weak self] _ in
            self?.lock.withLock { self?.cancelledRuns.append(assignmentId) }
        }
        lock.withLock { runStreams.append((assignmentId, continuation)) }
        return stream
    }

    func route(assignmentId: String) -> AsyncThrowingStream<RouteSnapshot, Error> {
        let (stream, continuation) = AsyncThrowingStream<RouteSnapshot, Error>.makeStream()
        continuation.onTermination = { [weak self] _ in
            self?.lock.withLock { self?.cancelledRoutes.append(assignmentId) }
        }
        lock.withLock { routeStreams.append((assignmentId, continuation)) }
        return stream
    }

    var assignmentsContinuation: AsyncThrowingStream<AssignmentsSnapshot, Error>.Continuation? {
        lock.withLock { assignmentStreams.last }
    }

    func runContinuation(_ assignmentId: String) -> AsyncThrowingStream<RunSnapshot, Error>.Continuation? {
        lock.withLock { runStreams.last { $0.0 == assignmentId }?.1 }
    }

    func routeContinuation(_ assignmentId: String) -> AsyncThrowingStream<RouteSnapshot, Error>.Continuation? {
        lock.withLock { routeStreams.last { $0.0 == assignmentId }?.1 }
    }

    var assignmentSubscriptionCount: Int { lock.withLock { assignmentStreams.count } }

    var routeSubscriptionCount: Int { lock.withLock { routeStreams.count } }

    var runSubscriptionCount: Int { lock.withLock { runStreams.count } }
}

/// Polls until `condition` holds, yielding to let tasks run. Fails after `timeout`.
@MainActor
func eventually(timeout: TimeInterval = 2, _ condition: @MainActor () -> Bool) async -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        if condition() { return true }
        try? await Task.sleep(for: .milliseconds(5))
    }
    return condition()
}
