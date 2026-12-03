import ITSSBDesignSystem
import SwiftUI

// MARK: Join a route (I05–I08)

struct JoinRouteView: View {
    @State var model: JoinRouteViewModel
    var onViewTrips: (() -> Void)?
    /// Driven previews own their initial lookup and submission in one task.
    var checksInitialCode = true
    var camera: CameraPermission = .system
    var scannerDriver: () -> any ScannerDriver = { CameraCapture() }
    private enum Field: Hashable { case student, address, note, applicant }
    @FocusState private var focusedField: Field?
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollViewReader { proxy in
            Form {
                if model.outcome == .sent {
                    sentSection
                } else {
                    relationshipSection
                    codeSection
                    if model.relationship != nil { phaseSection }
                }
            }
            .crosswalkList()
            // Bring the server's answer into view: it sits below the form.
            .onChange(of: model.outcome) { _, outcome in
                if outcome != nil {
                    withAnimation(AppMotion.standard(reduceMotion: reduceMotion)) {
                        proxy.scrollTo(Self.outcomeAnchor, anchor: .bottom)
                    }
                }
            }
        }
        .navigationTitle("Join a route")
        .tabPageVisibility()
        .onChange(of: tabIsActive) { if !tabIsActive { focusedField = nil } }
        .task {
            if checksInitialCode, model.parsedCode != nil, model.phase == .enterCode { await model.checkCode() }
        }
    }

    private var relationshipSection: some View {
        Section {
            choiceRow("I'm a parent or guardian", detail: "Request my child's enrollment",
                      selected: model.relationship == .guardian) {
                model.relationship = .guardian
                model.edited()
            }
            choiceRow("I'm a student", detail: "Join my own route",
                      selected: model.relationship == .student) {
                model.relationship = .student
                model.edited()
            }
            NavigationLink("Already have a guardian code? Connect to your child",
                           value: FamilyScreen.link)
        } header: {
            Text("Who is this request for?")
        } footer: {
            Text("Guardians use their own sign-in. "
                 + "A child can have a school record without a phone or personal account.")
        }
        .disabled(model.fieldsLocked)
    }

    private var codeSection: some View {
        Section {
            InvitationCodeInput(purpose: .routeEnrollment, codeText: $model.codeText,
                                locked: model.fieldsLocked || model.phase == .checking,
                                camera: camera, scannerDriver: scannerDriver,
                                accept: { model.useScannedInvitation($0) })
            Button("Check code") { Task { await model.checkCode() } }
                .disabled(model.parsedCode == nil || model.phase == .checking)
        } header: {
            Text("Route code")
        } footer: {
            Text("From your school or the bus. You'll see bus tracking after the school approves.")
        }
        .disabled(model.fieldsLocked)
        .onChange(of: model.codeText) { model.codeEdited() }
    }

    @ViewBuilder private var phaseSection: some View {
        switch model.phase {
        case .enterCode:
            EmptyView()
        case .checking:
            Section { ProgressView("Checking the code…") }
        case .problem(let problem):
            Section {
                OutcomeNotice(outcome: .problem(problem), purpose: .routeEnrollment)
                SchoolHelpLink()
            }
        case .signedOut:
            Section { OutcomeNotice(outcome: .signedOut) }
        case .failed:
            Section {
                Text("Couldn't check the code. Check your connection and try again.").font(AppFonts.callout)
                SchoolHelpLink()
            }
        case let .form(_, preview):
            requestForm(preview)
        }
    }

    @ViewBuilder private func requestForm(_ preview: InvitationPreview) -> some View {
        Section {
            Text(preview.routeLabel).font(AppFonts.headline)
            Text(preview.towardSchool ? "To school" : "From school").foregroundStyle(AppColors.textSecondary)
            Text("Code valid until \(preview.expiresAt.formatted(date: .abbreviated, time: .shortened))")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
        }
        accountSection(preview)
        Section {
            TextField("Student's name", text: $model.studentName).textContentType(.name)
                .focused($focusedField, equals: .student)
                .tabInputVisibility()
            TextField("Home address", text: $model.address).textContentType(.fullStreetAddress)
                .focused($focusedField, equals: .address)
                .tabInputVisibility()
        } header: {
            Text("Student")
        } footer: {
            Text("Only school staff see the address. It's used to check the right stop.")
        }
        .disabled(model.fieldsLocked)
        .onChange(of: model.studentName) { model.edited() }
        .onChange(of: model.address) { model.edited() }
        Section(preview.towardSchool ? "Pickup stop" : "Drop-off stop") {
            ForEach(preview.stops) { stop in
                choiceRow(stop.label, detail: stop.instructions, selected: model.stop == .stop(stop.id)) {
                    model.stop = .stop(stop.id)
                    model.edited()
                }
            }
            choiceRow("None of these fit", detail: "The school will choose", selected: model.stop == .schoolChooses) {
                model.stop = .schoolChooses
                model.edited()
            }
        }
        .disabled(model.fieldsLocked)
        Section("Note for the school (optional)") {
            TextField("Note", text: $model.note, axis: .vertical)
                .focused($focusedField, equals: .note)
                .tabInputVisibility()
        }
        .disabled(model.fieldsLocked)
        .onChange(of: model.note) { model.edited() }
        submissionSection
    }

    @ViewBuilder private func accountSection(_ preview: InvitationPreview) -> some View {
        Section("Signed-in account") {
            Text(preview.applicantAccount?.displayName ?? "Name unavailable")
            if let email = preview.applicantAccount?.verifiedEmail {
                Text("Verified email: \(email)")
            } else {
                Text("Verified email is unavailable here. The school must verify your identity separately.")
                    .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            }
            Text(model.relationship?.title ?? "Choose your relationship")
                .font(AppFonts.callout)
        }
        if model.relationship == .guardian {
            Section("Your name") {
                TextField("Your own name", text: $model.applicantName).textContentType(.name)
                    .focused($focusedField, equals: .applicant)
                    .tabInputVisibility()
            }
            .disabled(model.fieldsLocked)
            .onChange(of: model.applicantName) { model.edited() }
        }
    }

    private var submissionSection: some View {
        Section {
            VStack(spacing: AppSpacing.md) {
                Button {
                    Task { await model.send() }
                } label: {
                    Text(model.sending ? "Sending…" : "Send request")
                }
                .buttonStyle(.primary)
                .disabled(!model.canSend)
                if model.fieldsLocked {
                    Text("Your submitted details are locked until we confirm the result. "
                         + "Retry sends this exact request.")
                        .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
                }
            }
            if let outcome = model.outcome, outcome != .sent {
                OutcomeNotice(outcome: outcome, purpose: .routeEnrollment, retryTitle: "Retry sending this request",
                              retryEnabled: model.canRetry) {
                    Task { await model.retryPendingSubmission() }
                }
                .id(Self.outcomeAnchor)
                SchoolHelpLink()
            }
        }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
    }

    private static let outcomeAnchor = "outcome"

    private func choiceRow(_ title: String, detail: String?, selected: Bool,
                           action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: AppSpacing.sm) {
                Image(systemName: selected ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(selected ? AppColors.brandText : AppColors.textSecondary)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                    Text(title).foregroundStyle(AppColors.textPrimary)
                    if let detail { Text(detail).font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary) }
                }
            }
            .frame(minHeight: AppSpacing.touchTarget)
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var sentSection: some View {
        Section {
            Label("Request sent", systemImage: "checkmark.circle").font(AppFonts.headline)
            if let submitted = model.submittedRequest {
                Text(submitted.studentName).font(AppFonts.headline)
                Text(submitted.relationship?.title ?? "Relationship awaiting school verification")
            }
            if case let .form(_, preview) = model.phase {
                Text("\(preview.routeLabel) · \(preview.towardSchool ? "To school" : "From school")")
            }
            Text("The school has your request. You'll be able to track the bus once it's approved.")
            Text("Until then, this account can't see the bus.")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            Text("My requests shows the submitted date and the school's decision.")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            NavigationLink("View my requests") {
                RequestsView(model: model.makeRequestsModel(), onViewTrips: onViewTrips)
            }
            Button("Start another request") { model.startAnotherRequest() }
                .buttonStyle(.secondary)
        }
    }
}
