import SwiftUI

// The map-first layout (docs/18 §Layout): one map fills the screen and a
// bottom sheet that never closes holds the tabs. The smallest sheet is sized
// from the Track header it must show, so it fits any text size.

extension EnvironmentValues {
    /// Set by the shell: the Track tab reports how tall the smallest sheet must be to show its header.
    @Entry var sheetCollapsedHeight: (CGFloat) -> Void = { _ in }
    /// Set by the Track tab: its header reports where it ends.
    @Entry var sheetHeaderBottom: (CGFloat) -> Void = { _ in }
    /// True while the sheet rests at its smallest height: only the header is shown, nothing half-cut below it.
    @Entry var sheetIsCollapsed = false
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
            $0.frame(in: .named(SheetHeaderSpace.name)).maxY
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
        case .large: .large
        }
    }

    #if DEBUG
    /// `-ITSSBSheet collapsed|medium|large`, for screenshots.
    static var launch: SheetStop? { DebugLaunch.value(after: "-ITSSBSheet").flatMap(SheetStop.init(rawValue:)) }
    #endif
}
