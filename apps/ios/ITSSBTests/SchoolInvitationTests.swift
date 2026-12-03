import XCTest
@testable import ITSSB

final class SchoolInvitationTests: XCTestCase {
    func testOnlyConfiguredSchoolLinksBecomeNativeInvitationDrafts() throws {
        let hosts: Set<String> = ["school.example"]
        let route = "https://school.example/join?token=DEMX-7K2M-9QXR-4TVW-8ZPN"
        let guardian = "https://school.example/link?token=MMMM-NNNN-PPPP-QQQQ-RRRR"
        XCTAssertEqual(SchoolInvitation(url: try XCTUnwrap(URL(string: route)), allowedHosts: hosts),
                       .route("DEMX7K2M9QXR4TVW8ZPN"))
        XCTAssertEqual(SchoolInvitation(url: try XCTUnwrap(URL(string: guardian)), allowedHosts: hosts),
                       .guardian("MMMMNNNNPPPPQQQQRRRR"))
        for rejected in [
            route.replacingOccurrences(of: "https:", with: "http:"),
            route.replacingOccurrences(of: "school.example", with: "school.example.other"),
            route.replacingOccurrences(of: "school.example", with: "someone@school.example"),
            route.replacingOccurrences(of: "/join?", with: "/join-staff?"),
            route.replacingOccurrences(of: "/join?", with: "/checkin?"),
            route + "#other", route + "&token=MMMM-NNNN-PPPP-QQQQ-RRRR"
        ] {
            XCTAssertNil(SchoolInvitation(url: try XCTUnwrap(URL(string: rejected)), allowedHosts: hosts))
        }
    }
}
