import AuthenticationServices
import ITSSBDesignSystem
import SwiftUI

/// I02 email sign-in and I03 code verification, plus Sign in with Apple.
/// Signing in proves who someone is; what they may see is decided by the school.
struct SignInView: View {
    let session: SessionStore
    @State private var email = ""
    @State private var code = ""
    @FocusState private var focused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.xl) {
                header
                switch session.step {
                case .email: emailStep
                case .code(let address): codeStep(address)
                }
            }
            .padding(AppSpacing.screen)
            .padding(.top, AppSpacing.xxl)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(AppColors.background)
        // VoiceOver hears a sign-in error already on screen when it opens.
        .onAppear(perform: announceMessage)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            BrandMark()
            Text("Sign in")
                .font(AppFonts.largeTitle)
                .foregroundStyle(AppColors.textPrimary)
            EnvironmentBadge()
            Text("Bus locations are shown only to students and guardians your school has approved.")
                .font(AppFonts.body)
                .foregroundStyle(AppColors.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var emailStep: some View {
        VStack(alignment: .leading, spacing: AppSpacing.lg) {
            field("Email address", prompt: "name@example.com", text: $email)
                .keyboardType(.emailAddress)
                .textContentType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.continue)
                .onSubmit(sendCode)
            errorBanner
            PrimaryButton(title: "Email me a code", isWorking: session.isWorking, action: sendCode)
            HStack(spacing: AppSpacing.md) {
                Rectangle().fill(AppColors.border).frame(height: AppStroke.hairline)
                Text("or").font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
                Rectangle().fill(AppColors.border).frame(height: AppStroke.hairline)
            }
            .accessibilityHidden(true)
            AppleSignInButton {
                Task { await session.signInWithApple() }
            }
            .frame(height: AppSpacing.buttonHeight)
            .disabled(session.isWorking)
        }
    }

    private func codeStep(_ address: String) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.lg) {
            Text("Enter the code we sent to \(address).")
                .font(AppFonts.body)
                .foregroundStyle(AppColors.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            field("Code", prompt: "6-digit code", text: $code, font: AppFonts.title.monospacedDigit())
                .keyboardType(.numberPad)
                .textContentType(.oneTimeCode)
                .onSubmit(verify)
            errorBanner
            PrimaryButton(title: "Verify and sign in", isWorking: session.isWorking, action: verify)
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let wait = session.resendAvailableAt.map { Int($0.timeIntervalSince(context.date).rounded(.up)) } ?? 0
                Button(wait > 0 ? "Send a new code in \(wait)s" : "Send a new code") {
                    Task { await session.resendCode() }
                }
                .buttonStyle(.secondary)
                .disabled(wait > 0 || session.isWorking)
            }
            Button("Use a different email") {
                code = ""
                session.changeEmail()
            }
            .buttonStyle(.secondary)
            .disabled(session.isWorking)
        }
    }

    /// A sign-in problem, right under the field it is about.
    @ViewBuilder private var errorBanner: some View {
        if let message = session.message {
            Banner(message, tone: .stale, symbol: "exclamationmark.circle.fill")
                .accessibilityAddTraits(.isStaticText)
        }
    }

    /// A labeled field: the label stays visible above it while typing.
    private func field(_ title: String, prompt: String, text: Binding<String>,
                       font: Font = AppFonts.body) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            Text(title)
                .font(AppFonts.subheadline.weight(.semibold))
                .foregroundStyle(AppColors.textSecondary)
                .accessibilityHidden(true)
            TextField(title, text: text, prompt: Text(prompt).foregroundStyle(AppColors.textTertiary))
                .font(font)
                .foregroundStyle(AppColors.textPrimary)
                .padding(.horizontal, AppSpacing.md)
                .frame(minHeight: AppSpacing.buttonHeight)
                .background(AppColors.surface, in: .rect(cornerRadius: AppRadius.md, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: AppRadius.md, style: .continuous)
                    .strokeBorder(focused ? AppColors.textPrimary : AppColors.borderStrong,
                                  lineWidth: focused ? AppStroke.ring : AppStroke.hairline))
                .focused($focused)
                .disabled(session.isWorking)
        }
    }

    private func sendCode() {
        Task {
            await session.submitEmail(email)
            announceMessage()
        }
    }

    private func verify() {
        Task {
            await session.submitCode(code)
            announceMessage()
        }
    }

    /// Announced after every attempt, so a repeated error is heard again even if its words didn't change.
    private func announceMessage() {
        if let message = session.message { AccessibilityNotification.Announcement(message).post() }
    }
}

private struct PrimaryButton: View {
    let title: String
    let isWorking: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: AppSpacing.sm) {
                if isWorking { ProgressView().tint(AppColors.textPrimary) }
                Text(isWorking ? "Please wait…" : title)
            }
        }
        .buttonStyle(.primary)
        .disabled(isWorking)
    }
}

