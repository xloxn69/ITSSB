import CryptoKit
import Foundation
import ITSSBDesignSystem
import Observation
import SwiftUI

/// I04 profile, kept on this phone for one signed-in account and never sent to the server.
@MainActor @Observable
final class ProfileStore {
    var name: String { didSet { save() } }

    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let key: String

    /// `account` is the sign-in label. Only a hash of it is stored, never the label itself.
    init(account: String?, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        key = Self.key(for: account)
        let stored = defaults.dictionary(forKey: key) as? [String: String] ?? [:]
        name = stored["name"] ?? ""
    }

    /// Removes this account's profile from the phone (sign-out).
    func clear() {
        defaults.removeObject(forKey: key)
    }

    private func save() {
        var value: [String: String] = [:]
        if !name.trimmed.isEmpty { value["name"] = name }
        if value.isEmpty { defaults.removeObject(forKey: key) } else { defaults.set(value, forKey: key) }
    }

    static func key(for account: String?) -> String {
        let digest = SHA256.hash(data: Data((account ?? "").lowercased().utf8))
        return "profile." + digest.prefix(12).map { String(format: "%02x", $0) }.joined()
    }
}

/// I04 Local display name.
struct ProfileView: View {
    @Bindable var profile: ProfileStore

    var body: some View {
        Form {
            Section {
                TextField("Display name", text: $profile.name)
                    .textContentType(.name)
                    .autocorrectionDisabled()
                    .accessibilityLabel("Display name")
            } header: {
                Text("Name on this iPhone")
            } footer: {
                Text("This name appears in Account on this iPhone. It doesn't change your school record or bus access.")
            }
        }
        .font(AppFonts.body)
        .crosswalkList()
        .navigationTitle("Profile")
    }
}
