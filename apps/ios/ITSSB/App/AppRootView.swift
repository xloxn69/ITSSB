import ITSSBDesignSystem
import SwiftUI

/// Chooses session restoration, sign-in, or the signed-in tabs (docs/06 §3–4).
/// Tracking exists only while signed in, so signing out ends its subscriptions.
struct AppRootView: View {
    @Bindable var session: SessionStore
    let source: any LiveRunSource
    let notifications: any NotificationSource
    var registrar: PushRegistrar?
    var initialTab: AppTab = .track
    var enrollment: (any EnrollmentSource)?
    var enrollmentScreen: FamilyScreen?
    /// False for sign-in screenshot scenarios that start past Welcome.
    var showsWelcome = true
    var schoolContact: (any SchoolContactSource)?
    /// Once per launch: "Sign in again" from Track goes straight to sign-in.
    @State private var welcomeDismissed = false

    var body: some View {
        Group {
            switch session.state {
            case .restoring:
                VStack(spacing: AppSpacing.lg) {
                    BrandMark()
                    ProgressView("Restoring your session…")
                        .font(AppFonts.body)
                        .foregroundStyle(AppColors.textSecondary)
                        .tint(AppColors.textSecondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            case .restoreFailed:
                RestoreFailedView { Task { await session.restore() } }
            case .signedOut(.signInUnavailable):
                SignInNotConfiguredView()
            case .signedOut(.notSignedIn):
                if WelcomeGate.shows(state: session.state, step: session.step, message: session.message,
                                     isWorking: session.isWorking, dismissed: welcomeDismissed || !showsWelcome) {
                    WelcomeView { welcomeDismissed = true }
                } else {
                    SignInView(session: session)
                        .safeAreaInset(edge: .top) {
                            if session.invitation != nil {
                                Text("Sign in to review your school invitation.")
                                    .font(AppFonts.callout)
                                    .foregroundStyle(AppColors.textSecondary)
                                    .padding(AppSpacing.md)
                            }
                        }
                }
            case .signedIn:
                SignedInTabs(source: source, notifications: notifications, registrar: registrar,
                             session: session, initialTab: initialTab,
                             enrollment: enrollment, enrollmentScreen: enrollmentScreen,
                             invitation: $session.invitation) {
                    Task { await session.signOut() }
                }
                .id(session.accountId)
                .environment(\.schoolContactSource, schoolContact)
                .onAppear { welcomeDismissed = true }
            }
        }
        .background(AppColors.background)
        .onOpenURL { url in
            receiveInvitation(url, allowedHosts: EnrollmentLinks.allowedHosts.subtracting(["example.invalid"]))
        }
        .task {
            #if DEBUG
            if let link = DebugLaunch.value(after: "-ITSSBTestInvitation"), let url = URL(string: link) {
                receiveInvitation(url, allowedHosts: ["example.invalid"])
            }
            // Hold the fictional restoring state for capture instead of advancing to Track.
            if AppEnvironment.authScenario(from: ProcessInfo.processInfo.arguments) == .restoring { return }
            #endif
            if session.state == .restoring { await session.restore() }
        }
    }
    private func receiveInvitation(_ url: URL, allowedHosts: Set<String>) {
        guard let received = SchoolInvitation(url: url, allowedHosts: allowedHosts) else { return }
        session.invitation = received
        welcomeDismissed = true
    }
}
