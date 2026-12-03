import ITSSBDesignSystem
import SwiftUI

enum AppTab: Hashable, CaseIterable {
    case track, route, alerts, account

    /// Account remains a launch destination for older screenshot presets, not a tab.
    static let navigationTabs: [AppTab] = [.track, .route, .alerts]

    var title: String {
        switch self {
        case .track: "Track"
        case .route: "My Route"
        case .alerts: "Alerts"
        case .account: "Account"
        }
    }

    var symbol: String {
        switch self {
        case .track: AppSymbols.trackTab
        case .route: AppSymbols.routeTab
        case .alerts: AppSymbols.alertsTab
        case .account: AppSymbols.accountTab
        }
    }
}

/// The signed-in shell (docs/06 §5, docs/18 §Layout): the map fills the screen
/// and a bottom sheet that never closes holds the three navigation tabs. The shell owns
/// tracking, so the map stays truthful (and the bus keeps aging) on every tab.
struct SignedInTabs: View {
    let source: any LiveRunSource
    let notifications: any NotificationSource
    let registrar: PushRegistrar?
    let session: SessionStore
    @State private var tab: AppTab
    @State private var showsAccount = false
    @State private var tabRefresh = 0
    @State private var trackActivity: TabPageActivity
    @State private var routeActivity: TabPageActivity
    @State private var alertsActivity: TabPageActivity
    @State private var track: TrackViewModel
    /// I10: a guardian with two or more students starts on the dashboard.
    @State private var showsDashboard = true
    @State private var showsTripChoices = false
    @State private var routeDestination: FamilyScreen?
    @Binding private var invitation: SchoolInvitation?
    @State private var stop: SheetStop
    /// The smallest sheet's detent height, from the Track header's measured size.
    @State private var collapsedHeight = AppSpacing.sheetCollapsedMinimum
    @Environment(\.dynamicTypeSize) private var textSize
    @State private var navigationHeight: CGFloat = 0
    @State private var sheetTop: CGFloat = 0
    @State private var foreground = ForegroundRefresh()
    @State private var router = NotificationRouter.shared
    @Environment(\.scenePhase) private var scenePhase
    let enrollment: (any EnrollmentSource)?
    let enrollmentScreen: FamilyScreen?
    let onSignIn: () -> Void

    init(source: any LiveRunSource, notifications: any NotificationSource, registrar: PushRegistrar?,
         session: SessionStore, initialTab: AppTab = .track,
         enrollment: (any EnrollmentSource)? = nil, enrollmentScreen: FamilyScreen? = nil,
         invitation: Binding<SchoolInvitation?> = .constant(nil),
         onSignIn: @escaping () -> Void) {
        self.source = source
        self.notifications = notifications
        self.registrar = registrar
        self.session = session
        _tab = State(initialValue: initialTab == .account ? .track : initialTab)
        _showsAccount = State(initialValue: initialTab == .account)
        _trackActivity = State(initialValue: TabPageActivity(isActive: initialTab == .track))
        _routeActivity = State(initialValue: TabPageActivity(isActive: initialTab == .route))
        _alertsActivity = State(initialValue: TabPageActivity(isActive: initialTab == .alerts))
        _track = State(initialValue: TrackViewModel(source: source))
        // Track opens halfway so the trip's details show; other tabs open full height.
        var stop: SheetStop = initialTab == .track ? .medium : .large
        #if DEBUG
        stop = SheetStop.launch ?? stop
        #endif
        _stop = State(initialValue: stop)
        self.enrollment = enrollment
        self.enrollmentScreen = enrollmentScreen
        _invitation = invitation
        self.onSignIn = onSignIn
    }

