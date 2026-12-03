import ITSSBDesignSystem
import MapKit
import SwiftUI

/// I13 My route and assigned stop: the school's approved path, read-only.
struct MyRouteView: View {
    @State private var model: MyRouteViewModel
    var enrollment: (any EnrollmentSource)?
    var selectedAssignmentId: String?
    var onSelectAssignment: ((String) -> Void)?
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }
    @Environment(\.tabRefresh) private var tabRefresh
    @State private var selectedStopId: String?
    @State private var checkInAssignment: OwnAssignment?
    @State private var opensInitialStop = MyRouteView.opensStop

    init(source: any LiveRunSource, enrollment: (any EnrollmentSource)? = nil,
         selectedAssignmentId: String? = nil, onSelectAssignment: ((String) -> Void)? = nil) {
        self.enrollment = enrollment
        self.selectedAssignmentId = selectedAssignmentId
        self.onSelectAssignment = onSelectAssignment
        _model = State(initialValue: MyRouteViewModel(source: source, preferredAssignmentId: selectedAssignmentId))
    }

    var body: some View {
        content
            .navigationTitle("My route")
            .navigationBarTitleDisplayMode(.inline)
            .background(AppColors.background)
            .navigationDestination(item: $selectedStopId) { stopId in
                StopDetailsView(model: model, stopId: stopId)
                    .environment(\.tabPageActivity, tabPageActivity)
                    .tabPageVisibility()
            }
            .navigationDestination(item: $checkInAssignment) { assignment in
                if let enrollment {
                    CheckInView(model: CheckInViewModel(source: enrollment, assignment: assignment))
                        .environment(\.tabPageActivity, tabPageActivity)
                        .tabPageVisibility()
                }
            }
            .onChange(of: model.state, initial: true) { _, state in
                if opensInitialStop, case .ready(_, let route) = state {
                    opensInitialStop = false
                    selectedStopId = route.assignedStop.stopId
                }
            }
            // Not stopped on disappear: Stop details is pushed on top and must keep
            // following access. The subscriptions end when this screen is popped.
            .onChange(of: tabIsActive, initial: true) { _, active in
                if onSelectAssignment != nil { model.prefer(assignmentId: selectedAssignmentId) }
                model.setVisible(active)
            }
            .onChange(of: tabRefresh) { if tabIsActive, model.state == .failed { model.start() } }
            .onChange(of: selectedAssignmentId) { _, id in model.prefer(assignmentId: id) }
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ProgressView("Loading your route…")
                .font(AppFonts.body)
                .foregroundStyle(AppColors.textSecondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .offline:
            RouteOfflineView()
        case .unavailable:
            FitOrScroll {
                VStack(spacing: AppSpacing.md) {
                    EmptyStateView(model.assignments.isEmpty ? "No approved route" : "Choose a current trip",
                                   symbol: AppSymbols.noAccess,
                                   detail: model.assignments.isEmpty
                                       ? "This account isn't on an approved route yet. Join a route for school review."
                                       : "Choose a current trip on Track to see its approved route and stop.")
                    SchoolHelpLink().buttonStyle(.secondary)
                }
            }
        case .sessionExpired:
            FitOrScroll {
                EmptyStateView("You're signed out", symbol: AppSymbols.signedOut,
                               detail: "Sign in again to see your route.")
            }
        case .failed:
            FitOrScroll {
                VStack(spacing: AppSpacing.md) {
                    EmptyStateView("Couldn't load your route", symbol: AppSymbols.failed,
                                   detail: "Check your connection and try again.", tint: AppColors.statusOffline,
                                   action: ("Try again", { model.start() }))
                    SchoolHelpLink().buttonStyle(.secondary)
                }
            }
        case let .ready(assignment, route):
            ready(assignment, route)
        }
    }

    private func ready(_ assignment: AssignmentSummary, _ route: RouteGeometry) -> some View {
        List {
            Section {
                // No bus marker: this screen is the plan, Track is the live bus.
                BusMapView(route: route, stop: route.assignedStop, bus: nil, framesApprovedPath: true)
                    .frame(height: AppSpacing.mapPreview)
                    .listRowInsets(EdgeInsets())
                    .accessibilityLabel("Map of \(route.routeLabel) and your stop, \(route.assignedStop.label)")
            }
            Section {
                LabeledContent("Student", value: ChildTrips.label(for: assignment, in: model.assignments))
                LabeledContent("Direction", value: assignment.directionTitle)
                LabeledContent("Route", value: route.routeLabel)
                Button {
                    selectedStopId = route.assignedStop.stopId
                } label: {
                    LabeledContent("Stop", value: route.assignedStop.label)
                }
                .accessibilityIdentifier("approved-stop-details")
                if model.assignments.count > 1 {
                    AssignmentPicker(assignments: model.assignments, selected: model.selectedAssignmentId) {
                        model.select(assignmentId: $0)
                        onSelectAssignment?($0)
                    }
                }
            }
            assignedStopSection(route, direction: assignment.direction)
            checkInSection(assignment)
            Section("Help") {
                SchoolHelpLink()
                DisclosureGroup("About your route") {
                    Text("The blue line is the route your school approved. The live bus is on Track.")
                    Text("Walking directions open Apple Maps, which plans the walk. "
                         + "ITSSB doesn't check the walking path or its timing.")
                    Text("Trip records follow each school approval. "
                         + "Ask the school for records from an earlier approval.")
                }
                .font(AppFonts.callout)
            }
        }
        .font(AppFonts.body)
        .crosswalkList()
    }

    private func assignedStopSection(_ route: RouteGeometry, direction: TripDirection?) -> some View {
        Section(direction?.stopTitle ?? "Assigned stop") {
            Label(route.assignedStop.label, systemImage: AppSymbols.stop)
                .font(AppFonts.headline)
            SchoolStopInstructions(stop: route.assignedStop)
            if let change = route.stopChange {
                Text("School changed this stop from \(change.previousStopLabel) on "
                     + "\(change.effectiveAt.formatted(date: .abbreviated, time: .shortened)). "
                     + "Earlier trip records keep their original stop.")
                    .font(AppFonts.callout)
                    .foregroundStyle(AppColors.textSecondary)
                    .accessibilityIdentifier("approved-stop-change")
            }
            Button {
                WalkingDirections.open(to: route.assignedStop)
            } label: {
                Label("Walking directions", systemImage: "figure.walk")
            }
        }
    }

    private func checkInSection(_ assignment: AssignmentSummary) -> some View {
        Section("Trip check-in") {
            if assignment.relationship == .self, enrollment != nil {
                Button {
                    checkInAssignment = OwnAssignment(assignment, in: model.assignments)
                } label: {
                    Label("Check in on the bus", systemImage: AppSymbols.checkIn)
                }
            } else {
                Text(assignment.relationship == .guardian
                     ? "Only \(assignment.familyStudentTitle) can check in, from their own account."
                     : "Check-in isn't available here right now.")
                    .foregroundStyle(AppColors.textSecondary)
            }
        }
    }

    /// `-ITSSBOpen stop` opens I14 directly, for screenshots.
    private static var opensStop: Bool {
        #if DEBUG
        DebugLaunch.opens == "stop"
        #else
        false
        #endif
    }
}

