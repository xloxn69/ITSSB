import ITSSBDesignSystem
import SwiftUI

// Track is split in two (docs/18 §Layout): the map fills the screen behind
// everything, and the trip's status lives in the Track tab of the bottom sheet.
// Both read one `TrackViewModel`, owned by the signed-in shell, so the bus keeps
// aging truthfully on the map while another tab is open.
//
// I09/I12 tracking and its honest alternatives: I25 stale, I26 GPS
// unavailable, I27 no active trip, I28 session or access unavailable.

/// The map behind the sheet. It never shows a bus without a believable
/// position, and shows no route at all while loading or without access.
struct TrackMap: View {
    let model: TrackViewModel
    var isPreview = false
    var bottomMapInset: CGFloat = 0
    var controlsCovered = false

    var body: some View {
        switch model.state {
        case let .tracking(context, run, clock):
            // Re-derive every second: age advances and stale arrives with no new update.
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                let presentation = LivePresentation.make(run: run, clock: clock, now: timeline.date)
                    .whileDisconnected(model.connectionLost)
                BusMapView(route: context.route, stop: run.assignedStop,
                           bus: presentation.showsMarker ? run.position : nil,
                           busLabel: run.busLabel, busTone: presentation.markerTone,
                           busAge: run.position?.age(at: timeline.date, clock: clock),
                           framesApprovedPath: isPreview, isPreview: isPreview,
                           bottomMapInset: bottomMapInset, controlsCovered: controlsCovered)
            }
        case let .noActiveRun(context, _):
            if let route = context.route {
                // The approved route and stop stay useful; there is no bus marker.
                BusMapView(route: route, stop: route.assignedStop, bus: nil,
                           framesApprovedPath: isPreview, isPreview: isPreview,
                           bottomMapInset: bottomMapInset, controlsCovered: controlsCovered)
            } else {
                AppColors.background
            }
        case .loading, .noApprovedTrips, .accessUnavailable, .sessionExpired, .failed:
            AppColors.background
        }
    }
}

/// The Track tab of the sheet: the selected student's trip, or the I10
/// dashboard for a guardian with two or more students.
struct TrackView: View {
    let model: TrackViewModel
    let source: any LiveRunSource
    @Binding var showsDashboard: Bool
    @Binding var showsTripChoices: Bool
    /// For the student's own check-in from the trip (I12, I16). Nil hides it.
    let enrollment: (any EnrollmentSource)?
    let onSignIn: () -> Void
    var onSetup: ((FamilyScreen) -> Void)?
    var onExpandSheet: () -> Void = {}
    var isActive = true
    @State private var checkingIn = false
    @State private var receiptDestination: ReceiptDestination?
    @Environment(\.sheetCollapsedHeight) private var reportCollapsedHeight
    @State private var headerBottom: CGFloat = 0
    @State private var topInset: CGFloat = 0
    /// The tab bar's space below this tab. A lowered sheet floats over the home indicator and
    /// reports less, so the largest value seen is kept and the sheet never shrinks under its header.
    @State private var tabBarSpace: CGFloat = 0
    @Environment(\.sheetNavigationHeight) private var navigationHeight

