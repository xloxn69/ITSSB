import ITSSBDesignSystem
import SwiftUI
import UIKit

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
            .accessibilityHidden(activity?.isActive == false)
            .disabled(activity?.isActive == false)
    }
}

/// Input values belong to the retained form model. Remove only the native editor while
/// inactive so presentation focus restoration cannot reopen an offscreen keyboard.
private struct TabInputVisibility: ViewModifier {
    @Environment(\.tabPageActivity) private var activity

    @ViewBuilder func body(content: Content) -> some View {
        if activity?.isActive != false { content }
    }
}

/// Drops the keyboard before a tab switch or a presentation hides its editor. Resigning
/// after the change is too late: a sheet records the active responder when it starts
/// presenting and restores it on dismissal, reopening the keyboard over the kept draft.
@MainActor
enum WindowInput {
    static func resign() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}

extension View {
    func tabPageVisibility() -> some View { modifier(TabPageVisibility()) }
    func tabInputVisibility() -> some View { modifier(TabInputVisibility()) }
}

/// A native boundary excludes retained navigation and form hosts from hit testing and
/// accessibility. Transparency and SwiftUI accessibility grouping do not hide those hosts.
struct RetainedTabPage<Content: View>: UIViewControllerRepresentable {
    let isSelected: Bool
    let isActive: Bool
    @ViewBuilder let content: Content

    func makeUIViewController(context: Context) -> RetainedTabController<Content> {
        let controller = RetainedTabController(content: content, environment: context.environment, isActive: isActive)
        controller.update(content: content, environment: context.environment,
                          isSelected: isSelected, isActive: isActive)
        return controller
    }

    func updateUIViewController(_ controller: RetainedTabController<Content>, context: Context) {
        controller.update(content: content, environment: context.environment,
                          isSelected: isSelected, isActive: isActive)
    }
}

/// Replacing the root value keeps the same hosting controller and SwiftUI state identity.
/// Forward page inputs explicitly. The hosting controller must own its presentation,
/// focus and accessibility environment rather than copying another host's internal values.
private struct RetainedTabRoot<Content: View>: View {
    let content: Content
    let environment: EnvironmentValues
    let isActive: Bool

    var body: some View {
        content
            .environment(\.scenePhase, environment.scenePhase)
            .environment(\.colorScheme, environment.colorScheme)
            .environment(\.dynamicTypeSize, environment.dynamicTypeSize)
            .environment(\.locale, environment.locale)
            .environment(\.calendar, environment.calendar)
            .environment(\.timeZone, environment.timeZone)
            .environment(\.layoutDirection, environment.layoutDirection)
            .environment(\.sheetIsCollapsed, environment.sheetIsCollapsed)
            .environment(\.trackSheetStop, environment.trackSheetStop)
            .environment(\.sheetCollapsedHeight, environment.sheetCollapsedHeight)
            .environment(\.tabRefresh, environment.tabRefresh)
            .environment(\.schoolContactSource, environment.schoolContactSource)
            .tint(AppColors.brandText)
            .accessibilityHidden(!isActive)
            .allowsHitTesting(isActive)
    }
}

final class RetainedTabController<Content: View>: UIViewController {
    private let host: UIHostingController<RetainedTabRoot<Content>>
    private var wasActive = false

    init(content: Content, environment: EnvironmentValues, isActive: Bool) {
        host = UIHostingController(rootView: RetainedTabRoot(content: content, environment: environment,
                                                            isActive: isActive))
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("Use init(content:environment:isActive:)") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        addChild(host)
        host.view.backgroundColor = .clear
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        host.didMove(toParent: self)
    }

    func update(content: Content, environment: EnvironmentValues, isSelected: Bool, isActive: Bool) {
        loadViewIfNeeded()
        if wasActive, !isActive {
            // Sheet presentation can own the active input outside this host's subtree.
            // Resign it while the page is still attached to its own window.
            view.window?.endEditing(true)
            host.view.endEditing(true)
            view.endEditing(true)
        }
        host.rootView = RetainedTabRoot(content: content, environment: environment, isActive: isActive)
        // Keep page tasks and navigation alive while excluding inactive native descendants.
        view.isHidden = !isSelected
        view.accessibilityElementsHidden = !isActive
        view.isUserInteractionEnabled = isActive
        host.view.accessibilityElementsHidden = !isActive
        host.view.isUserInteractionEnabled = isActive
        wasActive = isActive
    }
}
