import ITSSBDesignSystem
import SwiftUI

// The map-first layout (docs/18 §Layout): one map fills the screen and a
// bottom sheet that never closes holds the tabs. The smallest sheet is sized
// from the Track header it must show, so it fits any text size.

extension EnvironmentValues {
    /// Set by the shell: the Track tab reports how tall the smallest sheet must be to show its header.
    @Entry var sheetCollapsedHeight: (CGFloat) -> Void = { _ in }
    /// Set by the Track tab: its compact header reports its intrinsic height.
    @Entry var sheetHeaderBottom: (CGFloat) -> Void = { _ in }
    /// Measured space reserved below every tab for navigation.
    @Entry var sheetNavigationHeight: CGFloat = 0
    /// True while the sheet rests at its smallest height: only the header is shown, nothing half-cut below it.
    @Entry var sheetIsCollapsed = false
    /// The resting height lets Track use a compact summary or a full trip overview.
    @Entry var trackSheetStop: SheetStop = .medium
}

/// The Track tab's coordinate space, in which the header's bottom is measured.
enum SheetHeaderSpace {
    static let name = "sheetHeader"
}

extension View {
    /// Marks the view the smallest sheet must show in full (the status and its age).
    func sheetHeader() -> some View {
        modifier(SheetHeaderReporter())
    }
}

private struct SheetHeaderReporter: ViewModifier {
    @Environment(\.sheetHeaderBottom) private var report

    func body(content: Content) -> some View {
        content.onGeometryChange(for: CGFloat.self) {
            $0.size.height
        } action: { report($0) }
    }
}

/// The sheet's three heights. Its smallest still shows the status and its age.
enum SheetStop: String {
    case collapsed, medium, large

    func detent(collapsedHeight: CGFloat) -> PresentationDetent {
        switch self {
        case .collapsed: .height(collapsedHeight)
        case .medium: .medium
        case .large: .custom(BelowMapToolbar.self)
        }
    }

    #if DEBUG
    /// `-ITSSBSheet collapsed|medium|large`, for screenshots.
    static var launch: SheetStop? { DebugLaunch.value(after: "-ITSSBSheet").flatMap(SheetStop.init(rawValue:)) }
    #endif
}

/// The full-height sheet stops below the map's toolbar row, so Route, Account and Follow stay
/// in place and reachable on every tab and at every text size. They never move into the sheet.
struct BelowMapToolbar: CustomPresentationDetent {
    static func height(in context: Context) -> CGFloat? {
        max(context.maxDetentValue - AppSpacing.mapToolbarReserve, 0)
    }
}

/// The sheet's tab bar: the three tabs on one glass capsule, the selected one highlighted.
struct SheetTabBar: View {
    @Binding var selection: AppTab

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AppTab.navigationTabs, id: \.self) { item in
                let selected = item == selection
                Button { selection = item } label: {
                    VStack(spacing: AppSpacing.xxs) {
                        Image(systemName: item.symbol)
                            .font(AppFonts.headline)
                        Text(item.title)
                            .font(AppFonts.caption.weight(.medium))
                            .lineLimit(1)
                    }
                    .foregroundStyle(selected ? AppColors.brandText : AppColors.textPrimary)
                    .frame(maxWidth: .infinity, minHeight: AppSpacing.touchTarget)
                    .padding(.vertical, AppSpacing.xs)
                    .background {
                        if selected { Capsule().fill(AppColors.brandWash) }
                    }
                    .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("tab-\(String(describing: item))")
                .accessibilityLabel(item.title)
                .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
                // Like the system tab bar: a fixed size, with the large content viewer for big text.
                .accessibilityShowsLargeContentViewer {
                    Label(item.title, systemImage: item.symbol)
                }
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
        .padding(AppSpacing.xs)
        .glassBackground(AppColors.surfaceRaised, in: .capsule)
        .padding(.horizontal, AppSpacing.screen)
        .padding(.bottom, AppSpacing.xs)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isTabBar)
    }
}
