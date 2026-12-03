import Foundation

/// Fictional, stable data for previews, simulator screenshots, and tests
/// (docs/06 §3). Same people and places as `packages/contracts` fixtures.
/// Not a real route, student, or bus.
enum PreviewFixtures {
    static let assignment = AssignmentSummary(
        assignmentId: "demo_assignment_001", relationship: .self,
        studentDisplayName: "Sam Example", routeLabel: "Route 17 Morning", stopLabel: "Oak & Pine",
        studentId: "demo_student_001", direction: .toSchool)

    /// Two fictional students linked to one guardian (I10).
    static let guardianAssignments = [
        AssignmentSummary(assignmentId: "demo_assignment_001", relationship: .guardian,
                          studentDisplayName: "Sam Example", routeLabel: "Route 17 Morning", stopLabel: "Oak & Pine",
                          studentId: "demo_student_001", direction: .toSchool),
        AssignmentSummary(assignmentId: "demo_assignment_002", relationship: .guardian,
                          studentDisplayName: "Riley Example", routeLabel: "Route 4 Afternoon",
                          stopLabel: "Maple Court", studentId: "demo_student_002", direction: .fromSchool)
    ]

    static let stop = AssignedStop(
        stopId: "demo_stop_003", label: "Oak & Pine",
        coordinate: Coordinate(latitude: 34.105971, longitude: -83.977736), status: .unknown,
        instructions: "North corner beside the fictional library")

    static let route = RouteGeometry(
        assignmentId: assignment.assignmentId,
        routeVersionId: "demo_route_version_003",
        routeLabel: "Route 17 Morning",
        path: DemoRoute.path,
        assignedStop: stop,
        stopChange: AssignedStopChange(previousStopLabel: "Maple Court",
                                       effectiveAt: Date(timeIntervalSince1970: 1_795_608_000)))

    static func position(capturedSecondsAgo: TimeInterval, now: Date = Date()) -> LivePosition {
        let captured = now.addingTimeInterval(-capturedSecondsAgo)
        return LivePosition(
            eventId: "5fe2a60d-7c11-45b9-995d-f50192adea42", latitude: 34.112587, longitude: -83.99113,
            speedMps: 7.2, headingDegrees: 130, horizontalAccuracyM: nil,
            capturedAt: captured, receivedAt: captured.addingTimeInterval(0.4))
    }

    /// `contactAt` is the bus's last contact (`.some(nil)`: never). By default
    /// its position's receipt, or a moment ago when a heartbeat reports GPS
    /// without a position.
    static func run(state: RunState = .active, position: LivePosition?, gpsStatus: GpsStatus? = .valid,
                    contactAt: Date?? = nil, stopStatus: StopStatus = .unknown, eta: RunEta? = nil) -> TrackedRun {
        let fallback = position?.receivedAt ?? (gpsStatus == nil ? nil : Date().addingTimeInterval(-2))
        let contact = contactAt ?? fallback
        return TrackedRun(runId: "demo_run_001", state: state, liveRevision: 27, busLabel: "Bus 12",
                          lastDeviceContactAt: contact, gpsStatus: gpsStatus, position: position,
                          assignedStop: AssignedStop(stopId: stop.stopId, label: stop.label,
                                                     coordinate: stop.coordinate, status: stopStatus),
                          eta: eta)
    }

    /// An estimate six minutes out, made from `position`, valid for the contract's window.
    static func eta(for position: LivePosition, now: Date = Date()) -> RunEta {
        RunEta(arrivalAt: position.capturedAt.addingTimeInterval(6 * 60),
               generatedAt: now.addingTimeInterval(-2),
               validUntil: position.capturedAt.addingTimeInterval(FreshnessPolicy.etaValidFor),
               algorithmVersion: "baseline-v1", sourceEventId: position.eventId)
    }

    static func alert(now: Date = Date()) -> AlertItem {
        AlertItem(alertId: "demo_alert_001", assignmentId: assignment.assignmentId, runId: "demo_run_001",
                  stopLabel: "Oak & Pine", createdAt: now.addingTimeInterval(-70),
                  predictedArrivalAt: now.addingTimeInterval(4 * 60),
                  predictionGeneratedAt: now.addingTimeInterval(-70))
    }

    /// One anchor shared by the inbox and run streams, so matching estimates are exact.
    static let certaintyClock = ServerClock(serverNow: .now, receivedAt: .now, isVerified: true, monotonicAt: .now)
    static var certaintyNow: Date { certaintyClock.serverNow }

