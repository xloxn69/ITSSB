import ITSSBDesignSystem
import SwiftUI

/// I09/I12 tracking and its honest alternatives: I25 stale, I26 GPS
/// unavailable, I27 no active trip, I28 session or access unavailable.
struct TrackView: View {
    @State private var model: TrackViewModel
    /// From a tapped notification. Selected only if it is one of this person's assignments.
    let openAssignmentId: String?
    /// Called once the requested assignment has been handed to the model.
    var onOpened: () -> Void = {}
    let onSignIn: () -> Void
    @Environment(\.scenePhase) private var scenePhase
    @State private var foreground = ForegroundRefresh()
    /// For the student's own check-in from the trip (I12, I16). Nil hides it.
    let enrollment: (any EnrollmentSource)?
    private let source: any LiveRunSource
    /// I10: a guardian with two or more students starts on the dashboard.
    @State private var showsDashboard = true
    @State private var checkingIn = false

    init(source: any LiveRunSource, enrollment: (any EnrollmentSource)? = nil, openAssignmentId: String? = nil,
         onOpened: @escaping () -> Void = {}, onSignIn: @escaping () -> Void = {}) {
        _model = State(initialValue: TrackViewModel(source: source))
        self.source = source
        self.enrollment = enrollment
        self.openAssignmentId = openAssignmentId
        self.onOpened = onOpened
        self.onSignIn = onSignIn
    }

    var body: some View {
        Group {
            if showsDashboard, model.dashboardAvailable {
                GuardianDashboardView(source: source, assignments: model.assignments) { id in
                    model.select(assignmentId: id)
                    showsDashboard = false
                }
            } else {
                content
            }
        }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(AppColors.background)
            .onAppear { model.start() }
            .onDisappear { model.stop() }
            .onChange(of: scenePhase) { _, phase in
                if foreground.shouldRefresh(on: phase) { Task { await model.resumeFromBackground() } }
            }
            // Also runs on first appearance, so a tap that cold-launched the app is kept.
            .task(id: openAssignmentId) {
                guard let id = openAssignmentId else { return }
                showsDashboard = false
                model.open(assignmentId: id)
                onOpened()
            }
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            ProgressView("Finding your bus…")
                .font(AppFonts.body)
                .foregroundStyle(AppColors.textSecondary)
                .tint(AppColors.textSecondary)
        case let .tracking(context, run, clock):
            TrackingScreen(context: context, run: run, clock: clock, picker: picker,
                           connectionLost: model.connectionLost,
                           checkIn: enrollment == nil ? .none
                               : CheckInEntry.make(relationship: context.assignment.relationship, run: run),
                           onCheckIn: { checkingIn = true })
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
            NoActiveRunScreen(context: context, clock: clock, picker: picker)
        case .accessUnavailable:
            FitOrScroll {
                EmptyStateView("Tracking not available", symbol: AppSymbols.noAccess,
                               detail: "This account isn't linked to an approved route, or that access was removed. "
                                   + "Your school can approve or restore it.")
            }
        case .sessionExpired:
            FitOrScroll {
                EmptyStateView("You're signed out", symbol: AppSymbols.signedOut,
                               detail: "Your session ended, so bus information is hidden. Sign in again to continue.",
                               action: ("Sign in again", onSignIn))
            }
        case .failed(let text):
            FitOrScroll {
                EmptyStateView("Couldn't load your bus", symbol: AppSymbols.failed, detail: text,
                               tint: AppColors.statusOffline, action: ("Try again", { model.retry() }))
            }
        }
    }

    /// Student switcher for guardians with more than one linked student.
    private var picker: AssignmentPicker {
        AssignmentPicker(assignments: model.assignments, selected: model.selectedAssignmentId,
                         onShowAll: { showsDashboard = true }) {
            model.select(assignmentId: $0)
        }
    }
}

// MARK: Screens

private struct TrackingScreen: View {
    let context: TrackContext
    let run: TrackedRun
    let clock: ServerClock
    let picker: AssignmentPicker
    let connectionLost: Bool
    var checkIn: CheckInEntry = .none
    var onCheckIn: () -> Void = {}

