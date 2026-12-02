import XCTest
@testable import ITSSB

/// A check-in line records an event; it never claims where the student is now.
final class CheckInWordingTests: XCTestCase {
    private func line(_ boarded: Bool, _ source: CheckInSource) -> String {
        CheckInRecord(id: "c1", boarded: boarded, source: source, recordedAt: Date(timeIntervalSince1970: 0))
            .familyLine(time: "7:42")
    }

    func testEachRecordSaysWhatWasRecordedWhenAndByWhom() {
        XCTAssertEqual(line(true, .studentQrClaim), "Checked in at 7:42, your scan")
        XCTAssertEqual(line(true, .staffRecorded), "Boarding recorded at 7:42, recorded by staff")
        XCTAssertEqual(line(false, .staffCorrection), "Recorded as not boarded at 7:42, corrected by staff")
    }

    func testNoRecordClaimsAPresentLocation() {
        let sources: [CheckInSource] = [.studentQrClaim, .staffRecorded, .staffCorrection]
        for boarded in [true, false] {
            for source in sources {
                let text = line(boarded, source)
                XCTAssertNil(text.range(of: "on the bus|off the bus|aboard|onboard", options: [.regularExpression,
                                                                                            .caseInsensitive]),
                             text)
            }
        }
    }
}