    static var certaintyAlert: AlertItem {
        AlertItem(alertId: "demo_alert_certainty", assignmentId: assignment.assignmentId, runId: "demo_run_001",
                  stopLabel: stop.label, createdAt: certaintyNow.addingTimeInterval(-2),
                  predictedArrivalAt: certaintyNow.addingTimeInterval(360),
                  predictionGeneratedAt: certaintyNow.addingTimeInterval(-2))
    }

    static func certaintyRun(_ scenario: PreviewScenario) -> TrackedRun {
        let position = position(capturedSecondsAgo: scenario == .alertStale ? 300 : 4, now: certaintyNow)
        let validFor: TimeInterval = switch scenario {
        case .alertExpired: -1
        case .alertExpiring: 10
        case .alertStale: 600
        default: 60
        }
        let eta = RunEta(arrivalAt: certaintyNow.addingTimeInterval(360),
                         generatedAt: certaintyNow.addingTimeInterval(-2),
                         validUntil: certaintyNow.addingTimeInterval(validFor), algorithmVersion: "baseline-v1",
                         sourceEventId: position.eventId)
        let base = run(state: scenario == .alertCompleted ? .completed : .active, position: position,
                       gpsStatus: scenario == .alertNoFix ? .noFix : .valid,
                       contactAt: .some(certaintyNow.addingTimeInterval(-2)), stopStatus: .upcoming, eta: eta)
        return TrackedRun(runId: scenario == .alertNewRun ? "demo_run_002" : base.runId, state: base.state,
                          liveRevision: base.liveRevision, busLabel: base.busLabel,
                          lastDeviceContactAt: base.lastDeviceContactAt, gpsStatus: base.gpsStatus,
                          position: base.position, assignedStop: base.assignedStop, eta: base.eta)
    }

    /// Fictional ended trips and calendar notices, valid until tomorrow so the screen keeps them.
    static func notices(_ scenario: PreviewScenario) -> TripNotices {
        let today = Date.now.formatted(.iso8601.year().month().day())
        let ended = { (state: EndedRun.State, pending: Bool) in
            EndedRun(runId: "demo_run_001", state: state, serviceDate: today,
                     endedAt: Date.now.addingTimeInterval(-25 * 60), replacementPending: pending,
                     validUntil: Date.now.addingTimeInterval(86_400))
        }
        let notice = { (kind: ServiceNotice.Kind, text: String) in
            ServiceNotice(serviceDate: today, kind: kind, notice: text,
                          validUntil: Date.now.addingTimeInterval(86_400))
        }
        switch scenario {
        case .cancelled, .cancelledOffline: return TripNotices(endedRun: ended(.cancelled, false), serviceNotice: nil)
        case .replacementPending, .replacementPendingOffline:
            return TripNotices(endedRun: ended(.cancelled, true), serviceNotice: nil)
        case .completed: return TripNotices(endedRun: ended(.completed, false), serviceNotice: nil)
        case .noService, .noServiceOffline:
            return TripNotices(endedRun: nil, serviceNotice: notice(
                .noService, "No buses today: the school is closed for a teacher workday."))
        case .lateStart, .lateStartOffline:
            return TripNotices(endedRun: nil, serviceNotice: notice(
                .lateStart(minutes: 20), "Buses run 20 minutes late this morning because of fog."))
        default: return .none
        }
    }
}

/// Each screen state the app can show, for previews and `-ITSSBScenario` screenshots.
enum PreviewScenario: String, CaseIterable, Sendable {
    case loading
    case live
    case eta
    case offRoute
    case atStop
    case atStopStale
    case atStopOffline
    case atStopNoFix
    case passed
    case alerts
    case tripUpdates, tripUpdateRetry
    case inboxContext
    case preferenceUncertain, preferenceReconciled, preferenceUnavailable, preferenceLoadFailure, inboxLoadFailure
    case preferenceRefused, preferenceSaving
    case aging
    case stale
    case awaitingPosition
    case gpsUnavailable
    /// A recent position, but the phone has just lost its own connection (I25).
    case offline
    case noActiveRun
    case noActiveRunOffline
    case cancelledOffline
    case replacementPendingOffline
    case noServiceOffline
    case lateStartOffline
    case alertValid
    case alertExpiring
    case alertExpired
    case alertNoFix
    case alertOffline
    case alertStale
    case alertNewRun
    case alertCompleted
    case alertUnverified

