import Foundation
import Observation

/// The Alerts tab: each approved assignment's approaching-alert preference and
/// the in-app inbox, which stays useful when push is unavailable.
@MainActor @Observable
final class AlertsViewModel {
    enum State: Equatable { case loading, ready, unavailable, failed }

    private(set) var state: State = .loading
    private(set) var assignments: [AssignmentSummary] = []
    private(set) var alerts: [AlertItem] = []
    private(set) var preferences: [String: NotificationPreference] = [:]
    private(set) var saving: Set<String> = []
    private(set) var saveFailed: Set<String> = []
    private(set) var saveRejected: Set<String> = []
    private(set) var pending: [String: AlertPreferenceCommand] = [:]
    private(set) var preferenceUnavailable: Set<String> = []
    private(set) var preferenceFailed: Set<String> = []
    @ObservationIgnored private var preferenceGeneration: [String: UUID] = [:]
    @ObservationIgnored private var access: [String: UUID] = [:]

    @ObservationIgnored private let tracking: any LiveRunSource
    @ObservationIgnored private let notifications: any NotificationSource
    @ObservationIgnored private var tasks: [Task<Void, Never>] = []
    @ObservationIgnored private var preferenceTasks: [String: Task<Void, Never>] = [:]
    /// Bumped by `stop`; answers for an earlier session (a signed-out account) are dropped.
    @ObservationIgnored private var session = 0
    @ObservationIgnored private var visible = false

    init(tracking: any LiveRunSource, notifications: any NotificationSource) {
        self.tracking = tracking
        self.notifications = notifications
    }

    func start() {
        stop()
        watch()
    }

    var needsRecovery: Bool { state == .failed || !preferenceFailed.isEmpty }

    /// Restart reads without replacing an unanswered write with a new command.
    func reload() {
        let held = pending
        stop()
        pending = held
        saveFailed = Set(held.keys)
        watch()
    }

    /// Suspending reads keeps an unanswered mutation's identity, but drops private read state.
    func setVisible(_ active: Bool) {
        guard active != visible else { return }
        if active {
            reload()
        } else {
            let held = pending
            stop()
            pending = held
            saveFailed = Set(held.keys)
        }
    }

    private func watch() {
        visible = true
        watchAssignments()
        watchInbox()
        watchConnection()
    }

    private func watchAssignments() {
        let current = session
        tasks.append(Task { [weak self, tracking] in
            do {
                for try await snapshot in tracking.assignments() {
                    guard let self, self.session == current else { return }
                    self.apply(snapshot)
                }
                if !Task.isCancelled { self?.fail(session: current) }
            } catch {
                self?.fail(session: current)
            }
        })
    }

    private func watchInbox() {
        let current = session
        tasks.append(Task { [weak self, notifications] in
            do {
                for try await inbox in notifications.alerts() {
                    guard let self, self.session == current else { return }
                    self.apply(inbox: inbox)
                }
                if !Task.isCancelled { self?.fail(session: current) }
            } catch {
                self?.fail(session: current)
            }
        })
    }

    private func watchConnection() {
        let current = session
        tasks.append(Task { [weak self, tracking] in
            var disconnected = false
            for await connected in tracking.connection() {
                guard let self, self.session == current else { return }
                if !connected {
                    disconnected = true
                } else if disconnected, self.needsRecovery {
                    self.reload()
                    return
                }
            }
        })
    }

    /// Cancels the subscriptions and drops this account's assignments, inbox,
    /// and preferences (docs/13 §5 A10).
    func stop() {
        visible = false
        tasks.forEach { $0.cancel() }
        tasks = []
        preferenceTasks.values.forEach { $0.cancel() }
        preferenceTasks = [:]
        session += 1
        state = .loading
        assignments = []
        alerts = []
        preferences = [:]
        saving = []
        saveFailed = []
        saveRejected = []
        pending = [:]
        access = [:]
        preferenceGeneration = [:]
        preferenceUnavailable = []
        preferenceFailed = []
    }