/// The ITSSB mark: a dark bus on a school-bus-yellow tile, as in the app icon.
struct BrandMark: View {
    var body: some View {
        Image(systemName: AppSymbols.bus)
            .font(AppFonts.title)
            .foregroundStyle(AppColors.onBrand)
            .padding(AppSpacing.md)
            .background(AppColors.brand, in: .rect(cornerRadius: AppRadius.md, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// Apple's own Sign in with Apple button (required styling), adapting to light and dark.
private struct AppleSignInButton: UIViewRepresentable {
    @Environment(\.colorScheme) private var colorScheme
    let action: () -> Void

    func makeUIView(context: Context) -> ASAuthorizationAppleIDButton {
        let button = ASAuthorizationAppleIDButton(type: .signIn, style: colorScheme == .dark ? .white : .black)
        button.cornerRadius = AppRadius.md
        button.addTarget(context.coordinator, action: #selector(Coordinator.tapped), for: .touchUpInside)
        return button
    }

    func updateUIView(_ uiView: ASAuthorizationAppleIDButton, context: Context) {
        context.coordinator.action = action
    }

    func makeCoordinator() -> Coordinator { Coordinator(action: action) }

    final class Coordinator: NSObject {
        var action: () -> Void
        init(action: @escaping () -> Void) { self.action = action }
        @objc func tapped() { action() }
    }
}

/// I22 (first part): who is signed in, display settings (I24), and sign out.
/// Delete account is not built yet (docs/06 §13).
struct AccountView: View {
    let session: SessionStore
    var onClose: (() -> Void)?
    @State private var confirmingSignOut = false
    @State private var path: [AccountScreen] = AccountView.initialPath

    enum AccountScreen: Hashable { case display, profile }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section("Signed in as") {
                    Text(session.accountLabel ?? "Your account")
                        .font(AppFonts.body)
                        .foregroundStyle(AppColors.textPrimary)
                }
                Section {
                    NavigationLink(value: AccountScreen.profile) {
                        Label("Profile", systemImage: "person.text.rectangle")
                    }
                    NavigationLink(value: AccountScreen.display) {
                        Label("Display and accessibility", systemImage: "textformat.size")
                    }
                    .font(AppFonts.body)
                }
                Section("This build") {
                    EnvironmentBadge()
                    Text(BuildInfo.fromBundle().summary)
                        .font(AppFonts.footnote)
                        .foregroundStyle(AppColors.textSecondary)
                        .textSelection(.enabled)
                }
                Section {
                    Button("Sign out", role: .destructive) { confirmingSignOut = true }
                        .font(AppFonts.body)
                } footer: {
                    Text("Signing out hides bus information on this phone until you sign in again.")
                        .font(AppFonts.footnote)
                }
            }
            .crosswalkList()
            .navigationTitle("Account")
            .toolbar {
                if let onClose {
                    ToolbarItem(placement: .topBarTrailing) { Button("Done", action: onClose) }
                }
            }
            .navigationDestination(for: AccountScreen.self) { screen in
                switch screen {
                case .display: DisplaySettingsView()
                case .profile: ProfileView(profile: ProfileStore(account: session.accountLabel))
                }
            }
            .confirmationDialog("Sign out of ITSSB?", isPresented: $confirmingSignOut, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) {
                    // This account's profile doesn't stay on the phone (I04). Read marks clear on any sign-out.
                    ProfileStore(account: session.accountLabel).clear()
                    Task { await session.signOut() }
                }
            }
        }
    }
}

extension AccountView {
    /// `-ITSSBOpen display` opens I24 directly, for screenshots.
    static var initialPath: [AccountScreen] {
        #if DEBUG
        switch DebugLaunch.opens {
        case "display": [.display]
        case "profile": [.profile]
        default: []
        }
        #else
        []
        #endif
    }
}

#if DEBUG
@MainActor
private func authPreview(_ scenario: PreviewAuthScenario) -> some View {
    let session = SessionStore(auth: PreviewAuthSession(configured: scenario != .notConfigured))
    scenario.apply(to: session)
    return AppRootView(session: session, source: PreviewLiveRunSource(scenario: .live),
                       notifications: PreviewNotificationSource(), initialTab: scenario == .account ? .account : .track,
                       showsWelcome: scenario == .welcome)
}

#Preview("Welcome") { authPreview(.welcome) }
#Preview("Email") { authPreview(.email) }
#Preview("Email invalid") { authPreview(.emailInvalid) }
#Preview("Sending") { authPreview(.sending) }
#Preview("Code") { authPreview(.code) }
#Preview("Code wrong") { authPreview(.codeWrong) }
#Preview("Tracking rejected") { authPreview(.trackingRejected) }
#Preview("Restore failed") { authPreview(.restoreFailed) }
#Preview("Not configured") { authPreview(.notConfigured) }
#Preview("Account") { authPreview(.account) }
#endif
