import Foundation
import Observation

/// I13: the selected assignment's approved route geometry and stop, read-only,
/// from `tracking:myAssignments` and `tracking:myRoute`. No live bus here.
@MainActor @Observable
final class MyRouteViewModel {
    enum State: Equatable {
        case loading
        case offline
        case ready(AssignmentSummary, RouteGeometry)
        /// No approved assignment, or access was removed.
        case unavailable
        case sessionExpired
        case failed
    }

    private(set) var state: State = .loading
    private(set) var assignments: [AssignmentSummary] = []
    private(set) var selectedAssignmentId: String?

    @ObservationIgnored private let source: any LiveRunSource
    @ObservationIgnored private var preferredAssignmentId: String?
    @ObservationIgnored private var selectionWasCleared = false
    @ObservationIgnored private var connectionLost = false
    /// Cancels subscriptions when the model goes away, so a pushed Stop
    /// details screen keeps them alive and nothing outlives the whole flow.
    @ObservationIgnored private let tasks = SubscriptionTasks()
    @ObservationIgnored private var assignmentsTask: Task<Void, Never>? {
        get { tasks.assignments }
        set { tasks.assignments = newValue }
    }
    @ObservationIgnored private var routeTask: Task<Void, Never>? {
        get { tasks.route }
        set { tasks.route = newValue }
    }
    /// Bumped on every selection change; older route answers are dropped.
    @ObservationIgnored private var generation = 0

    init(source: any LiveRunSource, preferredAssignmentId: String? = nil) {
        self.source = source
        self.preferredAssignmentId = preferredAssignmentId
    }

    /// Starts once; later appearances (returning from Stop details) keep the live subscriptions.
    func startIfNeeded() {
        if assignmentsTask == nil || state == .failed { start() }
    }

    /// Pushed stop details share these reads; only the whole page's visibility pauses them.
    func setVisible(_ active: Bool) {
        if active { startIfNeeded() } else { stop() }
    }

    struct CurrentStop {
        let stop: AssignedStop
        let routeLabel: String
        let direction: TripDirection?
    }

    /// The assigned stop while access is current; nil as soon as it isn't (I14 follows this).
    func currentStop(id stopId: String) -> CurrentStop? {
        guard case let .ready(assignment, route) = state, route.assignedStop.stopId == stopId else { return nil }
        return CurrentStop(stop: route.assignedStop, routeLabel: route.routeLabel, direction: assignment.direction)
    }

    func start() {
        stop()
        state = .loading
        tasks.connection = Task { [weak self, source] in
            for await connected in source.connection() {
                guard let self, !Task.isCancelled else { return }
                self.connectionChanged(connected)
            }
        }
        assignmentsTask = Task { [weak self, source] in
            do {
                for try await snapshot in source.assignments() {
                    guard let self, !Task.isCancelled else { return }
                    self.apply(snapshot)
                }
                guard let self, !Task.isCancelled else { return }
                self.clearRoute()
                self.state = .failed
            } catch {
                guard let self, !Task.isCancelled else { return }
                self.clearRoute()
                self.state = (error as? TrackingError) == .sessionExpired ? .sessionExpired : .failed
            }
        }
    }

    func stop() {
        tasks.connection?.cancel()
        tasks.connection = nil
        connectionLost = false
        assignmentsTask?.cancel()
        assignmentsTask = nil
        clearRoute()
        assignments = []
        state = .loading
    }

    func select(assignmentId: String) {
        guard assignmentId != selectedAssignmentId,
              assignments.contains(where: { $0.assignmentId == assignmentId }) else { return }
        preferredAssignmentId = assignmentId
        selectionWasCleared = false
        observeRoute(assignmentId)
    }

    /// Track and route review keep the same assignment while their screens stay mounted.
    func prefer(assignmentId: String?) {
        preferredAssignmentId = assignmentId
        selectionWasCleared = assignmentId == nil
        guard let assignmentId else {
            clearRoute()
            state = .unavailable
            return
        }
        guard assignments.contains(where: { $0.assignmentId == assignmentId }) else {
            clearRoute()
            state = .loading
            return
        }
        select(assignmentId: assignmentId)
    }

    private func apply(_ snapshot: AssignmentsSnapshot) {
        switch snapshot {
        case .accessUnavailable(let reason):
            assignments = []
            clearRoute()
            state = reason == .unauthenticated ? .sessionExpired : .unavailable
        case .ready(let list):
            assignments = list
            let target = preferredAssignmentId ?? (selectionWasCleared ? nil : list.first?.assignmentId)
            guard let target, let summary = list.first(where: { $0.assignmentId == target }) else {
                clearRoute()
                state = .unavailable
                return
            }
            if target == selectedAssignmentId {
                if case let .ready(_, route) = state { state = .ready(summary, route) }
            } else {
                observeRoute(target)
            }
        }
    }

    private func connectionChanged(_ connected: Bool) {
        guard connectionLost == connected else { return }
        connectionLost = !connected
        if let selectedAssignmentId {
            observeRoute(selectedAssignmentId)
        } else if !connected, state == .loading {
            state = .offline
        } else if connected, state == .offline {
            state = .loading
        }
    }

    private func observeRoute(_ assignmentId: String) {
        preferredAssignmentId = assignmentId
        clearRoute()
        let current = generation
        selectedAssignmentId = assignmentId
        state = connectionLost ? .offline : .loading
        guard !connectionLost else { return }
        routeTask = Task { [weak self, source] in
            do {
                for try await snapshot in source.route(assignmentId: assignmentId) {
                    guard let self, self.isCurrent(current) else { return }
                    self.render(snapshot, for: assignmentId)
                }
            } catch {
                guard let self, self.isCurrent(current) else { return }
                self.clearRoute()
                self.state = (error as? TrackingError) == .sessionExpired ? .sessionExpired : .failed
            }
        }
    }

    private func render(_ snapshot: RouteSnapshot, for assignmentId: String) {
        switch snapshot {
        case .ready(let geometry):
            // Geometry for another assignment is never drawn under this student's name.
            guard geometry.assignmentId == assignmentId,
                  let summary = assignments.first(where: { $0.assignmentId == assignmentId }) else { return }
            state = .ready(summary, geometry)
        case .accessUnavailable(let reason):
            clearRoute()
            state = reason == .unauthenticated ? .sessionExpired : .unavailable
        }
    }

    private func clearRoute() {
        routeTask?.cancel()
        routeTask = nil
        generation += 1
        selectedAssignmentId = nil
    }

    private func isCurrent(_ candidate: Int) -> Bool {
        candidate == generation && !Task.isCancelled
    }
}

/// Holds the subscription tasks and cancels them when released.
private final class SubscriptionTasks: @unchecked Sendable {
    var assignments: Task<Void, Never>?
    var route: Task<Void, Never>?
    var connection: Task<Void, Never>?

    deinit {
        assignments?.cancel()
        route?.cancel()
        connection?.cancel()
    }
}
