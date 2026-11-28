import ITSSBDesignSystem
import SwiftUI

/// When I01 Welcome comes before sign-in: only for a signed-out person who
/// hasn't started signing in. A sign-in in progress, an error to read, a
/// signed-in person, or a build without sign-in never sees it.
enum WelcomeGate {
    static func shows(state: SessionState, step: SignInStep, message: String?, isWorking: Bool,
                      dismissed: Bool) -> Bool {
        !dismissed && state == .signedOut(.notSignedIn) && step == .email && message == nil && !isWorking
    }
}

/// I01: what the app does, then Get started or Sign in. Shows no bus data.
struct WelcomeView: View {
    let onContinue: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The feature icons' circles grow with the text.
    @ScaledMetric(relativeTo: .body) private var iconSize = AppSpacing.xxl

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.xl) {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    BrandMark()
                    Text("Your school bus, honestly")
                        .font(AppFonts.largeTitle)
                        .foregroundStyle(AppColors.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                VStack(alignment: .leading, spacing: AppSpacing.lg) {
                    point(AppSymbols.fresh, "See where the bus last reported its location, and how long ago.")
                    point("bell.badge", "Get an alert when the bus is getting close to your stop.")
                    point(AppSymbols.noAccess, "Your school approves who can see each route. Nobody else can.")
                }
                Text("An arrival time is an estimate. An old location always says it's old.")
                    .font(AppFonts.callout)
                    .foregroundStyle(AppColors.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                // At accessibility text sizes the actions scroll with the text, so nothing hides behind them.
                if typeSize.isAccessibilitySize { actions }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(AppSpacing.screen)
            .padding(.top, AppSpacing.xxl)
        }
        .safeAreaInset(edge: .bottom) {
            if !typeSize.isAccessibilitySize {
                actions
                    .padding(AppSpacing.screen)
                    .background(AppColors.background)
            }
        }
        .background(AppColors.background)
    }

    private var actions: some View {
        VStack(spacing: AppSpacing.sm) {
            Button("Get started", action: onContinue)
                .buttonStyle(.primary)
            Button("Sign in", action: onContinue)
                .buttonStyle(.secondary)
            Text("New here? Use your email. Your school approves access before you see a bus.")
                .font(AppFonts.footnote)
                .foregroundStyle(AppColors.textSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func point(_ systemImage: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: AppSpacing.md) {
            Image(systemName: systemImage)
                .font(AppFonts.body)
                .foregroundStyle(AppColors.textPrimary)
                .frame(width: iconSize, height: iconSize)
                .background(AppColors.brandWash, in: .circle)
                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + AppSpacing.xs }
                .accessibilityHidden(true)
            Text(text)
                .font(AppFonts.body)
                .foregroundStyle(AppColors.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

#Preview { WelcomeView {} }