    var body: some View {
        // Re-derive every second: age advances and stale arrives with no new update.
        GeometryReader { screen in
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                let presentation = LivePresentation.make(run: run, clock: clock, now: timeline.date)
                    .whileDisconnected(connectionLost)
                BusMapView(route: context.route, stop: run.assignedStop,
                           bus: presentation.showsMarker ? run.position : nil,
                           busLabel: run.busLabel, busTone: presentation.markerTone,
                           busAge: run.position?.age(at: timeline.date, clock: clock))
                    .safeAreaInset(edge: .top) { TripHeader(context: context, picker: picker) }
                    .safeAreaInset(edge: .bottom) {
                        StatusPanel(maxHeight: screen.size.height * 0.55) {
                            CheckInButton(entry: checkIn, action: onCheckIn)
                            TripStatusCard(copy: StatusCopy.make(presentation, run: run, clock: clock,
                                                                 now: timeline.date, connectionLost: connectionLost),
                                           stopLabel: run.assignedStop.label,
                                           eta: EtaPresentation.make(run: run, clock: clock, now: timeline.date),
                                           progress: EtaPresentation.stopProgress(run),
                                           notice: context.notices.current(at: clock.ageClock(at: timeline.date))
                                               .serviceNotice,
                                           delay: ReportedDelayPresentation.line(run: run, clock: clock,
                                                                                 now: timeline.date))
                        }
                    }
            }
        }
    }
}

/// I19/I27: today's cancelled or completed trip, a calendar notice, or no
/// trip. There is never a bus marker.
private struct NoActiveRunScreen: View {
    let context: TrackContext
    let clock: ServerClock
    let picker: AssignmentPicker

    var body: some View {
        GeometryReader { screen in
            Group {
                if let route = context.route {
                    // The approved route and stop stay useful; there is no bus marker.
                    BusMapView(route: route, stop: route.assignedStop, bus: nil)
                } else {
                    AppColors.background
                }
            }
            .safeAreaInset(edge: .top) { TripHeader(context: context, picker: picker) }
            .safeAreaInset(edge: .bottom) {
                // Re-derived so yesterday's status leaves the screen when its day ends.
                TimelineView(.periodic(from: .now, by: 1)) { timeline in
                    let notices = context.notices.current(at: clock.ageClock(at: timeline.date))
                    StatusPanel(maxHeight: screen.size.height * 0.55) {
                        TripStatusCard(copy: StatusCopy.noTrip(notices), stopLabel: context.assignment.stopLabel,
                                       // The notice is the title when nothing ended; otherwise it sits below.
                                       notice: notices.endedRun == nil ? nil : notices.serviceNotice)
                    }
                }
            }
        }
    }
}

// MARK: Pieces

/// Keeps the selected student visible so a map is never shown under the wrong name.
private struct TripHeader: View {
    let context: TrackContext
    let picker: AssignmentPicker

    var body: some View {
        HStack(spacing: AppSpacing.md) {
            VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                Text(context.assignment.studentDisplayName)
                    .font(AppFonts.headline)
                    .foregroundStyle(AppColors.textPrimary)
                Text(context.assignment.routeLabel)
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            }
            Spacer()
            if picker.assignments.count > 1 { picker }
        }
        .floatingCardStyle()
        .padding(.horizontal, AppSpacing.screen)
        .accessibilityElement(children: .combine)
    }
}

/// The bottom of the tracking screen. At accessibility text sizes the card can
/// outgrow the screen: then it scrolls inside at most 55% of the height, so
/// some map and the age always stay visible.
private struct StatusPanel<Content: View>: View {
    /// 55% of the screen's height, measured by the screen (a reader here would take the whole height).
    let maxHeight: CGFloat
    @ViewBuilder let content: Content

    var body: some View {
        ViewThatFits(in: .vertical) {
            VStack(spacing: 0) { content }
            ScrollView { VStack(spacing: 0) { content } }
                .scrollBounceBehavior(.basedOnSize)
        }
        .frame(maxHeight: maxHeight)
    }
}

struct AssignmentPicker: View {
    let assignments: [AssignmentSummary]
    let selected: String?
    /// Opens the I10 dashboard, when there is one.
    var onShowAll: (() -> Void)?
    let onSelect: (String) -> Void

    var body: some View {
        Menu {
            if let onShowAll {
                Button("All students", systemImage: "list.bullet", action: onShowAll)
            }
            ForEach(assignments) { item in
                Button(item.studentDisplayName) { onSelect(item.assignmentId) }
                    .disabled(item.assignmentId == selected)
            }
        } label: {
            Label("Switch student", systemImage: "person.2")
                .font(AppFonts.callout)
        }
        .tint(AppColors.textPrimary)
    }
}

