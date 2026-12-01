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

extension View {
    func tabPageVisibility() -> some View { modifier(TabPageVisibility()) }
}

/// A native boundary excludes retained navigation and form hosts from hit testing and
/// accessibility. Transparency and SwiftUI accessibility grouping do not hide those hosts.
struct RetainedTabPage<Content: View>: UIViewControllerRepresentable {
    let isSelected: Bool
    let isActive: Bool
    @ViewBuilder let content: Content

    func makeUIViewController(context: Context) -> RetainedTabController<Content> {
        let controller = RetainedTabController(content: content, environment: context.environment)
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
/// Forward the full environment so sheet measurements, refresh, theme and scene activity
/// keep reaching the page across the hosting boundary.
private struct RetainedTabRoot<Content: View>: View {
    let content: Content
    let environment: EnvironmentValues

    var body: some View { content.environment(\.self, environment) }
}

final class RetainedTabController<Content: View>: UIViewController {
    private let host: UIHostingController<RetainedTabRoot<Content>>
    private var wasActive = false

    init(content: Content, environment: EnvironmentValues) {
        host = UIHostingController(rootView: RetainedTabRoot(content: content, environment: environment))
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("Use init(content:environment:)") }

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
        host.rootView = RetainedTabRoot(content: content, environment: environment)
        loadViewIfNeeded()
        if wasActive, !isActive { view.endEditing(true) }
        view.isHidden = !isSelected
        view.accessibilityElementsHidden = !isActive
        view.isUserInteractionEnabled = isActive
        wasActive = isActive
    }
}
