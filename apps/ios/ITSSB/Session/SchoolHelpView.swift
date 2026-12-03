import ITSSBDesignSystem
import SwiftUI

private struct SchoolContactSourceKey: EnvironmentKey {
    static let defaultValue: (any SchoolContactSource)? = nil
}

extension EnvironmentValues {
    var schoolContactSource: (any SchoolContactSource)? {
        get { self[SchoolContactSourceKey.self] }
        set { self[SchoolContactSourceKey.self] = newValue }
    }
}

struct SchoolHelpView: View {
    var body: some View {
        List {
            Section("Contact your school") {
                SchoolContactDetails()
            }
            Section("Requests and account access") {
                Text("For a pending or refused request, the transport office can tell you which step to take next.")
                Text("Ask the school before creating another account. The office can verify your identity "
                     + "and explain changes to your sign-in and linked students.")
            }
        }
        .crosswalkList()
        .navigationTitle("Transport help")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct SchoolHelpLink: View {
    var body: some View {
        NavigationLink {
            SchoolHelpView()
        } label: {
            Label("Transport help", systemImage: "questionmark.circle")
        }
    }
}

private struct SchoolContactFallback: View {
    var body: some View {
        Text("Use the phone number, email or family portal your school usually provides.")
            .font(AppFonts.callout)
            .foregroundStyle(AppColors.textSecondary)
    }
}

struct SchoolContactDetails: View {
    @State private var model = SchoolContactModel()
    @Environment(\.schoolContactSource) private var source
    @Environment(\.tabPageActivity) private var tabActivity
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var active: Bool { scenePhase == .active && (tabActivity?.isActive ?? true) }

    var body: some View {
        let readID = active && model.connected ? model.readID : nil
        // Keep one List row while loading and published content exchange places.
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            if source != nil {
                details(active ? model.state : .checking)
            } else {
                SchoolContactFallback()
            }
        }
        .task(id: active) {
            guard let source, active else { return }
            for await connected in source.connection() {
                guard !Task.isCancelled else { return }
                model.connectionChanged(connected)
            }
        }
        .task(id: readID) {
            if let source, let readID { await model.watch(source, readID: readID) }
        }
        .onChange(of: active) { _, active in if !active { model.reset() } }
        .onDisappear { model.reset() }
    }

    @ViewBuilder private func details(_ state: SchoolContactState) -> some View {
        switch state {
        case .ready(let contact): published(contact)
        default:
            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                switch state {
                case .checking: ProgressView("Checking the school's contact details…")
                case .reconnecting: Text("Reconnecting to check the school's contact details.")
                case .unpublished: Text("The school hasn't published its transport contact.")
                case .signedOut: Text("Sign in again to see the published contact.")
                case .failed:
                    Text("Couldn't check the school's contact details.")
                    Button("Try contact again") { model.retry() }.buttonStyle(.borderless)
                case .ready: EmptyView()
                }
                SchoolContactFallback()
            }
            .font(AppFonts.callout)
        }
    }

    private func published(_ contact: SchoolTransportContactDTO) -> some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            Text(contact.officeName).font(AppFonts.headline)
            if let hours = contact.hours {
                Text(hours).font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
            }
            if let phone = contact.phone,
               let url = URL(string: "tel:" + phone.filter({ "0123456789+".contains($0) })) {
                contactLink(phone, destination: url, icon: "phone")
                    .accessibilityIdentifier("school-contact-phone")
            }
            if let email = contact.email, let url = mailURL(email) {
                contactLink(email, destination: url, icon: "envelope")
                    .accessibilityIdentifier("school-contact-email")
            }
        }
    }

    private func contactLink(_ value: String, destination: URL, icon: String) -> some View {
        Link(destination: destination) {
            let text = Text(verbatim: value)
                .lineLimit(nil)
                .fixedSize(horizontal: false, vertical: true)
            if dynamicTypeSize.isAccessibilitySize {
                text
            } else {
                Label { text } icon: { Image(systemName: icon) }
            }
        }
        .buttonStyle(.borderless)
    }

    private func mailURL(_ email: String) -> URL? {
        var components = URLComponents()
        components.scheme = "mailto"
        components.path = email
        return components.url
    }
}

#if DEBUG
struct PreviewSchoolContact: SchoolContactSource {
    enum Kind: String, Sendable { case published, unpublished, failed }
    let kind: Kind

    func connection() -> AsyncStream<Bool> { AsyncStream { $0.yield(true) } }

    func updates(readID: UUID) -> AsyncThrowingStream<SchoolContactState, Error> {
        AsyncThrowingStream { continuation in
            switch kind {
            case .published:
                continuation.yield(.ready(SchoolTransportContactDTO(
                    officeName: "Example School Transport", phone: "+1 (202) 555-0142",
                    email: "transport@example.invalid", hours: "School days · 7 am–4 pm")))
            case .unpublished: continuation.yield(.unpublished)
            case .failed: continuation.finish(throwing: URLError(.cannotConnectToHost))
            }
        }
    }
}
#endif