    /// An uncertain save retains its exact command; another edit cannot replace it.
    func save(assignmentId: String, enabled: Bool, minutes: Int) async {
        guard !saving.contains(assignmentId), let authorized = access[assignmentId],
              preferences[assignmentId] != nil else { return }
        let current = session
        let observed = preferences[assignmentId]
        let command = pending[assignmentId] ?? AlertPreferenceCommand(
            requestId: UUID().uuidString.lowercased(), assignmentId: assignmentId, enabled: enabled, minutes: minutes)
        pending[assignmentId] = command
        let wasUncertain = saveFailed.contains(assignmentId)
        saving.insert(assignmentId)
        saveRejected.remove(assignmentId)
        do {
            let saved = try await notifications.savePreference(
                requestId: command.requestId, assignmentId: assignmentId, enabled: command.enabled,
                minutes: command.minutes)
            guard session == current, pending[assignmentId] == command else { return }
            guard access[assignmentId] == authorized, saved.assignmentId == assignmentId else {
                saveFailed.insert(assignmentId)
                saving.remove(assignmentId)
                return
            }
            let latest = preferences[assignmentId]
            if latest == observed || (saved.updatedAt ?? .distantPast) > (latest?.updatedAt ?? .distantPast) {
                apply(saved)
            }
            pending[assignmentId] = nil
            saveFailed.remove(assignmentId)
        } catch {
            guard session == current, pending[assignmentId] == command else { return }
            if (error as? NotificationError) == .invalidPreference, !wasUncertain {
                pending[assignmentId] = nil
                saveRejected.insert(assignmentId)
            } else {
                saveFailed.insert(assignmentId)
            }
        }
        saving.remove(assignmentId)
    }

    func retrySave(assignmentId: String) async {
        guard let command = pending[assignmentId] else { return }
        await save(assignmentId: assignmentId, enabled: command.enabled, minutes: command.minutes)
    }

    private func apply(_ preference: NotificationPreference) {
        // A delayed receipt cannot replace a newer choice from the live query.
        let id = preference.assignmentId
        let receivedAt = preferences[id]?.updatedAt ?? .distantPast
        if preferences[id] == nil || (preference.updatedAt ?? .distantPast) >= receivedAt {
            preferences[id] = preference
        }
    }

    private func apply(_ snapshot: AssignmentsSnapshot) {
        switch snapshot {
        case .ready(let list): setAssignments(list)
        case .accessUnavailable: setAssignments([]); state = .unavailable
        }
    }

    private func apply(inbox: [AlertItem]?) {
        if let inbox {
            alerts = inbox
            if state == .loading { state = .ready }
        } else {
            alerts = []
            state = .unavailable
        }
    }

    /// A failure from a stopped session (a signed-out account) is dropped.
    private func fail(session failed: Int) {
        guard failed == session else { return }
        state = .failed
    }

    private func setAssignments(_ list: [AssignmentSummary]) {
        assignments = list
        let ids = Set(list.map(\.assignmentId))
        for id in pending.keys where !ids.contains(id) { pending[id] = nil; saveFailed.remove(id) }
        for (id, task) in preferenceTasks where !ids.contains(id) {
            task.cancel()
            preferenceTasks[id] = nil
            preferences[id] = nil
            pending[id] = nil
            access[id] = nil
            preferenceGeneration[id] = nil
            saving.remove(id)
            saveFailed.remove(id)
            saveRejected.remove(id)
            preferenceUnavailable.remove(id)
            preferenceFailed.remove(id)
        }
        for item in list where preferenceTasks[item.assignmentId] == nil {
            reloadPreference(assignmentId: item.assignmentId)
        }
    }

    func reloadPreference(assignmentId id: String) {
        guard assignments.contains(where: { $0.assignmentId == id }) else { return }
        preferenceTasks[id]?.cancel()
        let current = session
        let authorized = UUID()
        preferenceGeneration[id] = authorized
        access[id] = authorized
        preferenceFailed.remove(id)
        preferenceTasks[id] = Task { [weak self, notifications] in
            do {
                for try await preference in notifications.preference(assignmentId: id) {
                    guard let self, self.session == current, self.preferenceGeneration[id] == authorized else { return }
                    if let preference {
                        guard preference.assignmentId == id else { throw NotificationError.rejected }
                        if self.access[id] == nil { self.access[id] = UUID() }
                        self.preferenceUnavailable.remove(id)
                        self.apply(preference)
                    } else {
                        self.access[id] = nil
                        self.preferences[id] = nil
                        self.preferenceUnavailable.insert(id)
                        // Fence a pending mutation while still allowing this query to restore access.
                        if self.pending[id] != nil { self.saveFailed.insert(id) }
                    }
                }
                guard !Task.isCancelled, let self, self.session == current,
                      self.preferenceGeneration[id] == authorized else { return }
                self.preferenceFailed.insert(id)
            } catch {
                guard let self, self.session == current, self.preferenceGeneration[id] == authorized else { return }
                self.preferenceFailed.insert(id)
            }
        }
    }
}
