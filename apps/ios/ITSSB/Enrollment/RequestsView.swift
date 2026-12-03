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
                VStack(spacing: AppSpacing.md) {
                    EmptyStateView("Couldn't load your requests", symbol: AppSymbols.failed,
                                   detail: "Check your connection. Retrying this list won't send another request.",
                                   tint: AppColors.statusOffline, action: ("Try again", { attempt += 1 }))
                    RequestSchoolHelp(details: "I need help checking my school-bus requests.")
                }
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

/// Only the family can choose to share the separately prepared request context.
struct RequestSchoolHelp: View {
    let details: String
    @State private var expanded = false

    var body: some View {
        DisclosureGroup("Ask the school for help", isExpanded: $expanded) {
            if expanded {
                SchoolContactDetails()
                ShareLink("Share request details", item: details)
                    .buttonStyle(.borderless)
                Text("Sharing doesn't change or resend your request.")
                    .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            }
        }
    }
}