struct TripStatusCard: View {
    let copy: StatusCopy
    let stopLabel: String
    var eta: EtaPresentation?
    var progress: String?
    /// Today's service-calendar notice from the school, when it isn't the title.
    var notice: ServiceNotice?
    var delay: String?

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            HStack(alignment: .top, spacing: AppSpacing.md) {
                Image(systemName: copy.systemImage)
                    .font(AppFonts.headline)
                    .foregroundStyle(copy.tone.color)
                    .frame(width: AppSpacing.xxxl, height: AppSpacing.xxxl)
                    .background(copy.tone.wash, in: .circle)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                    Text(copy.title)
                        .font(AppFonts.statusTitle)
                        .foregroundStyle(AppColors.textPrimary)
                    if let age = copy.age {
                        // The age is the product: it never truncates.
                        Text(age)
                            .font(AppFonts.age)
                            .foregroundStyle(copy.tone.color)
                            .layoutPriority(1)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            Text(copy.detail)
                .font(AppFonts.callout)
                .foregroundStyle(AppColors.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let progress {
                Text(progress)
                    .font(AppFonts.callout.weight(.semibold))
                    .foregroundStyle(AppColors.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let delay {
                Text(delay)
                    .font(AppFonts.callout)
                    .foregroundStyle(AppColors.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let eta {
                section("Estimated arrival at your stop") {
                    Text("\(eta.headline) · around \(eta.arrivalText)")
                        .font(AppFonts.headline)
                        .foregroundStyle(AppColors.textPrimary)
                    Text("\(eta.madeText). Estimates can change.")
                        .font(AppFonts.footnote)
                        .foregroundStyle(AppColors.textSecondary)
                }
            }
            if let notice {
                section("From your school") {
                    Text(StatusCopy.noticeTitle(notice))
                        .font(AppFonts.headline)
                        .foregroundStyle(AppColors.textPrimary)
                    Text(notice.notice)
                        .font(AppFonts.callout)
                        .foregroundStyle(AppColors.textSecondary)
                }
            }
            Label("Your stop: \(stopLabel)", systemImage: AppSymbols.stop)
                .font(AppFonts.footnote)
                .foregroundStyle(AppColors.textSecondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .floatingCardStyle()
        .padding(AppSpacing.screen)
        .accessibilityElement(children: .combine)
    }

    /// A labeled block inside the card, set off by a hairline.
    private func section(_ label: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.xxs) {
            Divider().overlay(AppColors.border).padding(.bottom, AppSpacing.sm)
            Text(label)
                .font(AppFonts.footnote.weight(.semibold))
                .foregroundStyle(AppColors.textSecondary)
            content()
        }
        .fixedSize(horizontal: false, vertical: true)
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
            Button(action: action) {
                Label("Check in", systemImage: AppSymbols.checkIn).labelStyle(MapControlLabelStyle())
            }
            .buttonStyle(.mapControl)
            .accessibilityLabel("Check in")
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.horizontal, AppSpacing.screen)
        case .atStop:
            Button(action: action) {
                Label("The bus is at your stop. Check in", systemImage: AppSymbols.checkIn)
            }
            .buttonStyle(.primary)
            .elevation(.floating, radius: AppRadius.md)
            .padding(.horizontal, AppSpacing.screen)
        }
    }
}

// MARK: Previews (one per state, fictional data)

#Preview("Live") { TrackView(source: PreviewLiveRunSource(scenario: .live)) }
#Preview("ETA") { TrackView(source: PreviewLiveRunSource(scenario: .eta)) }
#Preview("At stop") { TrackView(source: PreviewLiveRunSource(scenario: .atStop)) }
#Preview("Aging") { TrackView(source: PreviewLiveRunSource(scenario: .aging)) }
#Preview("Stale") { TrackView(source: PreviewLiveRunSource(scenario: .stale)) }
#Preview("Awaiting position") { TrackView(source: PreviewLiveRunSource(scenario: .awaitingPosition)) }
#Preview("GPS unavailable") { TrackView(source: PreviewLiveRunSource(scenario: .gpsUnavailable)) }
#Preview("No active run") { TrackView(source: PreviewLiveRunSource(scenario: .noActiveRun)) }
#Preview("Cancelled") { TrackView(source: PreviewLiveRunSource(scenario: .cancelled)) }
#Preview("Replacement pending") { TrackView(source: PreviewLiveRunSource(scenario: .replacementPending)) }
#Preview("Completed") { TrackView(source: PreviewLiveRunSource(scenario: .completed)) }
#Preview("No service") { TrackView(source: PreviewLiveRunSource(scenario: .noService)) }
#Preview("Late start") { TrackView(source: PreviewLiveRunSource(scenario: .lateStart)) }
#Preview("Loading") { TrackView(source: PreviewLiveRunSource(scenario: .loading)) }
#Preview("Access unavailable") { TrackView(source: PreviewLiveRunSource(scenario: .accessUnavailable)) }
#Preview("Session expired") { TrackView(source: PreviewLiveRunSource(scenario: .sessionExpired)) }
#Preview("Failed") { TrackView(source: PreviewLiveRunSource(scenario: .failed)) }
#Preview("Sign-in not set up") { SignInNotConfiguredView() }