/// I14 Stop details: the stop and a walking-directions handoff to Apple Maps.
/// ITSSB doesn't plan the walk or promise its timing. It reads the stop from
/// the live route model, so losing access clears it at once.
struct StopDetailsView: View {
    /// What the screen shows. Derived from the live model on every read; never a copy.
    enum Content: Equatable {
        case available(AssignedStop, routeLabel: String)
        case checking
        case offline
        /// Access was removed or the assignment changed: no map, no directions.
        case noLongerAvailable
    }

    let model: MyRouteViewModel
    let stopId: String

    /// The only way My route opens this screen (link and screenshot path alike).
    /// It keeps the stop's ID, not its coordinates, so access loss reaches it.
    static func destination(model: MyRouteViewModel, stop: AssignedStop) -> StopDetailsView {
        StopDetailsView(model: model, stopId: stop.stopId)
    }

    var content: Content {
        if model.state == .loading { return .checking }
        if model.state == .offline { return .offline }
        guard let current = model.currentStop(id: stopId) else { return .noLongerAvailable }
        return .available(current.stop, routeLabel: current.routeLabel)
    }

    var body: some View {
        details
            .navigationTitle(model.currentStop(id: stopId)?.stop.label ?? "Stop details")
            .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private var details: some View {
        switch content {
        case let .available(stop, routeLabel):
            StopDetailsContent(stop: stop, routeLabel: routeLabel, direction: model.currentStop(id: stopId)?.direction)
        case .checking:
            ProgressView("Checking your stop…")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .offline:
            RouteOfflineView()
        case .noLongerAvailable:
            FitOrScroll {
                VStack(spacing: AppSpacing.md) {
                    EmptyStateView("Stop not available", symbol: AppSymbols.noAccess,
                                   detail: "This account can no longer see this route.")
                    SchoolHelpLink().buttonStyle(.secondary)
                }
            }
        }
    }
}

private struct RouteOfflineView: View {
    var body: some View {
        FitOrScroll {
            VStack(spacing: AppSpacing.md) {
                EmptyStateView("Route is offline", symbol: AppSymbols.failed,
                               detail: "Reconnect to check your approved route and stop.",
                               tint: AppColors.statusOffline)
                SchoolHelpLink().buttonStyle(.secondary)
            }
        }
    }
}

private struct StopDetailsContent: View {
    let stop: AssignedStop
    let routeLabel: String
    let direction: TripDirection?

