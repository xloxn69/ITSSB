import ITSSBDesignSystem
import Observation
import SwiftUI

/// Whether an inbox alert still describes the trip (docs/06 I21). An alert is a
/// past estimate: it is never called current unless the live run confirms it.
enum AlertCurrency: Equatable {
    /// The trip's current state hasn't loaded yet.
    case checking
    /// The trip's state couldn't be read (offline, error, or no access).
    case unknown
    /// The alert's trip is no longer running: a different run, or none, is active.
    case tripEnded
    /// The same trip is running and has a newer estimate, made at this time.
    case superseded(newerEstimateAt: Date)
    /// The stored estimate has expired on the verified server clock.
    case expired
    /// The same trip is running and this estimate is still admitted by Track.
    case latest
    /// The same trip is running but has no estimate right now.
    case tripRunningNoEstimate
    /// The phone lost its connection: the last answer may be out of date.
    case unconfirmed
    /// A dated operational fact, with current trip navigation kept separate.
    case recordedUpdate

    /// `snapshot` is the latest `tracking:myRun` for the alert's assignment, nil while loading.
    static func make(alert: AlertItem, snapshot: RunSnapshot?, failed: Bool,
                     connectionLost: Bool = false, now: Date = .now,
                     monotonicNow: ContinuousClock.Instant = .now) -> AlertCurrency {
        if failed { return .unknown }
        // A silent subscription can't show the trip has since ended (docs/06 I25).
        if connectionLost { return .unconfirmed }
        switch snapshot {
        case nil:
            return .checking
        case .accessUnavailable:
            return .unknown
        case .noActiveRun(let assignmentId, _, _, _):
            guard assignmentId == alert.assignmentId else { return .unknown }
            return alert.tripUpdate == nil ? .tripEnded : .recordedUpdate
        case let .ready(assignmentId, _, run, clock, _):
            guard assignmentId == alert.assignmentId else { return .unknown }
            if alert.tripUpdate != nil { return .recordedUpdate }
            // `myRun` only reports an active run; any other run or state means this one is over.
            guard run.runId == alert.runId, run.state == .active else { return .tripEnded }
            return runningCurrency(alert: alert, run: run, clock: clock, now: now, monotonicNow: monotonicNow)
        }
    }

    private static func runningCurrency(alert: AlertItem, run: TrackedRun, clock: ServerClock, now: Date,
                                        monotonicNow: ContinuousClock.Instant) -> AlertCurrency {
        guard let estimate = alert.estimate else { return .recordedUpdate }
        guard let eta = run.eta else { return .tripRunningNoEstimate }
        if clock.isVerified, clock.ageClock(at: now, monotonicNow: monotonicNow) >= eta.validUntil {
            return .expired
        }
        guard EtaPresentation.make(run: run, clock: clock, now: now,
                                   monotonicNow: monotonicNow) != nil else { return .tripRunningNoEstimate }
        // Wire times are whole milliseconds; allow for Date rounding.
        if eta.generatedAt.timeIntervalSince(estimate.generatedAt) > 0.001 {
            return .superseded(newerEstimateAt: eta.generatedAt)
        }
        guard abs(eta.generatedAt.timeIntervalSince(estimate.generatedAt)) <= 0.001,
              abs(eta.arrivalAt.timeIntervalSince(estimate.arrivalAt)) <= 0.001 else { return .unknown }
        return .latest
    }
}

/// Watches the alert's trip while I21 is open.
@MainActor @Observable
final class AlertDetailViewModel {
    let alert: AlertItem
    private(set) var snapshot: RunSnapshot?
    private(set) var failed = false
    /// The phone's link dropped after it had one.
    private(set) var connectionLost = false

    @ObservationIgnored private let tracking: any LiveRunSource
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var connectionTask: Task<Void, Never>?

    init(alert: AlertItem, tracking: any LiveRunSource) {
        self.alert = alert
        self.tracking = tracking
    }

    var currency: AlertCurrency { currency(at: .now) }

    func currency(at now: Date, monotonicNow: ContinuousClock.Instant = .now) -> AlertCurrency {
        AlertCurrency.make(alert: alert, snapshot: snapshot, failed: failed,
                           connectionLost: connectionLost, now: now, monotonicNow: monotonicNow)
    }

    func start() {
        stop()
        // A restart waits for a fresh answer; the old one may describe an earlier moment.
        snapshot = nil
        failed = false
        connectionLost = false
        connectionTask = Task { [weak self, tracking] in
            var everConnected = false
            for await connected in tracking.connection() {
                guard let self, !Task.isCancelled else { return }
                everConnected = everConnected || connected
                self.connectionLost = everConnected && !connected
            }
        }
        let assignmentId = alert.assignmentId
        task = Task { [weak self, tracking] in
            do {
                for try await snapshot in tracking.run(assignmentId: assignmentId) {
                    guard let self, !Task.isCancelled else { return }
                    self.snapshot = snapshot
                    self.failed = false
                }
            } catch {
                guard let self, !Task.isCancelled else { return }
                self.failed = true
            }
        }
    }

    func stop() {
        task?.cancel()
        task = nil
        connectionTask?.cancel()
        connectionTask = nil
    }
}

