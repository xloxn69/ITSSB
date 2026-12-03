import XCTest
@testable import ITSSB

final class PrivacyPolicyConfigurationTests: XCTestCase {
    func testPreservesConfiguredHTTPSPolicyAddress() {
        let address = "https://school.example.com/privacy?language=en"
        let config = AppConfiguration(convexURL: nil, privacyPolicyAddress: " \(address)\n")
        XCTAssertEqual(config.privacyPolicyURL?.absoluteString, address)
    }

    func testAcceptsInternationalizedPolicyHostname() {
        let config = AppConfiguration(convexURL: nil, privacyPolicyAddress: "https://bücher.de/privacy")
        XCTAssertEqual(config.privacyPolicyURL?.host(percentEncoded: true), "xn--bcher-kva.de")
    }

    func testNonpublicHostsOfferNoLink() {
        for host in ["LocalHost.", "staff.localhost", "%6cocalhost", "school-intranet",
                     "school.local", "policy.school.internal", "router.home.arpa", "school.invalid",
                     "127.0.0.1", "127.1", "2130706433", "0x7f000001", "10.1.2.3", "192.168.2.10",
                     "169.254.1.2", "[::1]", "[::ffff:127.0.0.1]", "[fd00::1]", "[fe80::1]"] {
            let address = "https://\(host)/privacy"
            XCTAssertNil(AppConfiguration(convexURL: nil, privacyPolicyAddress: address).privacyPolicyURL, address)
        }
    }

    func testUnsafeOrUnconfiguredAddressesOfferNoLink() {
        for address in ["", "/privacy", "http://school.example.invalid/privacy", "https:///privacy",
                        "https://person:secret@school.example.invalid/privacy", "javascript:alert(1)"] {
            XCTAssertNil(AppConfiguration(convexURL: nil, privacyPolicyAddress: address).privacyPolicyURL, address)
        }
        XCTAssertNil(AppConfiguration(convexURL: nil).privacyPolicyURL)
    }
}
