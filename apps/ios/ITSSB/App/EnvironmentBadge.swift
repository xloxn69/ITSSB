import ITSSBDesignSystem
import SwiftUI

/// A small "Development build" / "Staging build" label (docs/14 §2). Shows
/// nothing in a production build.
struct EnvironmentBadge: View {
    var info: BuildInfo = .fromBundle()

    var body: some View {
        if let label = info.environmentLabel {
            Label(label, systemImage: "hammer.fill")
                .font(AppFonts.footnote.weight(.semibold))
                .foregroundStyle(AppColors.statusAging)
                .padding(.horizontal, AppSpacing.sm)
                .padding(.vertical, AppSpacing.xs)
                .background(AppColors.statusAgingWash, in: .capsule)
                .accessibilityLabel("\(label), not the production app")
        }
    }
}
