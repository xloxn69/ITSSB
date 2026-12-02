import ITSSBDesignSystem
import SwiftUI

struct RequestsView: View {
    @State var model: RequestsViewModel
    var onJoin: (() -> Void)?
    var onLink: (() -> Void)?
    var onViewTrips: (() -> Void)?
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }
    @Environment(\.tabRefresh) private var tabRefresh
    @State private var attempt = 0
    @State private var foreground = ForegroundRefresh()
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        content
            .navigationTitle("My requests")
            .task(id: tabIsActive ? attempt : nil) {
                if tabIsActive { await model.watch() }
            }
            .onChange(of: tabRefresh) { if tabIsActive, model.state == .failed { attempt += 1 } }
            .onChange(of: scenePhase) { _, phase in
                if foreground.shouldRefresh(on: phase), model.state == .failed { attempt += 1 }
            }
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ProgressView("Loading your requests…").frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed:
            FitOrScroll {
                EmptyStateView("Couldn't load your requests", symbol: AppSymbols.failed,
                               detail: "Check your connection. Retrying this list won't send another request.",
                               tint: AppColors.statusOffline, action: ("Try again", { attempt += 1 }))
            }
        case .signedOut:
            FitOrScroll {
                EmptyStateView("Signed out", symbol: AppSymbols.signedOut,
                               detail: "Sign in again to see your requests.")
            }
        case .ready(let snapshot) where snapshot.enrollment.isEmpty && snapshot.links.isEmpty:
            FitOrScroll {
                VStack(spacing: AppSpacing.md) {
                    EmptyStateView("No requests yet", symbol: "tray",
                                   detail: "Use the route or guardian code the school gave you.")
                    if let onJoin { Button("Join a route", action: onJoin).buttonStyle(.primary) }
                    if let onLink { Button("Link a student", action: onLink).buttonStyle(.secondary) }
                    RequestSchoolHelp(details: "I need help getting a route or guardian invitation.")
                }
            }
        case .ready(let snapshot):
            List {
                if !snapshot.enrollment.isEmpty {
                    Section("Routes") {
                        ForEach(snapshot.enrollment) { RequestRow(item: $0, onViewTrips: onViewTrips) }
                    }
                }
                if !snapshot.links.isEmpty {
                    Section("Guardian links") {
                        ForEach(snapshot.links) { LinkRow(item: $0, onViewTrips: onViewTrips) }
                    }
                }
            }
            .crosswalkList()
            .accessibilityIdentifier("family-requests-list")
        }
    }
}

/// The school has not supplied contact details; share only this request through its usual channel.
struct RequestSchoolHelp: View {
    let details: String

    var body: some View {
        DisclosureGroup("Ask the school for help") {
            Text("Contact your school's office using its usual phone number, email or family portal. "
                 + "ITSSB doesn't have the school's contact details.")
                .font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
            ShareLink("Share request details", item: details)
                .buttonStyle(.borderless)
            Text("Choose the school's contact yourself. Sharing doesn't change or resend your request.")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
        }
    }
}
