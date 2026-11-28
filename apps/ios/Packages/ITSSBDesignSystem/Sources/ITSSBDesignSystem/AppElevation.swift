import SwiftUI

/// Elevation levels. Shadows only on things that float over the map or slide over content.
public enum AppElevation {
    /// Cards in a list: a hairline border, no shadow.
    case flat
    /// Cards and buttons over the map.
    case floating
    /// Sheets and toasts.
    case overlay
}

/// Motion tokens. Every transition has a Reduce Motion fallback (a short crossfade),
/// and nothing pulses: motion never makes old data look live.
public enum AppMotion {
    /// Press feedback and chips.
    public static let fast: Double = 0.15
    /// Cards, banners and status changes.
    public static let base: Double = 0.2
    /// Map camera and sheets.
    public static let slow: Double = 0.35

    /// The animation for a status or card change, or a plain crossfade under Reduce Motion.
    public static func standard(reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeInOut(duration: fast) : .easeOut(duration: base)
    }
}

private struct ElevationModifier: ViewModifier {
    let level: AppElevation
    let radius: CGFloat
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        switch level {
        case .flat:
            content.overlay(RoundedRectangle(cornerRadius: radius, style: .continuous)
                .strokeBorder(AppColors.border, lineWidth: AppStroke.hairline))
        case .floating:
            content
                .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .strokeBorder(AppColors.border.opacity(scheme == .dark ? 1 : 0.6), lineWidth: AppStroke.hairline))
                .shadow(color: AppColors.markerOutline.opacity(scheme == .dark ? 0.5 : 0.14),
                        radius: AppSpacing.md, y: AppSpacing.xs)
        case .overlay:
            content.shadow(color: AppColors.markerOutline.opacity(scheme == .dark ? 0.55 : 0.18),
                           radius: AppSpacing.lg, y: AppSpacing.md)
        }
    }
}

public extension View {
    /// Applies an elevation level to a view whose background has the given corner radius.
    func elevation(_ level: AppElevation, radius: CGFloat = AppRadius.card) -> some View {
        modifier(ElevationModifier(level: level, radius: radius))
    }
}
