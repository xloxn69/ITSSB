import ITSSBDesignSystem
import SwiftUI

struct RequestRow: View {
    let item: EnrollmentRequestItem
    var onViewTrips: (() -> Void)?

    var body: some View {
        let direction = item.requestedDirection?.title ?? "Direction unavailable"
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            RowHeader(name: item.studentName, status: item.status)
            Text(item.relationship?.title ?? "Relationship awaiting school verification")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            Text("\(item.routeLabel) · \(direction) · \(item.requestedStopLabel ?? "Stop chosen by the school")")
                .font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
            Text("Submitted \(item.submittedAt.formatted(date: .abbreviated, time: .shortened))")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            if item.status == .pending {
                Text("You can't see this bus until the school approves.").font(AppFonts.footnote)
            }
            if let reason = item.decisionReason {
                Text("School's reason: \(reason)").font(AppFonts.footnote)
            }
            RequestNextStep(status: item.status, onViewTrips: onViewTrips,
                            details: "Route request for \(item.studentName), \(item.routeLabel) (\(direction)). "
                                + "Submitted \(item.submittedAt.formatted(date: .abbreviated, time: .shortened)). "
                                + "Status: \(item.status.text). \(item.decisionReason ?? "")")
        }
        .padding(.vertical, AppSpacing.xs)
    }
}

struct LinkRow: View {
    let item: LinkRequestItem
    var onViewTrips: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            RowHeader(name: item.studentDisplayName ?? "Student link", status: item.status)
            Text("Submitted \(item.submittedAt.formatted(date: .abbreviated, time: .shortened))")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            if item.status == .pending {
                Text("The school checks its records before approving.").font(AppFonts.footnote)
            }
            if let reason = item.decisionReason {
                Text("School's reason: \(reason)").font(AppFonts.footnote)
            }
            RequestNextStep(status: item.status, onViewTrips: onViewTrips,
                            details: "Guardian link request\(item.studentDisplayName.map { " for \($0)" } ?? ""). "
                                + "Submitted \(item.submittedAt.formatted(date: .abbreviated, time: .shortened)). "
                                + "Status: \(item.status.text). \(item.decisionReason ?? "")")
        }
        .padding(.vertical, AppSpacing.xs)
    }
}

private struct RequestNextStep: View {
    let status: RequestStatus
    var onViewTrips: (() -> Void)?
    let details: String

    var body: some View {
        if status == .approved, let onViewTrips {
            // The request has no assignment ID. Never guess a child's trip from a display name.
            Button("Choose an approved trip", action: onViewTrips).buttonStyle(.secondary)
        }
        if status == .rejected {
            Text("Ask the school to review the reason and tell you which details or invitation to use next.")
                .font(AppFonts.callout)
        }
        RequestSchoolHelp(details: details)
    }
}
