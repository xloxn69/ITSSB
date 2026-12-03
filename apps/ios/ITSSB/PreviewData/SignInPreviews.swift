import SwiftUI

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