    /// Staff cancelled today's trip (I27); with a replacement bus sent but not started.
    case cancelled
    case replacementPending
    case completed
    /// Today's service-calendar notice, before any trip runs.
    case noService
    case lateStart
    /// A guardian with two linked students: one riding, one with no trip (I10).
    case guardians
    case guardiansCancelled
    case guardiansReplacementPending
    case guardiansCompleted
    case guardiansNoService
    case guardiansLateStart
    case guardiansNoFix
    case guardiansOffline
    case guardiansExpiring
    case guardiansEta
    case oneChildTrips, sameNameChildren, legacyTrips
    case accessUnavailable
    case accessDenied
    case sessionExpired
    case failed

    var isPreferenceRecovery: Bool { rawValue.hasPrefix("preference") || self == .inboxLoadFailure }

    var isGuardianOverview: Bool { rawValue.hasPrefix("guardians") }

    var isAlertCertainty: Bool { rawValue.hasPrefix("alert") && self != .alerts }

    var isDisconnected: Bool {
        switch self {
        case .offline, .atStopOffline, .noActiveRunOffline, .cancelledOffline,
             .replacementPendingOffline, .noServiceOffline, .lateStartOffline, .alertOffline, .guardiansOffline: true
        default: false
        }
    }
}

/// A `LiveRunSource` that replays one scenario. Times are relative to when the
/// stream starts, so the age keeps advancing on screen.
struct PreviewLiveRunSource: LiveRunSource {
    var scenario: PreviewScenario = .live

    func connection() -> AsyncStream<Bool> {
        let scenario = scenario
        return AsyncStream { continuation in
            continuation.yield(true)
            if scenario.isDisconnected { continuation.yield(false) }
        }
    }

    func assignments() -> AsyncThrowingStream<AssignmentsSnapshot, Error> {
        let scenario = scenario
        return Self.stream { continuation in
            switch scenario {
            case .accessUnavailable: continuation.yield(.ready([]))
            case .accessDenied: continuation.yield(.accessUnavailable(.notPermitted))
            case .sessionExpired: continuation.yield(.accessUnavailable(.unauthenticated))
            case _ where scenario.contextAssignments != nil:
                continuation.yield(.ready(scenario.contextAssignments ?? []))
            case _ where scenario.isGuardianOverview:
                continuation.yield(.ready(PreviewFixtures.guardianAssignments))
            default: continuation.yield(.ready([PreviewFixtures.assignment]))
            }
        }
    }

    func run(assignmentId: String) -> AsyncThrowingStream<RunSnapshot, Error> {
        if let stream = guardianOverviewRun(assignmentId: assignmentId) { return stream }
        if scenario.isAlertCertainty {
            return Self.stream { continuation in
                var clock = PreviewFixtures.certaintyClock
                if scenario == .alertUnverified {
                    clock.isVerified = false
                    clock.monotonicAt = nil
                }
                continuation.yield(.ready(assignmentId: assignmentId,
                                          routeVersionId: PreviewFixtures.route.routeVersionId,
                                          run: PreviewFixtures.certaintyRun(scenario), clock: clock, notices: .none))
            }
        }
        if scenario == .offRoute { return offRouteRun(assignmentId: assignmentId) }
        return standardRun(assignmentId: assignmentId)
    }

    private func offRouteRun(assignmentId: String) -> AsyncThrowingStream<RunSnapshot, Error> {
        Self.stream { continuation in
            let captured = Date.now.addingTimeInterval(-4)
            let position = LivePosition(eventId: "fictional-off-route", latitude: 34.20, longitude: -84.10,
                                        speedMps: nil, headingDegrees: nil, horizontalAccuracyM: nil,
                                        capturedAt: captured, receivedAt: captured)
            continuation.yield(.ready(assignmentId: assignmentId,
                                      routeVersionId: PreviewFixtures.route.routeVersionId,
                                      run: PreviewFixtures.run(position: position), clock: .deviceOnly, notices: .none))
        }
    }

