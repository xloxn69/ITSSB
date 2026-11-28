import ITSSBDesignSystem
import SwiftUI

/// A request's status as a pill.
struct StatusBadge: View {
    let status: RequestStatus

    var body: some View {
        // Pending is neutral, not "aging": nothing is late, the school just hasn't decided.
        switch status {
        case .approved: StatusPill(status.text, tone: .fresh, symbol: AppSymbols.completed)
        case .rejected: StatusPill(status.text, tone: .stale, symbol: AppSymbols.cancelled)
        case .pending: StatusPill(status.text, tone: .unknown, symbol: "hourglass")
        }
    }
}

/// The name and its status side by side, or stacked when large text doesn't fit.
struct RowHeader: View {
    let name: String
    let status: RequestStatus

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack {
                Text(name).font(AppFonts.headline)
                Spacer()
                StatusBadge(status: status)
            }
            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                Text(name).font(AppFonts.headline)
                StatusBadge(status: status)
            }
        }
    }
}
