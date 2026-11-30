import ITSSBDesignSystem
import SwiftUI

/// Screens reachable from My Route. Raw values double as DEBUG screenshot launch names.
enum FamilyScreen: String, Hashable, Sendable {
    case myRoute, join, link, checkIn, requests
    #if DEBUG
    case joinForm, joinSent, joinRefused, joinUnconfirmed, joinExpired, linkSent, linkUnconfirmed
    case checkInRoute, checkInAccepted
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
    @State private var path: [FamilyScreen]
    @State private var joinModel: JoinRouteViewModel

    init(source: any EnrollmentSource, session: SessionStore,
         tracking: (any LiveRunSource)? = nil, initialScreen: FamilyScreen? = nil,
         selectedAssignmentId: String? = nil, onSelectAssignment: ((String) -> Void)? = nil) {
        self.source = source
        self.session = session
        self.tracking = tracking
        self.selectedAssignmentId = selectedAssignmentId
        self.onSelectAssignment = onSelectAssignment
        var initial = initialScreen.map { [$0] } ?? []
        #if DEBUG
        if ["myRoute", "stop"].contains(DebugLaunch.opens) { initial = [.myRoute] }
        #endif
        _path = State(initialValue: initial)
        _joinModel = State(initialValue: JoinRouteViewModel(source: source))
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
                destination(screen).navigationBarTitleDisplayMode(.inline)
            }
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
        case .join: JoinRouteView(model: joinModel)
        case .link:
            if let model = linkStudentModel { LinkStudentView(model: model) }
        case .checkIn: CheckInListView(source: source)
        case .requests: RequestsView(model: RequestsViewModel(source: source))
        #if DEBUG
        default: PreviewScreens.view(screen, source: source)
        #endif
        }
    }
}

// MARK: Link a student

struct LinkStudentView: View {
    @Bindable var model: LinkStudentViewModel

    var body: some View {
        Form {
            if model.outcome == .sent {
                Section {
                    Label("Request sent", systemImage: "checkmark.circle").font(AppFonts.headline)
                    Text("The school will check its records. You'll see the student once they approve.")
                    Button("Start another request") { model.startAnotherRequest() }
                        .buttonStyle(.secondary)
                }
            } else {
                Section {
                    TextField("ABCD-EFGH-JKMN-PQRS-TVWX", text: $model.codeText)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .font(AppFonts.numeric)
                } header: {
                    Text("Guardian code")
                } footer: {
                    Text("From the school. Each code works once, for one student.")
                }
                .disabled(model.fieldsLocked)
                .onChange(of: model.codeText) { model.edited() }
                Section("Your name") {
                    TextField("Your name", text: $model.guardianName).textContentType(.name)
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
                            OutcomeNotice(outcome: outcome, retryTitle: "Retry sending this request",
                                          retryEnabled: model.canRetry) {
                                Task { await model.retryPendingSubmission() }
                            }
                        }
                    }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
        }
        .crosswalkList()
        .navigationTitle("Link a student")
    }
}

// MARK: My requests

struct RequestsView: View {
    @State var model: RequestsViewModel

    var body: some View {
        content
            .navigationTitle("My requests")
            .task { await model.watch() }
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ProgressView("Loading your requests…").frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed:
            FitOrScroll {
                EmptyStateView("Couldn't load your requests", symbol: AppSymbols.failed,
                               detail: "Check your connection. Nothing here is assumed.", tint: AppColors.statusOffline)
            }
        case .signedOut:
            FitOrScroll {
                EmptyStateView("Signed out", symbol: AppSymbols.signedOut,
                               detail: "Sign in again to see your requests.")
            }
        case .ready(let snapshot) where snapshot.enrollment.isEmpty && snapshot.links.isEmpty:
            FitOrScroll {
                EmptyStateView("No requests yet", symbol: "tray",
                               detail: "Use a route code to join a route, or a guardian code to link a student.")
            }
        case .ready(let snapshot):
            List {
                if !snapshot.enrollment.isEmpty {
                    Section("Routes") { ForEach(snapshot.enrollment) { RequestRow(item: $0) } }
                }
                if !snapshot.links.isEmpty {
                    Section("Guardian links") { ForEach(snapshot.links) { LinkRow(item: $0) } }
                }
            }
            .crosswalkList()
        }
    }
}