/// I21 Alert details: where the alert came from, which trip and stop, when it
/// was made, and whether it still describes the trip.
struct AlertDetailView: View {
    @State private var model: AlertDetailViewModel
    let assignment: AssignmentSummary?
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }
    var childLabel: String?

    init(alert: AlertItem, assignment: AssignmentSummary?, tracking: any LiveRunSource, childLabel: String? = nil) {
        _model = State(initialValue: AlertDetailViewModel(alert: alert, tracking: tracking))
        self.assignment = assignment
        self.childLabel = childLabel
    }

    var body: some View {
        let alert = model.alert
        List {
            Section {
                TimelineView(.periodic(from: .now, by: 1)) { timeline in
                    CurrencyNotice(currency: model.currency(at: timeline.date), tripUpdate: alert.tripUpdate != nil)
                }
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
                Button("View current trip") {
                    guard assignment?.assignmentId == alert.assignmentId else { return }
                    NotificationRouter.shared.requestedAssignmentId = alert.assignmentId
                }
                .disabled(assignment?.assignmentId != alert.assignmentId)
            }
            Section("Current approved trip") {
                if let assignment {
                    LabeledContent("Student", value: childLabel ?? assignment.studentDisplayName)
                    LabeledContent("Direction", value: assignment.directionTitle)
                    LabeledContent("Route", value: assignment.routeLabel)
                } else {
                    Text("Trip details unavailable. This alert keeps its original facts below.")
                        .foregroundStyle(AppColors.textSecondary)
                }
            }
            if let estimate = alert.estimate {
                Section {
                    LabeledContent("Stop", value: estimate.stopLabel)
                    LabeledContent("Estimated arrival", value: dateTime(estimate.arrivalAt))
                    LabeledContent("Estimate made", value: dateTime(estimate.generatedAt))
                    LabeledContent("Alert sent", value: dateTime(alert.createdAt))
                } header: {
                    Text("Estimate when this alert was sent")
                } footer: {
                    Text("Sent by ITSSB from the bus's reported location. Arrival times are estimates and can change.")
                }
            } else if let update = alert.tripUpdate {
                Section {
                    LabeledContent("School update", value: update.kind.title)
                    if let date = update.serviceDate { LabeledContent("Service date", value: date) }
                    if let zone = update.serviceTimezone { LabeledContent("Service time zone", value: zone) }
                    LabeledContent("Recorded", value: dateTime(alert.createdAt))
                } header: {
                    Text("Earlier trip update")
                } footer: {
                    Text("This records an earlier school cancellation or accepted replacement start. "
                         + "It does not confirm the current bus location, arrival time or family receipt.")
                }
            }
        }
        .font(AppFonts.body)
        .crosswalkList()
        .navigationTitle(alert.tripUpdate?.kind.title ?? "Bus approaching")
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: tabIsActive, initial: true) { _, active in
            if active { model.start() } else { model.stop() }
        }
        .onDisappear { model.stop() }
    }

    private func dateTime(_ date: Date) -> String { date.formatted(date: .abbreviated, time: .shortened) }
}

private struct CurrencyNotice: View {
    let currency: AlertCurrency
    var tripUpdate = false

    var body: some View {
        Banner(title, message: detail, tone: tone, symbol: systemImage)
    }

    private var title: String {
        switch currency {
        case .checking: "Checking this trip…"
        case .unknown: "Couldn't check this trip"
        case .tripEnded: "This trip has ended"
        case .superseded: "There's a newer estimate"
        case .recordedUpdate: "Earlier trip update"
        case .latest: "This estimate is still valid"
        case .expired: "This estimate has expired"
        case .tripRunningNoEstimate: "No current estimate"
        case .unconfirmed: "Can't confirm right now"
        }
    }

    private var detail: String {
        switch currency {
        case .checking:
            tripUpdate ? "Checking the trip for this earlier update." : "This alert shows an earlier estimate."
        case .unknown: tripUpdate ? "This is an earlier update. Current trip status is unavailable."
                : "This alert shows an earlier estimate. It may be out of date."
        case .tripEnded: "This alert is from a trip that's no longer running."
        case .superseded(let newer):
            "This alert is out of date. Track shows the estimate made at "
                + "\(StatusCopy.capturedTime(newer, timeZone: .current))."
        case .recordedUpdate: "This records a past change. View the current trip for today’s status and location age."
        case .latest: "The current trip still supports this estimate. Arrival times can change."
        case .expired:
            "This was an earlier estimate for this trip. It is no longer valid. View the current trip for updates."
        case .tripRunningNoEstimate:
            "This alert is historical. The current location, GPS, stop or time cannot support an estimate right now."
        case .unconfirmed: "Your phone lost its connection, so this trip's status can't be checked. Reconnecting…"
        }
    }

    private var systemImage: String {
        switch currency {
        case .checking: "hourglass"
        case .unknown: "questionmark.circle"
        case .unconfirmed: "wifi.slash"
        case .tripEnded: "flag.checkered"
        case .recordedUpdate: "clock.arrow.circlepath"
        case .superseded, .expired, .tripRunningNoEstimate: "clock.arrow.circlepath"
        case .latest: "checkmark.circle"
        }
    }

    private var tone: StatusTone {
        switch currency {
        case .latest: .fresh
        case .superseded, .expired, .tripRunningNoEstimate: .aging
        case .unconfirmed: .offline
        case .checking, .unknown, .tripEnded, .recordedUpdate: .unknown
        }
    }
}

#Preview {
    NavigationStack {
        AlertDetailView(alert: PreviewFixtures.alert(), assignment: PreviewFixtures.assignment,
                        tracking: PreviewLiveRunSource(scenario: .alerts))
    }
}