    var body: some View {
        Group {
            if showsTripChoices, !model.assignments.isEmpty {
                ApprovedTripChoicesView(assignments: model.assignments) { id in
                    guard model.assignments.contains(where: { $0.assignmentId == id }) else { return }
                    model.select(assignmentId: id)
                    showsTripChoices = false
                    showsDashboard = false
                }
            } else if showsDashboard, model.dashboardAvailable {
                GuardianDashboardView(source: source, assignments: model.assignments,
                                      mapAssignmentId: model.state.displayedMapAssignmentId,
                                      onExpand: onExpandSheet, familyRecords: guardianRecords) { id in
                    model.select(assignmentId: id)
                    showsDashboard = false
                }
            } else {
                content
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .coordinateSpace(name: SheetHeaderSpace.name)
        // The smallest sheet shows the tab bar and, above it, the header with sheetInset below it.
        .onGeometryChange(for: EdgeInsets.self) { $0.safeAreaInsets } action: {
            topInset = $0.top
            tabBarSpace = max(tabBarSpace, $0.bottom)
            report()
        }
        .onChange(of: navigationHeight) { report() }
        .environment(\.sheetHeaderBottom) { bottom in headerBottom = bottom; report() }
        .sheet(item: $receiptDestination) { destination in
            if let source = enrollment as? any FamilyReceiptSource {
                NavigationStack {
                    FamilyReceiptHistory(assignment: destination.assignment, source: source,
                                         connectionLost: model.connectionLost, readRevision: model.receiptReadRevision)
                        .toolbar { Button("Done") { receiptDestination = nil } }
                }
            }
        }
        .onChange(of: model.assignments.map(\.assignmentId)) { _, ids in
            if let destination = receiptDestination, !ids.contains(destination.id) { receiptDestination = nil }
        }
        .onChange(of: isActive) { _, active in
            if !active { receiptDestination = nil }
        }
    }

    private var guardianRecords: GuardianReceiptConfiguration? {
        guard let source = enrollment as? any FamilyReceiptSource else { return nil }
        return GuardianReceiptConfiguration(source: source, isActive: isActive,
                                            connectionLost: model.connectionLost,
                                            readRevision: model.receiptReadRevision, onHistory: showReceiptHistory)
    }

    private struct ReceiptDestination: Identifiable {
        let assignment: AssignmentSummary
        var id: String { assignment.assignmentId }
    }

    private func showReceiptHistory(_ assignment: AssignmentSummary) {
        receiptDestination = ReceiptDestination(assignment: assignment)
    }

    private func report() {
        guard headerBottom > 0 else { return }
        reportCollapsedHeight(topInset + headerBottom + AppSpacing.sheetInset + max(tabBarSpace, navigationHeight))
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            SheetMessage {
                ProgressView("Finding your bus…")
                    .font(AppFonts.body)
                    .foregroundStyle(AppColors.textSecondary)
                    .tint(AppColors.textSecondary)
            }
        case let .tracking(context, run, clock):
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                let presentation = LivePresentation.make(run: run, clock: clock, now: timeline.date)
                    .whileDisconnected(model.connectionLost)
                TripSheet(
                    model: model, context: context, picker: picker,
                    copy: StatusCopy.make(presentation, run: run, clock: clock, now: timeline.date,
                                          connectionLost: model.connectionLost),
                    stopLabel: run.assignedStop.label,
                    eta: model.connectionLost ? nil
                        : EtaPresentation.make(run: run, clock: clock, now: timeline.date),
                    progress: StopProgressPresentation.make(run, presentation: presentation),
                    notice: context.notices.current(at: clock.ageClock(at: timeline.date)).serviceNotice,
                    delay: ReportedDelayPresentation.line(run: run, clock: clock, now: timeline.date),
                    receiptSource: enrollment as? any FamilyReceiptSource, receiptRunId: run.runId,
                    receiptsAreActive: isActive, connectionLost: model.connectionLost,
                    receiptReadRevision: model.receiptReadRevision, onReceiptHistory: showReceiptHistory,
                    checkIn: enrollment == nil ? .none
                        : CheckInEntry.make(relationship: context.assignment.relationship, run: run,
                                            presentation: presentation),
                    onCheckIn: { checkingIn = true })
            }
            .sheet(isPresented: $checkingIn) {
                if let enrollment {
                    NavigationStack {
                        CheckInView(model: CheckInViewModel(
                            source: enrollment,
                            assignment: OwnAssignment(context.assignment, in: picker.assignments)))
                        .toolbar { Button("Done") { checkingIn = false } }
                    }
                }
            }
        case let .noActiveRun(context, clock):
            // Online facts expire with their day; disconnected facts stay clearly historical.
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                let notices = model.connectionLost ? context.notices
                    : context.notices.current(at: clock.ageClock(at: timeline.date))
                TripSheet(model: model, context: context, picker: picker,
                          copy: StatusCopy.noTrip(notices, connectionLost: model.connectionLost,
                                                  receivedAt: context.receivedAt),
                          stopLabel: context.assignment.stopLabel,
                          // The notice is the title when nothing ended; otherwise it sits below.
                          notice: notices.endedRun == nil ? nil : notices.serviceNotice,
                          noticeIsHistorical: model.connectionLost,
                          receiptSource: enrollment as? any FamilyReceiptSource,
                          receiptsAreActive: isActive, connectionLost: model.connectionLost,
                          receiptReadRevision: model.receiptReadRevision, onReceiptHistory: showReceiptHistory)
            }
        case .noApprovedTrips:
            if let enrollment, let onSetup {
                FamilyAccessView(model: RequestsViewModel(source: enrollment), onOpen: onSetup,
                                 onReload: { model.retry() }, onSignIn: onSignIn,
                                 connectionLost: model.connectionLost)
            } else {
                SheetMessage {
                    EmptyStateView("No approved trips", symbol: AppSymbols.noAccess,
                                   detail: "Your school needs to approve a route or guardian link "
                                    + "before tracking starts.",
                                   action: ("Reload approved trips", { model.retry() }))
                }
            }
        case .accessUnavailable:
            SheetMessage { TrackAccessUnavailableView(model: model, onOpen: enrollment == nil ? nil : onSetup) }
        case .sessionExpired:
            SheetMessage {
                EmptyStateView("You're signed out", symbol: AppSymbols.signedOut,
                               detail: "Your session ended, so bus information is hidden. Sign in again to continue.",
                               action: ("Sign in again", onSignIn))
            }
        case .failed(let text):
            SheetMessage {
                EmptyStateView("Couldn't load your bus", symbol: AppSymbols.failed, detail: text,
                               tint: AppColors.statusOffline, action: ("Try again", { model.retry() }))
            }
        }
    }

    /// Student switcher for guardians with more than one linked student.
    private var picker: AssignmentPicker {
        AssignmentPicker(assignments: model.assignments, selected: model.selectedAssignmentId,
                         onShowAll: { showsDashboard = true },
                         onSelect: { model.select(assignmentId: $0) })
    }
}

