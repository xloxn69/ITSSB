import Foundation

extension PreviewLiveRunSource {
    /// Fictional two-child overview scenarios using the same run fixtures as detail.
    func guardianOverviewRun(assignmentId: String) -> AsyncThrowingStream<RunSnapshot, Error>? {
        guard scenario.isGuardianOverview, scenario != .guardians else { return nil }
        if assignmentId == PreviewFixtures.guardianAssignments[1].assignmentId {
            return PreviewLiveRunSource(scenario: .noActiveRun).run(assignmentId: assignmentId)
        }
        if scenario == .guardiansExpiring {
            let notices = TripNotices(endedRun: nil, serviceNotice: ServiceNotice(
                serviceDate: Date.now.formatted(.iso8601.year().month().day()), kind: .noService,
                notice: "Fictional notice expires while this overview remains open.",
                validUntil: Date.now.addingTimeInterval(15)))
            return AsyncThrowingStream { continuation in
                continuation.yield(.noActiveRun(assignmentId: assignmentId,
                                                routeVersionId: PreviewFixtures.route.routeVersionId,
                                                clock: .deviceOnly, notices: notices))
            }
        }
        return PreviewLiveRunSource(scenario: guardianDetailScenario).run(assignmentId: assignmentId)
    }

    private var guardianDetailScenario: PreviewScenario {
        switch scenario {
        case .guardiansCancelled: .cancelled
        case .guardiansReplacementPending: .replacementPending
        case .guardiansCompleted: .completed
        case .guardiansNoService: .noService
        case .guardiansLateStart: .lateStart
        case .guardiansNoFix: .atStopNoFix
        case .guardiansOffline: .replacementPendingOffline
        case .guardiansEta: .eta
        default: .noActiveRun
        }
    }
}
