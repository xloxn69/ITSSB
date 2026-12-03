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
                // Neutral on purpose: amber means "a position is getting old" and nothing else.
                .foregroundStyle(AppColors.textPrimary)
                .padding(.horizontal, AppSpacing.sm)
                .padding(.vertical, AppSpacing.xs)
                .background(AppColors.surfaceMuted, in: .capsule)
                .overlay(Capsule().strokeBorder(AppColors.borderStrong, lineWidth: AppStroke.hairline))
                .accessibilityLabel("\(label), not the production app")
        }
    }
}

struct SignInBrandHeader: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: AppSpacing.md) {
                BrandMark()
                EnvironmentBadge()
                    .fixedSize(horizontal: false, vertical: true)
            }
        } else {
            HStack(spacing: AppSpacing.md) {
                BrandMark()
                Spacer()
                EnvironmentBadge()
            }
        }
    }
}
