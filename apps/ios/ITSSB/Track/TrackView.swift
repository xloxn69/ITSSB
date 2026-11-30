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
                           busAge: run.position?.age(at: timeline.date, clock: clock))
            }
        case let .noActiveRun(context, _):
            if let route = context.route {
                // The approved route and stop stay useful; there is no bus marker.
                BusMapView(route: route, stop: route.assignedStop, bus: nil)
            } else {
                AppColors.background
            }
        case .loading, .accessUnavailable, .sessionExpired, .failed:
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
    @State private var checkingIn = false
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
                GuardianDashboardView(source: source, assignments: model.assignments) { id in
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
                    context: context, picker: picker,
                    copy: StatusCopy.make(presentation, run: run, clock: clock, now: timeline.date,
                                          connectionLost: model.connectionLost),
                    stopLabel: run.assignedStop.label,
                    eta: model.connectionLost ? nil
                        : EtaPresentation.make(run: run, clock: clock, now: timeline.date),
                    progress: EtaPresentation.stopProgress(run, presentation: presentation),
                    notice: context.notices.current(at: clock.ageClock(at: timeline.date)).serviceNotice,
                    delay: ReportedDelayPresentation.line(run: run, clock: clock, now: timeline.date),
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
                            assignment: OwnAssignment(id: context.assignment.assignmentId,
                                                      routeLabel: context.assignment.routeLabel)))
                        .toolbar { Button("Done") { checkingIn = false } }
                    }
                }
            }
        case let .noActiveRun(context, clock):
            // Online facts expire with their day; disconnected facts stay clearly historical.
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                let notices = model.connectionLost ? context.notices
                    : context.notices.current(at: clock.ageClock(at: timeline.date))
                TripSheet(context: context, picker: picker,
                          copy: StatusCopy.noTrip(notices, connectionLost: model.connectionLost,
                                                  receivedAt: context.receivedAt),
                          stopLabel: context.assignment.stopLabel,
                          // The notice is the title when nothing ended; otherwise it sits below.
                          notice: notices.endedRun == nil ? nil : notices.serviceNotice,
                          noticeIsHistorical: model.connectionLost)
            }
        case .accessUnavailable:
            SheetMessage {
                EmptyStateView(model.requestedTripUnavailable
                               ? "Trip no longer available" : "Tracking not available",
                               symbol: AppSymbols.noAccess,
                               detail: model.requestedTripUnavailable
                                   ? "This trip is no longer available for your account. "
                                     + "Choose your current approved trips."
                                   : "This account isn't linked to an approved route, or that access was removed. "
                                   + "Your school can approve or restore it.",
                               action: (model.requestedTripUnavailable
                                        ? "Show my current trips" : "Reload approved trips",
                                        { model.retry() }))
            }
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

/// A state with no trip to show: its message at the top of the sheet, scrolling if it outgrows it.
private struct SheetMessage<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        ScrollView {
            content
                .frame(maxWidth: .infinity)
                .padding(.top, AppSpacing.sheetInset)
                .sheetHeader()
        }
        .scrollBounceBehavior(.basedOnSize)
    }
}