    private func standardRun(assignmentId: String) -> AsyncThrowingStream<RunSnapshot, Error> {
        let scenario = scenario
        return Self.stream { continuation in
            let routeVersionId = PreviewFixtures.route.routeVersionId
            let ready = { (run: TrackedRun) in
                continuation.yield(.ready(assignmentId: assignmentId, routeVersionId: routeVersionId,
                                          run: run, clock: .deviceOnly, notices: .none))
            }
            switch scenario {
            // The second guardian student has no trip; it must come before `.guardians` below.
            case .noActiveRun, .noActiveRunOffline, .cancelled, .cancelledOffline,
                 .replacementPending, .replacementPendingOffline, .completed,
                 .noService, .noServiceOffline, .lateStart, .lateStartOffline,
                 .guardians where assignmentId == PreviewFixtures.guardianAssignments[1].assignmentId:
                continuation.yield(.noActiveRun(assignmentId: assignmentId, routeVersionId: routeVersionId,
                                                clock: .deviceOnly, notices: PreviewFixtures.notices(scenario)))
            case .live, .offline, .guardians, .oneChildTrips, .sameNameChildren, .legacyTrips,
                 .inboxContext, .tripUpdates, .tripUpdateRetry:
                ready(PreviewFixtures.run(position: PreviewFixtures.position(capturedSecondsAgo: 4)))
            case .eta, .alerts:
                let position = PreviewFixtures.position(capturedSecondsAgo: 4)
                ready(PreviewFixtures.run(position: position, stopStatus: .upcoming,
                                          eta: PreviewFixtures.eta(for: position)))
            case .atStop, .atStopStale, .atStopOffline, .atStopNoFix, .passed:
                ready(PreviewFixtures.run(
                    position: PreviewFixtures.position(capturedSecondsAgo: scenario == .atStopStale ? 300 : 4),
                    gpsStatus: scenario == .atStopNoFix ? .noFix : .valid,
                    stopStatus: scenario == .passed ? .passed : .atStop))
            case .aging: ready(PreviewFixtures.run(position: PreviewFixtures.position(capturedSecondsAgo: 50)))
            case .stale: ready(PreviewFixtures.run(position: PreviewFixtures.position(capturedSecondsAgo: 300),
                                                   gpsStatus: nil))
            case .awaitingPosition: ready(PreviewFixtures.run(position: nil, gpsStatus: nil))
            case .gpsUnavailable: ready(PreviewFixtures.run(position: PreviewFixtures.position(capturedSecondsAgo: 20),
                                                            gpsStatus: .noFix))
            case .failed:
                continuation.finish(throwing: TrackingError.transport)
            default: break
            }
        }
    }

    func route(assignmentId: String) -> AsyncThrowingStream<RouteSnapshot, Error> {
        let scenario = scenario
        return Self.stream { continuation in
            if let assignment = scenario.contextAssignments?.first(where: { $0.assignmentId == assignmentId }) {
                var stop = PreviewFixtures.stop
                if scenario == .legacyTrips { stop.instructions = nil }
                continuation.yield(.ready(RouteGeometry(
                    assignmentId: assignmentId, routeVersionId: PreviewFixtures.route.routeVersionId,
                    routeLabel: assignment.routeLabel, path: PreviewFixtures.route.path,
                    assignedStop: stop)))
                return
            }
            if scenario != .loading { continuation.yield(.ready(PreviewFixtures.route)) }
        }
    }

    /// A subscription that stays open after its initial values, like a live query.
    private static func stream<T>(
        _ body: (AsyncThrowingStream<T, Error>.Continuation) -> Void
    ) -> AsyncThrowingStream<T, Error> {
        let (stream, continuation) = AsyncThrowingStream<T, Error>.makeStream()
        body(continuation)
        return stream
    }
}

/// A `NotificationSource` for previews and screenshots. Saves are echoed, never sent anywhere.
struct PreviewNotificationSource: NotificationSource {
    var scenario: PreviewScenario = .live

    func alerts() -> AsyncThrowingStream<[AlertItem]?, Error> {
        #if DEBUG
        if scenario == .inboxContext {
            return AsyncThrowingStream { $0.yield(AlertInboxFixtures.alerts) }
        }
        #endif
        let items = scenario.isAlertCertainty ? [PreviewFixtures.certaintyAlert]
            : scenario == .alerts || scenario == .eta ? [PreviewFixtures.alert()] : []
        return AsyncThrowingStream { continuation in continuation.yield(items) }
    }

    func preference(assignmentId: String) -> AsyncThrowingStream<NotificationPreference?, Error> {
        let enabled = scenario == .alerts || scenario == .eta
        return AsyncThrowingStream { continuation in
            continuation.yield(NotificationPreference(assignmentId: assignmentId, approachingEnabled: enabled,
                                                      approachingMinutes: 5, updatedAt: nil))
        }
    }

    func savePreference(requestId: String, assignmentId: String, enabled: Bool, minutes: Int)
        async throws -> NotificationPreference {
        NotificationPreference(assignmentId: assignmentId, approachingEnabled: enabled, approachingMinutes: minutes,
                               updatedAt: Date())
    }

    func registerDevice(installationId: String, token: String?, environment: PushEnvironment,
                        permission: PushPermission) async throws -> Bool { false }
}
