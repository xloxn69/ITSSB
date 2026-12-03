@preconcurrency import ConvexMobile
import Foundation
import UIKit

/// Long-lived dependencies, built once per process (docs/06 §3, §8: one
/// Convex client for the process).
@MainActor
struct AppEnvironment {
    let session: SessionStore
    let source: any LiveRunSource
    let notifications: any NotificationSource
    /// Nil without sign-in and in fixture mode: screenshots never touch OS notification settings.
    var registrar: PushRegistrar?
    var initialTab: AppTab = .track
    /// I01 Welcome before sign-in. Off only for sign-in screenshot scenarios.
    var showsWelcome = true
    /// Join a route, link a student, check in (docs/09). Nil only in previews that don't need it.
    var enrollment: (any EnrollmentSource)?
    var schoolContact: (any SchoolContactSource)?
    #if DEBUG
    var enrollmentScreen: FamilyScreen?
    #endif

    static func make(configuration: AppConfiguration = .fromBundle(),
                     arguments: [String] = ProcessInfo.processInfo.arguments) -> AppEnvironment {
        #if DEBUG
        if let preview = previewEnvironment(arguments: arguments) { return preview }
        #endif
        let deploymentUrl = configuration.convexURL?.absoluteString ?? "http://127.0.0.1:1"
        guard let publishableKey = configuration.clerkPublishableKey else {
            // No Clerk key in this build: say sign-in isn't set up; never call Clerk.
            let client = ConvexClientWithAuth(deploymentUrl: deploymentUrl, authProvider: UnconfiguredAuthProvider())
            let querying = ConvexClientQuerying(client: client)
            return AppEnvironment(session: SessionStore(auth: UnconfiguredAuthSession()),
                                  source: ConvexLiveRunSource(client: querying),
                                  notifications: ConvexNotificationSource(queries: querying, commands: querying),
                                  enrollment: ConvexEnrollmentSource(client: client))
        }
        let backend = ClerkSDKBackend(publishableKey: publishableKey)
        let provider = ClerkConvexTokenProvider { backend }
        let client = ConvexClientWithAuth(deploymentUrl: deploymentUrl, authProvider: provider)
        let querying = ConvexClientQuerying(client: client)
        let convex = ConvexClientAuth(client: client, querying: querying) { provider.forcedRefreshes }
        let auth = ClerkAuthSession(backend: backend, convex: convex, marker: DefaultsSignOutMarker())
        let notifications = ConvexNotificationSource(queries: querying, commands: querying)
        #if DEBUG
        let pushEnvironment = PushEnvironment.sandbox
        #else
        let pushEnvironment = PushEnvironment.production
        #endif
        let registrar = PushRegistrar(source: notifications, authorizing: SystemPushAuthorizing(),
                                      environment: pushEnvironment) {
            UIApplication.shared.registerForRemoteNotifications()
        }
        let session = SessionStore(auth: auth)
        // While still signed in: drop a pending notification tap and stop this
        // phone receiving the account's pushes.
        NotificationRouter.wireSignOut(session, router: .shared) { await registrar.deactivate() }
        // Read marks aren't account-scoped: every sign-out path clears them (I20).
        let clearRouter = session.clearAccountState
        session.clearAccountState = {
            clearRouter?()
            AlertReadMarks().clear()
        }
        return AppEnvironment(session: session, source: ConvexLiveRunSource(client: querying),
                              notifications: notifications, registrar: registrar,
                              enrollment: ConvexEnrollmentSource(client: client),
                              schoolContact: ConvexSchoolContactSource(client: querying))
    }

    #if DEBUG
    /// `-ITSSBScenario stale` launches with fictional tracking data for that screen state;
    /// `-ITSSBAuthScenario signInCode` launches on that sign-in state.
    static func scenario(from arguments: [String]) -> PreviewScenario? {
        value(after: "-ITSSBScenario", in: arguments).flatMap(PreviewScenario.init(rawValue:))
    }

    static func authScenario(from arguments: [String]) -> PreviewAuthScenario? {
        value(after: "-ITSSBAuthScenario", in: arguments).flatMap(PreviewAuthScenario.init(rawValue:))
    }

    private static func value(after flag: String, in arguments: [String]) -> String? {
        guard let index = arguments.firstIndex(of: flag), index + 1 < arguments.count else { return nil }
        return arguments[index + 1]
    }