/// The trip in the sheet. The header (who, the status, and its age) is what the
/// smallest sheet shows, so the age stays visible however far the sheet is lowered.
private struct TripSheet: View {
    let context: TrackContext
    let picker: AssignmentPicker
    let copy: StatusCopy
    let stopLabel: String
    var eta: EtaPresentation?
    var progress: String?
    /// Today's service-calendar notice from the school, when it isn't the title.
    var notice: ServiceNotice?
    var noticeIsHistorical = false
    var delay: String?
    var checkIn: CheckInEntry = .none
    var onCheckIn: () -> Void = {}
    @Environment(\.sheetIsCollapsed) private var collapsed
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.lg) {
                StatusHeader(context: context, picker: picker, copy: copy, eta: eta)
                    .sheetHeader()
                Group {
                    CheckInButton(entry: checkIn, action: onCheckIn)
                    details
                }
                .opacity(collapsed ? 0 : 1)
                .accessibilityHidden(collapsed)
            }
            .padding(.horizontal, AppSpacing.screen)
            .padding(.bottom, AppSpacing.xl)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            SheetTile {
                Text(copy.detail)
                    .font(AppFonts.callout)
                    .foregroundStyle(AppColors.textPrimary)
                if let progress {
                    Text(progress)
                        .font(AppFonts.callout.weight(.semibold))
                        .foregroundStyle(AppColors.textPrimary)
                }
                if let delay {
                    Text(delay)
                        .font(AppFonts.callout)
                        .foregroundStyle(AppColors.textPrimary)
                }
            }
            if let notice {
                SheetTile(symbol: AppSymbols.notice,
                          label: noticeIsHistorical ? "Last school notice" : "From your school") {
                    Text(noticeIsHistorical ? "Notice for \(notice.serviceDate)" : StatusCopy.noticeTitle(notice))
                        .font(AppFonts.headline)
                        .foregroundStyle(AppColors.textPrimary)
                    Text(notice.notice)
                        .font(AppFonts.callout)
                        .foregroundStyle(AppColors.textSecondary)
                }
            }
            SheetTile(symbol: AppSymbols.stop, label: "Your stop") {
                Text(stopLabel)
                    .font(AppFonts.headline)
                    .foregroundStyle(AppColors.textPrimary)
            }
        }
    }
}

/// Arrival leads only while the estimate is valid; every status keeps its age beside it.
private struct StatusHeader: View {
    let context: TrackContext
    let picker: AssignmentPicker
    let copy: StatusCopy
    var eta: EtaPresentation?

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            HStack(alignment: .top, spacing: AppSpacing.sm) {
                VStack(alignment: .leading, spacing: AppSpacing.xs) {
                    Text("\(ChildTrips.label(for: context.assignment, in: picker.assignments))"
                         + " · \(context.assignment.directionTitle)"
                         + " · \(context.assignment.routeLabel)")
                        .font(AppFonts.footnote)
                        .foregroundStyle(AppColors.textSecondary)
                    Label(copy.tone == .fresh ? "Live location" : copy.title, systemImage: copy.systemImage)
                        .font(AppFonts.subheadline.weight(.semibold))
                        .foregroundStyle(copy.tone.color)
                    if let age = copy.age {
                        Text(age)
                            .font(AppFonts.age)
                            .foregroundStyle(copy.tone.color)
                    }
                }
                Spacer(minLength: 0)
                if picker.assignments.count > 1 { picker }
            }
            if let eta {
                Text(eta.headline)
                    .font(AppFonts.arrival)
                    .foregroundStyle(AppColors.textPrimary)
                Text("Estimated arrival · around \(eta.arrivalText)")
                    .font(AppFonts.callout)
                    .foregroundStyle(AppColors.textSecondary)
                Text("\(eta.madeText). Estimates can change.")
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            } else if copy.tone == .fresh || copy.tone == .aging {
                Text("Arrival estimate unavailable")
                    .font(AppFonts.statusTitle)
                    .foregroundStyle(AppColors.textPrimary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, AppSpacing.sheetInset)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("tracking-assignment-\(context.assignment.assignmentId)")
    }
}

/// A rounded block of related facts in the sheet, with an optional symbol and label.
private struct SheetTile<Content: View>: View {
    var symbol: String?
    var label: String?
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            if let label, let symbol {
                Label(label, systemImage: symbol)
                    .font(AppFonts.footnote.weight(.semibold))
                    .foregroundStyle(AppColors.textSecondary)
                    .padding(.bottom, AppSpacing.xxs)
            }
            content
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(AppSpacing.lg)
        // Muted, so a tile stands apart from the sheet it sits on (text stays AA on surfaceMuted).
        .background(AppColors.surfaceMuted, in: .rect(cornerRadius: AppRadius.card, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// I12/I16: the student's own check-in, from the trip. Emphasized at the stop.
private struct CheckInButton: View {
    let entry: CheckInEntry
    let action: () -> Void

    var body: some View {
        switch entry {
        case .none:
            EmptyView()
        case .available:
            Button(action: action) { Label("Check in", systemImage: AppSymbols.checkIn) }
                .buttonStyle(.secondary)
        case .atStop:
            Button(action: action) { Label("Bus reported near your stop. Check in", systemImage: AppSymbols.checkIn) }
                .buttonStyle(.primary)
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
