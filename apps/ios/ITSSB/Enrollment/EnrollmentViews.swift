import ITSSBDesignSystem
import SwiftUI

/// Screens reachable from My Route. Raw values double as DEBUG screenshot launch names.
enum FamilyScreen: String, Hashable, Sendable {
    case myRoute, join, link, checkIn, requests, invitationReview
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
    @Binding private var invitation: SchoolInvitation?

    init(source: any EnrollmentSource, session: SessionStore,
         tracking: (any LiveRunSource)? = nil, initialScreen: FamilyScreen? = nil,
         selectedAssignmentId: String? = nil, onSelectAssignment: ((String) -> Void)? = nil,
         onViewTrips: (() -> Void)? = nil, requestedScreen: Binding<FamilyScreen?> = .constant(nil),
         invitation: Binding<SchoolInvitation?> = .constant(nil)) {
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
        _invitation = invitation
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
            path.removeAll { $0 == .invitationReview }
            if path.last != screen { path.append(screen) }
            requestedScreen = nil
        }
        .onChange(of: invitation, initial: true) { _, received in
            if received != nil, path.last != .invitationReview { path.append(.invitationReview) }
        }
        .onChange(of: path) { previous, current in
            if previous.contains(.invitationReview), !current.contains(.invitationReview) { invitation = nil }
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
        case .invitationReview:
            if let invitation {
                InvitationReviewView(invitation: invitation, useInvitation: useInvitation)
                    .id(invitation.title)
            }
        case .checkIn: CheckInListView(source: source)
        case .requests: RequestsView(model: RequestsViewModel(source: source), onJoin: { path.append(.join) },
                         onLink: { path.append(.link) }, onViewTrips: onViewTrips)
        #if DEBUG
        default: PreviewScreens.view(screen, source: source, onViewTrips: onViewTrips)
        #endif
        }
    }
    private func useInvitation(_ received: SchoolInvitation) -> Bool {
        guard path.last == .invitationReview else { return false }
        let destination: FamilyScreen
        let filled: Bool
        switch received {
        case .route(let code):
            destination = .join
            filled = joinModel.useScannedInvitation(code)
        case .guardian(let code):
            destination = .link
            filled = linkStudentModel?.useScannedInvitation(code) ?? false
        }
        guard filled else { return false }
        self.invitation = nil
        path.removeLast()
        if path.last != destination { path.append(destination) }
        return true
    }
}

private struct InvitationReviewView: View {
    let invitation: SchoolInvitation
    let useInvitation: (SchoolInvitation) -> Bool
    @State private var draftUnavailable = false

    var body: some View {
        Form {
            Section {
                Text("Continue with this school invitation. If a code is already in your draft, this will replace it.")
                Button("Use invitation") { draftUnavailable = !useInvitation(invitation) }
                if draftUnavailable {
                    Text("Finish the current request or start another before using this invitation.")
                        .foregroundStyle(AppColors.textSecondary)
                }
            } footer: {
                Text("Review the request before sending it to the school.")
            }
        }
        .crosswalkList()
        .navigationTitle(invitation.title)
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