/// Empty/error content balances the expanded sheet and scrolls when it outgrows the available height.
private struct SheetMessage<Content: View>: View {
    @ViewBuilder let content: Content
    @Environment(\.sheetIsCollapsed) private var collapsed

    var body: some View {
        GeometryReader { space in
            ScrollView {
                content
                    .frame(maxWidth: .infinity)
                    .padding(.top, AppSpacing.sheetInset)
                    .sheetHeader()
                    .frame(minHeight: space.size.height, alignment: collapsed ? .top : .center)
            }
            .accessibilityIdentifier("track-state-message")
            .scrollBounceBehavior(.basedOnSize)
        }
    }
}

// MARK: Previews (one per state, fictional data)

#if DEBUG
@MainActor
private func trackPreview(_ scenario: PreviewScenario) -> some View {
    AppRootView(session: SessionStore(auth: PreviewAuthSession()), source: PreviewLiveRunSource(scenario: scenario),
                notifications: PreviewNotificationSource(scenario: scenario), enrollment: PreviewEnrollmentSource())
}

#Preview("Live") { trackPreview(.live) }
#Preview("ETA") { trackPreview(.eta) }
#Preview("At stop") { trackPreview(.atStop) }
#Preview("Aging") { trackPreview(.aging) }
#Preview("Stale") { trackPreview(.stale) }
#Preview("Awaiting position") { trackPreview(.awaitingPosition) }
#Preview("GPS unavailable") { trackPreview(.gpsUnavailable) }
#Preview("No active run") { trackPreview(.noActiveRun) }
#Preview("Cancelled") { trackPreview(.cancelled) }
#Preview("Completed") { trackPreview(.completed) }
#Preview("Loading") { trackPreview(.loading) }
#Preview("Access unavailable") { trackPreview(.accessUnavailable) }
#Preview("Session expired") { trackPreview(.sessionExpired) }
#Preview("Failed") { trackPreview(.failed) }
#endif
#Preview("Sign-in not set up") { SignInNotConfiguredView() }
