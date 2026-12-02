import XCTest
@testable import ITSSB

final class PrivacyPolicyConfigurationTests: XCTestCase {
    func testPreservesConfiguredHTTPSPolicyAddress() {
        let address = "https://school.example.invalid/privacy?language=en"
        let config = AppConfiguration(convexURL: nil, privacyPolicyAddress: " \(address)\n")
        XCTAssertEqual(config.privacyPolicyURL?.absoluteString, address)
    }

    func testUnsafeOrUnconfiguredAddressesOfferNoLink() {
        for address in ["", "/privacy", "http://school.example.invalid/privacy", "https:///privacy",
                        "https://person:secret@school.example.invalid/privacy", "javascript:alert(1)"] {
            XCTAssertNil(AppConfiguration(convexURL: nil, privacyPolicyAddress: address).privacyPolicyURL, address)
        }
        XCTAssertNil(AppConfiguration(convexURL: nil).privacyPolicyURL)
    }
}