    var body: some View {
        NavigationStack {
            GeometryReader { screen in
                TrackMap(model: track, bottomMapInset: mapInset(screen), controlsCovered: stop == .large)
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { selectedRouteControl }
                ToolbarItem(placement: .topBarTrailing) { if !showsAccount { accountButton } }
            }
        }
        .sheet(isPresented: .constant(true)) {
            tabs
                .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minY } action: { sheetTop = $0 }
                .sheet(isPresented: $showsAccount) {
                    AccountView(session: session, onClose: { showsAccount = false },
                                assignments: track.assignments, enrollment: enrollment, onViewTrips: {
                                    showsAccount = false
                                    showApprovedTrips()
                                })
                        .presentationBackground(AppColors.background)
                }
                .presentationDetents(Set(sheetStops.map(detent)),
                                     selection: detentSelection)
                .presentationBackgroundInteraction(.enabled)
                .presentationBackground(AppColors.background)
                .presentationDragIndicator(.visible)
                .interactiveDismissDisabled()
                .environment(\.sheetIsCollapsed, stop == .collapsed)
                .environment(\.trackSheetStop, stop)
                .environment(\.sheetCollapsedHeight) { height in
                    // The measured content already reserves navigation and its safe area.
                    // Subtracting the screen inset clips the final age line on a floating sheet.
                    let detent = max(height, AppSpacing.sheetCollapsedMinimum)
                    if abs(detent - collapsedHeight) > AppStroke.hairline { collapsedHeight = detent }
                }
        }
        .onChange(of: [pageIsActive(.track), pageIsActive(.route), pageIsActive(.alerts)], initial: true) { _, active in
            trackActivity.isActive = active[0]
            routeActivity.isActive = active[1]
            alertsActivity.isActive = active[2]
        }
        .onChange(of: textSize, initial: true) { _, size in
            if size.isAccessibilitySize, stop == .medium { stop = .large }
        }
        .onChange(of: invitation, initial: true) { _, received in
            guard received != nil, enrollment != nil else { return }
            showsAccount = false
            tab = .route
            stop = .large
        }
        .onChange(of: tab) { _, selected in if selected != .track { stop = .large } }
        .onChange(of: track.state) { _, state in
            if state == .noApprovedTrips || state == .accessUnavailable { stop = .large }
        }
        .onAppear {
            track.start()
            #if DEBUG
            if DebugLaunch.opens == "removedTrip" { track.open(assignmentId: "fictional_removed_assignment") }
            #endif
        }
        .onDisappear { track.stop() }
        #if DEBUG
        .onChange(of: track.selectedAssignmentId) { _, id in
            if DebugLaunch.opens == "notificationTrip", let id { router.requestedAssignmentId = id }
        }
        #endif
        // A tapped notification opens Track for its assignment, with current state.
        // Also runs on first appearance, so a tap that cold-launched the app is kept.
        .task(id: router.requestedAssignmentId) {
            guard let id = router.requestedAssignmentId else { return }
            tab = .track
            if stop == .collapsed { stop = textSize.isAccessibilitySize ? .large : .medium }
            showsDashboard = false
            showsTripChoices = false
            track.open(assignmentId: id)
            router.requestedAssignmentId = nil
        }
        .task { await registrar?.activate() }
        .onChange(of: scenePhase) { _, phase in
            if foreground.shouldRefresh(on: phase) { Task { await track.resumeFromBackground() } }
            // Returning from Settings may have changed the permission: re-read and re-register.
            if phase == .active { Task { await registrar?.refresh() } }
        }
    }

    /// Requests do not carry assignment identities: ask the family to choose, never match names.
    private func showApprovedTrips() {
        tab = .track
        stop = .large
        showsTripChoices = true
    }

    /// The tab's page with our own glass tab bar under it. The system tab view paints an
    /// opaque page inside a sheet, which hides the sheet's glass.
    private var tabs: some View {
        VStack(spacing: 0) {
            ZStack {
                RetainedTabPage(isSelected: tab == .track, isActive: pageIsActive(.track)) {
                    TrackView(model: track, source: source, showsDashboard: $showsDashboard,
                              showsTripChoices: $showsTripChoices,
                              enrollment: enrollment, onSignIn: onSignIn, onSetup: { screen in
                                  routeDestination = screen
                                  tab = .route
                                  stop = .large
                              }, onExpandSheet: {
                                  stop = textSize.isAccessibilitySize ? .large : .medium
                              }, isActive: pageIsActive(.track))
                        .environment(\.sheetNavigationHeight, navigationHeight)
                        .environment(\.tabPageActivity, trackActivity)
                }
                RetainedTabPage(isSelected: tab == .route, isActive: pageIsActive(.route)) {
                    Group {
                        if let enrollment {
                            FamilyActionsView(source: enrollment, session: session,
                                              tracking: source, initialScreen: enrollmentScreen,
                                              selectedAssignmentId: track.selectedAssignmentId,
                                              onSelectAssignment: { track.select(assignmentId: $0) },
                                              onViewTrips: showApprovedTrips, requestedScreen: $routeDestination,
                                              invitation: $invitation)
                        } else {
                            ComingSoon(title: "My Route")
                        }
                    }
                    .environment(\.tabPageActivity, routeActivity)
                }
                RetainedTabPage(isSelected: tab == .alerts, isActive: pageIsActive(.alerts)) {
                    AlertsView(tracking: source, notifications: notifications, registrar: registrar)
                        .environment(\.tabPageActivity, alertsActivity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // A sibling reserves real space even for nested navigation scroll views.
            SheetTabBar(selection: Binding(get: { tab }, set: { selected in
                if selected == tab { tabRefresh += 1 } else { WindowInput.resign() }
                tab = selected
            }))
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { navigationHeight = $0 }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(AppColors.background)
        // Use brandText so the selected tab and links stay readable.
        .tint(AppColors.brandText)
        .environment(\.tabRefresh, tabRefresh)
    }

    private func pageIsActive(_ page: AppTab) -> Bool { tab == page && scenePhase != .background && !showsAccount }

    @ViewBuilder private var selectedRouteControl: some View {
        if let selected = track.assignments.first(where: { $0.assignmentId == track.selectedAssignmentId }) {
            Menu {
                ForEach(ChildTrips.groups(track.assignments)) { child in
                    Section(child.label) {
                        ForEach(child.trips) { assignment in
                            Button(child.tripTitle(assignment)) {
                                track.select(assignmentId: assignment.assignmentId)
                                showsDashboard = false
                                showsTripChoices = false
                                tab = .track
                            }
                        }
                    }
                }
                Button("View approved route") { tab = .route; stop = .large }
            } label: {
                Label("\(selected.directionTitle) · \(selected.routeLabel)", systemImage: AppSymbols.routeTab)
                    .font(AppFonts.subheadline.weight(.semibold))
                    .lineLimit(1)
            }
            .accessibilityLabel("Selected trip: \(ChildTrips.label(for: selected, in: track.assignments))"
                                 + ", \(selected.tripTitle)")
        }
    }

    private var accountButton: some View {
        Button {
            WindowInput.resign()
            showsAccount = true
        } label: {
            Label("Account", systemImage: AppSymbols.accountTab)
                .labelStyle(.iconOnly)
        }
        .font(AppFonts.headline)
        .accessibilityLabel("Account")
        .accessibilityHint("Opens your account and settings")
        .accessibilityIdentifier("map-account")
    }

    /// Only Track uses a contextual map sheet; forms and lists keep their full height.
    private var sheetStops: [SheetStop] {
        guard tab == .track else { return [.large] }
        // The compact summary can be taller than the system's middle stop at large text sizes.
        return textSize.isAccessibilitySize ? [.collapsed, .large] : [.collapsed, .medium, .large]
    }

    private func detent(_ stop: SheetStop) -> PresentationDetent {
        if stop == .medium, textSize.isAccessibilitySize {
            return SheetStop.large.detent(collapsedHeight: collapsedHeight)
        }
        return stop.detent(collapsedHeight: collapsedHeight)
    }

    /// The sheet's stop, read and written as a detent; the collapsed detent follows the measured header.
    private var detentSelection: Binding<PresentationDetent> {
        Binding {
            detent(stop)
        } set: { newValue in
            stop = sheetStops.first { detent($0) == newValue } ?? stop
        }
    }

    /// How much of the map the sheet covers, above the home indicator. A full
    /// sheet hides the map, so it keeps the half-height framing.
    private func mapInset(_ screen: GeometryProxy) -> CGFloat {
        // The collapsed detent is already measured above the home indicator.
        if stop == .collapsed { return collapsedHeight }
        let fullHeight = screen.size.height + screen.safeAreaInsets.top + screen.safeAreaInsets.bottom
        // Keep the Maps mark and Legal link above the measured sheet edge.
        let covered = stop == .medium && sheetTop > 0 ? fullHeight - sheetTop + AppSpacing.sm : fullHeight / 2
        return max(covered - screen.safeAreaInsets.bottom, 0)
    }
}

/// No identity provider in this build (no Clerk key): say so; show no bus data.
struct SignInNotConfiguredView: View {
    var body: some View {
        FitOrScroll {
            EmptyStateView("Sign-in isn't set up", symbol: AppSymbols.signedOut,
                           detail: "This build has no sign-in service configured, so it can't show bus information. "
                               + "Use your school's usual phone, email or family portal for help.")
        }
        .background(AppColors.background)
    }
}

/// The sign-in service couldn't be reached while restoring a saved session.
struct RestoreFailedView: View {
    let onRetry: () -> Void

    var body: some View {
        FitOrScroll {
            EmptyStateView("Couldn't reach sign-in", symbol: AppSymbols.offline,
                           detail: "Your sign-in couldn't be checked. Check your connection and try again. "
                               + "You can also use your school's usual phone, email or family portal.",
                           tint: AppColors.statusOffline, action: ("Try again", onRetry))
        }
        .background(AppColors.background)
    }
}

private struct ComingSoon: View {
    let title: String

    var body: some View {
        EmptyStateView(title, symbol: "hammer", detail: "Not built yet.")
            .frame(maxHeight: .infinity)
    }
}
