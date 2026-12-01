import SwiftUI

/// One retained page and all of its pushed destinations share this identity.
@MainActor @Observable
final class TabPageActivity {
    var isActive: Bool

    init(isActive: Bool) { self.isActive = isActive }
}

private struct TabPageActivityKey: EnvironmentKey {
    static var defaultValue: TabPageActivity? { nil }
}

extension EnvironmentValues {
    /// A reference keeps pushed destinations observing visibility after navigation has retained them.
    var tabPageActivity: TabPageActivity? {
        get { self[TabPageActivityKey.self] }
        set { self[TabPageActivityKey.self] = newValue }
    }
    /// Reselecting the current tab can recover failed reads without resetting its navigation stack.
    @Entry var tabRefresh = 0
}

private struct TabPageVisibility: ViewModifier {
    @Environment(\.tabPageActivity) private var activity

    func body(content: Content) -> some View {
        content
            // Retained navigation/form hosts can expose their native controls even
            // when the page is transparent. Exclude the children at this boundary.
            .accessibilityElement(children: activity?.isActive == false ? .ignore : .contain)
            .accessibilityHidden(activity?.isActive == false)
            .disabled(activity?.isActive == false)
    }
}

extension View {
    func tabPageVisibility() -> some View { modifier(TabPageVisibility()) }
}