    var body: some View {
        List {
            Section {
                Map(initialPosition: .camera(MapCamera(centerCoordinate: stop.coordinate.location, distance: 600))) {
                    Marker(stop.label, systemImage: AppSymbols.stop, coordinate: stop.coordinate.location)
                        .tint(AppColors.assignedStop)
                }
                .mapStyle(.standard(emphasis: .muted, pointsOfInterest: .excludingAll))
                .frame(height: AppSpacing.mapPreview)
                .listRowInsets(EdgeInsets())
                .accessibilityLabel("Map of \(stop.label)")
            }
            Section {
                LabeledContent(direction?.stopTitle ?? "Assigned stop", value: stop.label)
                LabeledContent("Direction", value: direction?.title ?? "Direction unavailable")
                LabeledContent("Route", value: routeLabel)
                SchoolStopInstructions(stop: stop)
            }
            Section {
                Button {
                    WalkingDirections.open(to: stop)
                } label: {
                    Label("Walking directions in Maps", systemImage: "figure.walk")
                }
            } footer: {
                Text("Opens Apple Maps. Maps plans the walk; ITSSB doesn't check the path or how long it takes.")
            }
            Section("Help") { SchoolHelpLink() }
        }
        .font(AppFonts.body)
        .crosswalkList()
    }
}

enum WalkingDirections {
    /// Launch options for the Maps handoff: walking, never driving.
    static let launchOptions = [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeWalking]

    static func mapItem(for stop: AssignedStop) -> MKMapItem {
        let item = MKMapItem(placemark: MKPlacemark(coordinate: stop.coordinate.location))
        item.name = stop.label
        return item
    }

    @MainActor
    static func open(to stop: AssignedStop) {
        mapItem(for: stop).openInMaps(launchOptions: launchOptions)
    }
}

#Preview { NavigationStack { MyRouteView(source: PreviewLiveRunSource(scenario: .live)) } }
#Preview("Stop") {
    NavigationStack {
        StopDetailsContent(stop: PreviewFixtures.stop, routeLabel: "Route 17 Morning", direction: .toSchool)
    }
}

private struct SchoolStopInstructions: View {
    let stop: AssignedStop

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            Text("School stop instructions").font(AppFonts.headline)
            Text(stop.schoolInstructions ?? "No stop instructions from the school yet.")
                .foregroundStyle(AppColors.textSecondary)
        }
    }
}
