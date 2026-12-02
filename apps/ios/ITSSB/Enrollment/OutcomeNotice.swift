import ITSSBDesignSystem
import SwiftUI

/// A server answer that isn't a success, in plain words.
struct OutcomeNotice: View {
    let outcome: CommandOutcome
    /// Which code a token problem is about, so the next step names where that code comes from.
    var purpose: ScopedToken.Purpose?
    var retryTitle = "Try again"
    var retryEnabled = true
    var onRetry: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Banner(title, message: detail.isEmpty ? nil : detail, tone: tone)
            // One clear retry: it is safe, the same request is never sent twice.
            if outcome == .unconfirmed, let onRetry {
                Button(retryTitle, action: onRetry)
                    .buttonStyle(.secondary)
                    .disabled(!retryEnabled)
            }
        }
    }

    private var tone: StatusTone {
        switch outcome {
        case .problem, .refused, .notPermitted: .stale
        case .unconfirmed: .offline
        case .signedOut: .unknown
        case .sent, .recorded: .fresh
        }
    }

    private var title: String {
        switch outcome {
        case .problem(let problem): problem.text(for: purpose).title
        case .refused: "Not accepted"
        case .signedOut: "Signed out"
        case .notPermitted: "Not available for this account"
        case .unconfirmed: "Not confirmed yet"
        case .sent, .recorded: "Sent"
        }
    }

    private var detail: String {
        switch outcome {
        case .problem(let problem): problem.text(for: purpose).detail
        case .refused(_, let message): message
        case .signedOut: "Sign in again, then send it again. Nothing was sent."
        case .notPermitted: "This account can't do that. Ask your school."
        case .unconfirmed:
            "We couldn't reach the school's system, so we don't know whether it arrived. "
                + "Try again: it won't be sent twice."
        case .sent, .recorded: ""
        }
    }
}
