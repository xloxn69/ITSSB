import MapKit
import XCTest
@testable import ITSSB

final class MapFramingTests: XCTestCase {
    func testTrackFramesBusAndAssignedStopWithRoomForMarkers() {
        let stop = PreviewFixtures.stop
        let bus = PreviewFixtures.position(capturedSecondsAgo: 4)
        let rect = MapFraming.selection(route: PreviewFixtures.route, stop: stop, bus: bus, framesApprovedPath: false)
        let inner = rect.insetBy(dx: rect.width * 0.1, dy: rect.height * 0.1)
        XCTAssertTrue(inner.contains(MKMapPoint(stop.coordinate.location)))
        XCTAssertTrue(inner.contains(MKMapPoint(bus.location)))
    }

    func testRouteFramesTheWholeApprovedPathInsteadOfOnlyTheStop() {
        let route = PreviewFixtures.route
        let rect = MapFraming.selection(route: route, stop: route.assignedStop, bus: nil, framesApprovedPath: true)
        let inner = rect.insetBy(dx: rect.width * 0.1, dy: rect.height * 0.1)
        XCTAssertTrue(route.path.allSatisfy { inner.contains(MKMapPoint($0.location)) })
        XCTAssertTrue(inner.contains(MKMapPoint(route.assignedStop.coordinate.location)))
    }

    func testFullTripPreviewIncludesOffRouteBusAndItsNextPosition() {
        let route = PreviewFixtures.route
        for latitude in [34.20, 34.30] {
            let bus = LivePosition(eventId: "fictional-\(latitude)", latitude: latitude, longitude: -84.20,
                                   speedMps: nil, headingDegrees: nil, horizontalAccuracyM: nil,
                                   capturedAt: .now, receivedAt: .now)
            let rect = MapFraming.selection(route: route, stop: route.assignedStop, bus: bus, framesApprovedPath: true)
            let inner = rect.insetBy(dx: rect.width * 0.1, dy: rect.height * 0.1)
            XCTAssertTrue(inner.contains(MKMapPoint(bus.location)))
            XCTAssertTrue(inner.contains(MKMapPoint(route.assignedStop.coordinate.location)))
            XCTAssertTrue(route.path.allSatisfy { inner.contains(MKMapPoint($0.location)) })
        }
    }

    func testSamePositionAndStopKeepAUsefulMapSpan() {
        let coordinate = PreviewFixtures.stop.coordinate.location
        let rect = MapFraming.rect([coordinate, coordinate])
        let meters = MKMetersPerMapPointAtLatitude(coordinate.latitude)
        XCTAssertGreaterThanOrEqual(rect.width * meters, 999)
        XCTAssertGreaterThanOrEqual(rect.height * meters, 999)
        XCTAssertTrue(rect.contains(MKMapPoint(coordinate)))
    }
}
