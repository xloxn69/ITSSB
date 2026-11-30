import ITSSBDesignSystem
import SwiftUI

struct RequestRow: View {
    let item: EnrollmentRequestItem

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            RowHeader(name: item.studentName, status: item.status)
            Text(item.relationship?.title ?? "Relationship awaiting school verification")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            Text("\(item.routeLabel) · \(item.requestedStopLabel ?? "Stop chosen by the school")")
                .font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
            if item.status == .pending {
                Text("You can't see this bus until the school approves.").font(AppFonts.footnote)
            }
            if let reason = item.decisionReason {
                Text("School's reason: \(reason)").font(AppFonts.footnote)
            }
        }
        .padding(.vertical, AppSpacing.xs)
    }
}

struct LinkRow: View {
    let item: LinkRequestItem

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            RowHeader(name: item.studentDisplayName ?? "Student link", status: item.status)
            if item.status == .pending {
                Text("The school checks its records before approving.").font(AppFonts.footnote)
            }
            if let reason = item.decisionReason {
                Text("School's reason: \(reason)").font(AppFonts.footnote)
            }
        }
        .padding(.vertical, AppSpacing.xs)
    }
}
