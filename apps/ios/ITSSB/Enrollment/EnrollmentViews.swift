import ITSSBDesignSystem
import SwiftUI

/// Screens reachable from My Route. Raw values double as DEBUG screenshot launch names.
enum FamilyScreen: String, Hashable, Sendable {
    case myRoute, join, link, checkIn, requests
    #if DEBUG
    case joinForm, joinSent, joinRefused, joinUnconfirmed, joinExpired, linkSent, linkUnconfirmed
    case checkInRoute, checkInAccepted
    case joinScan, linkScan
    #endif
}

/// The approved route and its existing enrollment actions.
struct FamilyActionsView: View {
    let source: any EnrollmentSource
    let session: SessionStore
    /// Route geometry for I13. Nil only in previews that don't need it.
    var tracking: (any LiveRunSource)?
    var selectedAssignmentId: String?
    var onSelectAssignment: ((String) -> Void)?
    var onViewTrips: (() -> Void)?
    @Environment(\.tabPageActivity) private var tabPageActivity
    @State private var path: [FamilyScreen]
    @State private var joinModel: JoinRouteViewModel
    @Binding private var requestedScreen: FamilyScreen?

    init(source: any EnrollmentSource, session: SessionStore,
         tracking: (any LiveRunSource)? = nil, initialScreen: FamilyScreen? = nil,
         selectedAssignmentId: String? = nil, onSelectAssignment: ((String) -> Void)? = nil,
         onViewTrips: (() -> Void)? = nil, requestedScreen: Binding<FamilyScreen?> = .constant(nil)) {
        self.source = source
        self.session = session
        self.tracking = tracking
        self.selectedAssignmentId = selectedAssignmentId
        self.onSelectAssignment = onSelectAssignment
        self.onViewTrips = onViewTrips
        var initial = initialScreen.map { [$0] } ?? []
        #if DEBUG
        if ["myRoute", "stop"].contains(DebugLaunch.opens) { initial = [.myRoute] }
        #endif
        _path = State(initialValue: initial)
        _joinModel = State(initialValue: JoinRouteViewModel(source: source))
        _requestedScreen = requestedScreen
    }

    var linkStudentModel: LinkStudentViewModel? { session.guardianLinkModel(source: source) }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if let tracking {
                    MyRouteView(source: tracking, enrollment: source, selectedAssignmentId: selectedAssignmentId,
                                onSelectAssignment: onSelectAssignment)
                } else {
                    List {
                        actions
                    }
                    .crosswalkList()
                }
            }
            .navigationTitle("My Route")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        actions
                    } label: {
                        Label("Route actions", systemImage: "ellipsis.circle")
                    }
                    .accessibilityLabel("Route actions")
                }
            }
            .navigationDestination(for: FamilyScreen.self) { screen in
                destination(screen)
                    .environment(\.tabPageActivity, tabPageActivity)
                    .tabPageVisibility()
                    .navigationBarTitleDisplayMode(.inline)
            }
        }
        .onChange(of: requestedScreen, initial: true) { _, screen in
            guard let screen else { return }
            if path.last != screen { path.append(screen) }
            requestedScreen = nil
        }
    }

    private var actions: some View {
        Group {
            NavigationLink(value: FamilyScreen.join) { Label("Join a route", systemImage: "bus.doubledecker") }
            NavigationLink(value: FamilyScreen.link) { Label("Link a student", systemImage: "person.2") }
            NavigationLink(value: FamilyScreen.checkIn) { Label("Check in", systemImage: "qrcode.viewfinder") }
            NavigationLink(value: FamilyScreen.requests) { Label("My requests", systemImage: "tray") }
        }
    }

    @ViewBuilder private func destination(_ screen: FamilyScreen) -> some View {
        switch screen {
        case .myRoute:
            if let tracking {
                MyRouteView(source: tracking, enrollment: source, selectedAssignmentId: selectedAssignmentId,
                            onSelectAssignment: onSelectAssignment)
            }
        case .join: JoinRouteView(model: joinModel, onViewTrips: onViewTrips)
        case .link:
            if let model = linkStudentModel { LinkStudentView(model: model, onViewTrips: onViewTrips) }
        case .checkIn: CheckInListView(source: source)
        case .requests: RequestsView(model: RequestsViewModel(source: source), onJoin: { path.append(.join) },
                         onLink: { path.append(.link) }, onViewTrips: onViewTrips)
        #if DEBUG
        default: PreviewScreens.view(screen, source: source, onViewTrips: onViewTrips)
        #endif
        }
    }
}

// MARK: Link a student

struct LinkStudentView: View {
    @Bindable var model: LinkStudentViewModel
    var onViewTrips: (() -> Void)?
    var camera: CameraPermission = .system
    var scannerDriver: () -> any ScannerDriver = { CameraCapture() }
    @FocusState private var nameFocused: Bool
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }

    var body: some View {
        Form {
            if model.outcome == .sent {
                Section {
                    Label("Request sent", systemImage: "checkmark.circle").font(AppFonts.headline)
                    Text("The school will check its records. You'll see the student once they approve.")
                    Text("My requests shows the submitted date and the school's decision.")
                        .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
                    NavigationLink("View my requests") {
                        RequestsView(model: model.makeRequestsModel(), onViewTrips: onViewTrips)
                    }
                    Button("Start another request") { model.startAnotherRequest() }
                        .buttonStyle(.secondary)
                }
            } else {
                Section {
                    InvitationCodeInput(purpose: .guardianLink, codeText: $model.codeText,
                                        locked: model.fieldsLocked, camera: camera,
                                        scannerDriver: scannerDriver,
                                        accept: { model.useScannedInvitation($0) })
                } header: {
                    Text("Guardian code")
                } footer: {
                    Text("From the school. Each code works once, for one student.")
                }
                .disabled(model.fieldsLocked)
                .onChange(of: model.codeText) { model.edited() }
                Section("Your name") {
                    TextField("Your name", text: $model.guardianName).textContentType(.name)
                        .focused($nameFocused)
                        .tabInputVisibility()
                }
                .disabled(model.fieldsLocked)
                .onChange(of: model.guardianName) { model.edited() }
                Section {
                    VStack(spacing: AppSpacing.md) {
                        Button {
                            Task { await model.send() }
                        } label: {
                            Text(model.sending ? "Sending…" : "Send link request")
                        }
                        .buttonStyle(.primary)
                        .disabled(!model.canSend)
                        if model.fieldsLocked {
                            Text("Your submitted details are locked until we confirm the result. "
                                 + "Retry sends this exact request.")
                                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
                        }
                        if let outcome = model.outcome {
                            OutcomeNotice(outcome: outcome, purpose: .guardianLink,
                                          retryTitle: "Retry sending this request",
                                          retryEnabled: model.canRetry) {
                                Task { await model.retryPendingSubmission() }
                            }
                            SchoolHelpLink()
                        }
                    }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
        }
        .crosswalkList()
        .navigationTitle("Link a student")
        .tabPageVisibility()
        .onChange(of: tabIsActive) { if !tabIsActive { nameFocused = false } }
    }
}
