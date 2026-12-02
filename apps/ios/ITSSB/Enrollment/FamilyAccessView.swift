import ITSSBDesignSystem
import SwiftUI

/// An authorized empty assignment list is setup, not a denied tracking subscription.
/// Request decisions do not grant access; the assignment subscription does that.
struct FamilyAccessView: View {
    @State var model: RequestsViewModel
    let onOpen: (FamilyScreen) -> Void
    let onReload: () -> Void
    let onSignIn: () -> Void
    var connectionLost = false
    @State private var attempt = 0
    @State private var foreground = ForegroundRefresh()
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }
    @Environment(\.tabRefresh) private var tabRefresh

    var body: some View {
        Group {
            if tabIsActive {
                ScrollView {
                    VStack(alignment: .leading, spacing: AppSpacing.xl) {
                        VStack(alignment: .leading, spacing: AppSpacing.md) { requestStatus }
                        if model.state != .signedOut {
                            FamilyInvitationActions(onOpen: onOpen)
                            Button("Reload approved trips", action: onReload).buttonStyle(.secondary)
                            RequestSchoolHelp(
                                details: "I need help getting approved school-bus access or checking my request.")
                        }
                    }
                    .padding(AppSpacing.screen)
                }
                .background(AppColors.background)
                .accessibilityIdentifier("family-access-setup")
            }
        }
        .task(id: tabIsActive ? attempt : nil) {
            if tabIsActive { await model.watch() }
        }
        .onChange(of: tabRefresh) { if tabIsActive, model.state == .failed { attempt += 1 } }
        .onChange(of: scenePhase) { _, phase in
            if foreground.shouldRefresh(on: phase), tabIsActive, model.state == .failed { attempt += 1 }
        }
    }

    @ViewBuilder private var requestStatus: some View {
        switch model.state {
        case .loading:
            Text("No approved trips").font(AppFonts.title)
            ProgressView("Checking your requests…")
        case .failed:
            Text("Couldn't check your requests").font(AppFonts.title)
            Text("Your connection may be interrupted. Check existing requests before sending another.")
                .font(AppFonts.body)
            Button("Try requests again") { attempt += 1 }.buttonStyle(.primary)
        case .signedOut:
            EmptyStateView("You're signed out", symbol: AppSymbols.signedOut,
                           detail: "Sign in again to see your requests.", action: ("Sign in again", onSignIn))
        case .ready(let snapshot):
            let waiting = snapshot.enrollment.filter { $0.status == .pending }.count
                + snapshot.links.filter { $0.status == .pending }.count
            if connectionLost {
                Text("Can't confirm request updates").font(AppFonts.title)
                Text("Your phone is reconnecting. My requests shows the last received decision; it may have changed.")
                    .font(AppFonts.body)
            } else {
                Text(waiting > 0 ? "Waiting for the school" : "No approved trips").font(AppFonts.title)
                Text(waiting > 0
                     ? "The school is reviewing your request. Tracking will appear when an approved trip is available."
                     : "Your school needs to approve a route or guardian link before tracking starts.")
                    .font(AppFonts.body)
            }
            Button("View my requests") { onOpen(.requests) }.buttonStyle(.primary)
        }
    }
}

private struct FamilyInvitationActions: View {
    let onOpen: (FamilyScreen) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            Text("Have an invitation?").font(AppFonts.headline)
            invitation("Join a route",
                       detail: "For a student or guardian with a route invitation from the school.",
                       destination: .join)
            invitation("Link a student",
                       detail: "For a parent or guardian with a one-use student code from the school.",
                       destination: .link)
        }
    }

    @ViewBuilder
    private func invitation(_ title: String, detail: String, destination: FamilyScreen) -> some View {
        let identifier = destination == .link ? "family-invitation-link" : "family-invitation-join"
        if dynamicTypeSize.isAccessibilitySize {
            // Keep the whole action visible and tappable while its explanation wraps below it.
            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                Button(title) { onOpen(destination) }
                    .buttonStyle(.secondary)
                    .accessibilityIdentifier(identifier)
                invitationDetail(detail)
            }
        } else {
            Button { onOpen(destination) } label: {
                HStack(spacing: AppSpacing.md) {
                    VStack(alignment: .leading, spacing: AppSpacing.xs) {
                        Text(title)
                            .font(AppFonts.headline)
                            .foregroundStyle(AppColors.textPrimary)
                        invitationDetail(detail)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: AppSymbols.chevron)
                        .font(AppFonts.footnote)
                        .foregroundStyle(AppColors.textSecondary)
                        .accessibilityHidden(true)
                }
                .frame(minHeight: AppSpacing.touchTarget)
                .cardStyle()
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(title)
            .accessibilityHint(detail)
            .accessibilityIdentifier(identifier)
        }
    }

    private func invitationDetail(_ detail: String) -> some View {
        Text(detail)
            .font(AppFonts.callout)
            .foregroundStyle(AppColors.textSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

struct TrackAccessUnavailableView: View {
    let model: TrackViewModel
    var onOpen: ((FamilyScreen) -> Void)?

    var body: some View {
        VStack(spacing: AppSpacing.md) {
            EmptyStateView(model.requestedTripUnavailable ? "Trip no longer available" : "Tracking not available",
                           symbol: AppSymbols.noAccess,
                           detail: model.requestedTripUnavailable
                               ? "This trip is no longer available for your account. "
                                 + "Choose your current approved trips."
                               : "This account can't access the requested trip. "
                                 + "Your school can review or restore access.",
                           action: (model.requestedTripUnavailable
                                    ? "Show my current trips" : "Reload approved trips", { model.retry() }))
            if let onOpen {
                Button("View my requests") { onOpen(.requests) }.buttonStyle(.secondary)
                FamilyInvitationActions(onOpen: onOpen)
            }
            RequestSchoolHelp(details: "I need help restoring my approved school-bus access.")
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, AppSpacing.screen)
    }
}
