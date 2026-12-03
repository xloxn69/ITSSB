import ITSSBDesignSystem
import SwiftUI

struct PrivacyDataView: View {
    private var policyURL: URL? {
        #if DEBUG
        switch DebugLaunch.value(after: "-ITSSBPrivacyPolicyFixture") {
        case "available": return URL(string: "https://school.example.invalid/privacy")
        case "unavailable": return nil
        default: break
        }
        #endif
        return AppConfiguration.fromBundle().privacyPolicyURL
    }

    var body: some View {
        List {
            Section("Privacy policy") {
                if let policyURL {
                    Link(destination: policyURL) {
                        Label("Open privacy policy", systemImage: "arrow.up.right")
                    }
                    .accessibilityIdentifier("privacy-policy-link")
                    .accessibilityHint("Opens the policy in your browser")
                } else {
                    Text("The privacy policy is unavailable in this build. Ask your school for its current policy.")
                        .font(AppFonts.body)
                        .foregroundStyle(AppColors.textSecondary)
                }
            }
        }
        .crosswalkList()
        .navigationTitle("Privacy and data")
        .navigationBarTitleDisplayMode(.inline)
    }
}