    private static func previewEnvironment(arguments: [String]) -> AppEnvironment? {
        let schoolContact = value(after: "-ITSSBSchoolContact", in: arguments)
            .flatMap(PreviewSchoolContact.Kind.init(rawValue:)).map(PreviewSchoolContact.init)
        // `home` opens My Route itself; any other value opens that screen.
        if let name = value(after: "-ITSSBEnrollmentScreen", in: arguments),
           name == "home" || FamilyScreen(rawValue: name) != nil {
            let screen = FamilyScreen(rawValue: name)
            let variant = value(after: "-ITSSBEnrollmentVariant", in: arguments)
                .flatMap(PreviewEnrollmentSource.Variant.init(rawValue:)) ?? .normal
            return AppEnvironment(session: SessionStore(auth: PreviewAuthSession()),
                                  source: PreviewLiveRunSource(scenario: scenario(from: arguments) ?? .live),
                                  notifications: PreviewNotificationSource(scenario: .live), initialTab: .route,
                                  enrollment: PreviewEnrollmentSource(variant: variant),
                                  schoolContact: schoolContact, enrollmentScreen: screen)
        }
        if let auth = authScenario(from: arguments) {
            let session = SessionStore(auth: PreviewAuthSession(configured: auth != .notConfigured))
            auth.apply(to: session)
            return AppEnvironment(session: session, source: PreviewLiveRunSource(scenario: .live),
                                  notifications: PreviewNotificationSource(scenario: .live),
                                  initialTab: auth == .account ? .account : .track,
                                  showsWelcome: auth == .welcome,
                                  enrollment: DebugLaunch.value(after: "-ITSSBTestInvitation", in: arguments) == nil
                                    ? nil : PreviewEnrollmentSource(),
                                  schoolContact: schoolContact)
        }
        if let scenario = scenario(from: arguments) {
            // `-ITSSBTab alerts` opens on the Alerts tab, for screenshots.
            let tab: AppTab = value(after: "-ITSSBTab", in: arguments) == "alerts" ? .alerts : .track
            let variant = value(after: "-ITSSBEnrollmentVariant", in: arguments)
                .flatMap(PreviewEnrollmentSource.Variant.init(rawValue:))
                ?? (scenario == .accessUnavailable ? .empty : .normal)
            return AppEnvironment(session: SessionStore(auth: PreviewAuthSession()),
                                  source: PreviewLiveRunSource(
                                    scenario: scenario.isPreferenceRecovery ? .live : scenario),
                                  notifications: scenarioNotifications(scenario), initialTab: tab,
                                  enrollment: PreviewEnrollmentSource(variant: variant), schoolContact: schoolContact)
        }
        return nil
    }
    private static func scenarioNotifications(_ scenario: PreviewScenario) -> any NotificationSource {
        if scenario == .tripUpdates || scenario == .tripUpdateRetry {
            return PreviewTripUpdateSource(lostAnswer: scenario == .tripUpdateRetry)
        }
        if scenario.isPreferenceRecovery { return PreviewAlertRecoverySource(scenario: scenario) }
        return PreviewNotificationSource(scenario: scenario)
    }
    #endif
}

/// The session when no identity provider is configured in this build.
@MainActor
final class UnconfiguredAuthSession: AuthSession {
    let isConfigured = false
    var accountLabel: String? { nil }
    var accountId: String? { nil }
    func restore() async throws -> Bool { false }
    func sendEmailCode(to email: String) async throws { throw AuthError.notConfigured }
    func resendEmailCode() async throws { throw AuthError.notConfigured }
    func verifyEmailCode(_ code: String) async throws { throw AuthError.notConfigured }
    func signInWithApple() async throws { throw AuthError.notConfigured }
    func signOut() async {}
}

/// Convex auth provider for a build without sign-in: every attempt fails, so the
/// client stays unauthenticated and the backend returns `access_unavailable`.
struct UnconfiguredAuthProvider: AuthProvider {
    struct NotConfigured: Error {}

    func login(onIdToken: @Sendable @escaping (String?) -> Void) async throws -> String { throw NotConfigured() }
    func loginFromCache(onIdToken: @Sendable @escaping (String?) -> Void) async throws -> String {
        throw NotConfigured()
    }
    func logout() async throws {}
    func extractIdToken(from authResult: String) -> String { authResult }
}

#if DEBUG
/// For previews and scenario screenshots only: every call succeeds instantly.
@MainActor
final class PreviewAuthSession: AuthSession {
    let isConfigured: Bool
    var accountLabel: String? { "sam.example@example.com" }
    var accountId: String? { "fictional-account" }

    init(configured: Bool = true) {
        isConfigured = configured
    }

    func restore() async throws -> Bool { true }
    func sendEmailCode(to email: String) async throws {}
    func resendEmailCode() async throws {}
    func verifyEmailCode(_ code: String) async throws {}
    func signInWithApple() async throws {}
    func signOut() async {}
}

/// Each sign-in screen state, for previews and `-ITSSBAuthScenario` screenshots.
enum PreviewAuthScenario: String, CaseIterable {
    case welcome
    case notConfigured
    case restoring
    case restoreFailed
    case email
    case emailInvalid
    case sending
    case code
    case codeWrong
    case trackingRejected
    case account

    @MainActor
    func apply(to session: SessionStore) {
        let code = SignInStep.code(email: "sam.example@example.com")
        switch self {
        case .notConfigured: session.preset(state: .signedOut(.signInUnavailable))
        case .restoring: session.preset(state: .restoring)
        case .restoreFailed: session.preset(state: .restoreFailed)
        case .welcome, .email: session.preset(state: .signedOut(.notSignedIn))
        case .emailInvalid: session.preset(state: .signedOut(.notSignedIn), message: .invalidEmail)
        case .sending: session.preset(state: .signedOut(.notSignedIn), isWorking: true)
        case .code: session.preset(state: .signedOut(.notSignedIn), step: code, resendIn: 24)
        case .codeWrong: session.preset(state: .signedOut(.notSignedIn), step: code, message: .invalidCode, resendIn: 0)
        case .trackingRejected: session.preset(state: .signedOut(.notSignedIn), message: .trackingRejected)
        case .account: session.preset(state: .signedIn)
        }
    }
}
#endif
