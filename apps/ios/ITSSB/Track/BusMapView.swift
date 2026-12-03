import ITSSBDesignSystem
import MapKit
import SwiftUI

/// Route line, assigned stop, and bus marker (docs/06 §9).
///
/// The line is the school's approved path, never driving directions. The bus
/// marker appears only for a believable position: yellow while it is current,
/// grey with a badge and a "Last known" chip once it is old or the GPS has no
/// fix. Panning stops following until the person taps **Follow bus**.
struct BusMapView: View {
    let route: RouteGeometry?
    let stop: AssignedStop
    let bus: LivePosition?
    var busLabel = "Bus"
    /// The marker's state; anything but fresh or aging draws it grey (docs/18 §1).
    var busTone: StatusTone = .fresh
    /// The position's age, for the chip under the marker and for VoiceOver.
    var busAge: TimeInterval?
    var framesApprovedPath = false
    /// A noninteractive overview inside the full-height trip sheet.
    var isPreview = false
    var bottomMapInset: CGFloat = 0
    /// The full sheet covers the map below its toolbar row, including the compass.
    var controlsCovered = false
    @Namespace private var controlsScope

    /// Transient camera state belongs to the map (docs/06 §6).
    @State private var camera: MapCameraPosition = .automatic
    @State private var following = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @AppStorage(DisplayPreferenceKey.reduceMapMotion) private var appReduceMotion = false

    var body: some View {
        map
            // The camera uses the visible area; the compass stays anchored to the map shell.
            .safeAreaPadding(.bottom, bottomMapInset)
            .overlay(alignment: .topTrailing) {
                if !isPreview {
                    MapCompass(scope: controlsScope)
                        .padding(AppSpacing.sm)
                        .accessibilityHidden(controlsCovered)
                }
            }
            .mapScope(controlsScope)
            .toolbar {
                if !isPreview {
                    ToolbarItem(placement: .topBarTrailing) {
                        followButton
                    }
                }
            }
    }

    /// Covers the whole map without crossing the antimeridian or the poles.
    private static let worldTint = [
        CLLocationCoordinate2D(latitude: 85, longitude: -179.9),
        CLLocationCoordinate2D(latitude: 85, longitude: 179.9),
        CLLocationCoordinate2D(latitude: -85, longitude: 179.9),
        CLLocationCoordinate2D(latitude: -85, longitude: -179.9)
    ]

    private var map: some View {
        Map(position: $camera, interactionModes: isPreview ? [] : .all, scope: controlsScope) {
            // Tints the base map only: everything declared after it draws on top.
            MapPolygon(coordinates: Self.worldTint)
                .foregroundStyle(AppColors.mapTint)
            if let route, route.path.count > 1 {
                MapPolyline(coordinates: route.path.map(\.location))
                    .stroke(AppColors.route, style: StrokeStyle(lineWidth: AppSpacing.routeLine,
                                                                lineCap: .round, lineJoin: .round))
            }
            // A compact stop marker, drawn before the bus so the bus and its age chip sit on top.
            Annotation(stop.label, coordinate: stop.coordinate.location, anchor: .center) {
                StopMarkerView()
            }
            if let bus {
                Annotation(busLabel, coordinate: bus.location, anchor: .center) {
                    // The chip floats above the marker, away from the stop's title below it.
                    BusMarkerView(tone: busTone, spokenLabel: spokenMarker)
                        .overlay(alignment: .top) {
                            FreshnessChip(chipText, tone: busTone)
                                .alignmentGuide(.top) { $0[.bottom] + AppSpacing.xs }
                                .accessibilityHidden(true)
                        }
                        .padding(.vertical, AppSpacing.xxxl)
                }
                .annotationTitles(.hidden)
            }
        }
        .mapStyle(.standard(emphasis: .muted, pointsOfInterest: .excludingAll))
        .mapControls { }
        .onMapCameraChange(frequency: .onEnd) { _ in
            if camera.positionedByUser { following = false }
        }
        .onAppear { frameSelection() }
        .onChange(of: stop.stopId) { frameSelection() }
        .onChange(of: route?.routeVersionId) { frameSelection() }
        .onChange(of: bus != nil) { frameSelection() }
        .onChange(of: bus?.eventId) {
            if isPreview {
                frameSelection()
            } else if following, let bus {
                camera = .camera(MapCamera(centerCoordinate: bus.location, distance: 1500))
            }
        }
    }

    private func frameSelection() {
        following = false
        camera = .rect(MapFraming.selection(route: route, stop: stop, bus: bus,
                                            framesApprovedPath: framesApprovedPath))
    }

    @ViewBuilder private var followButton: some View {
        if bus != nil, !following {
            Button(action: followBus) {
                Label(isCurrent ? "Follow bus" : "Show last position", systemImage: AppSymbols.followBus)
            }
            .labelStyle(.iconOnly)
            .accessibilityLabel(isCurrent ? "Follow bus" : "Show last position")
            .accessibilityIdentifier("map-follow")
        }
    }

    private func followBus() {
        guard let bus else { return }
        following = true
        let motion = MapMotion.followTransaction(systemReduceMotion: systemReduceMotion,
                                                 appReduceMotion: appReduceMotion)
        withTransaction(motion) {
            camera = .camera(MapCamera(centerCoordinate: bus.location, distance: 1500))
        }
    }
}

extension BusMapView {
    private var isCurrent: Bool { busTone == .fresh || busTone == .aging }

    /// "Bus 12 · 11s" while current, "Last known · 5 min" once old.
    private var chipText: String {
        let age = busAge.map(AgeFormatter.shortText) ?? ""
        return isCurrent ? "\(busLabel) · \(age)" : "Last known · \(age)"
    }

    private var spokenMarker: String {
        let age = busAge.map(AgeFormatter.spokenText)
        if isCurrent { return [busLabel, age.map { "reported \($0)" }].compactMap { $0 }.joined(separator: ", ") }
        return [busLabel, "last known location", age.map { "reported \($0)" }].compactMap { $0 }
            .joined(separator: ", ")
    }
}

extension LivePresentation {
    /// The bus marker's tone: yellow only for a current position (docs/18 §1).
    var markerTone: StatusTone {
        switch self {
        case .live(.fresh): .fresh
        case .live(.aging): .aging
        case .live(.stale), .stale: .stale
        case .gpsUnavailable: .noGps
        case .awaitingFirstPosition, .notLive: .unknown
        }
    }
}

extension Coordinate {
    var location: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: latitude, longitude: longitude) }
}

extension LivePosition {
    var location: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: latitude, longitude: longitude) }
}

/// Padding reserves room for annotation labels instead of clipping them at a map edge.
enum MapFraming {
    static func selection(route: RouteGeometry?, stop: AssignedStop, bus: LivePosition?,
                          framesApprovedPath: Bool) -> MKMapRect {
        let path = framesApprovedPath || bus == nil ? (route?.path.map(\.location) ?? []) : []
        let coordinates = path + [stop.coordinate.location] + (bus.map { [$0.location] } ?? [])
        return rect(coordinates)
    }

    static func rect(_ coordinates: [CLLocationCoordinate2D]) -> MKMapRect {
        let bounds = coordinates.reduce(MKMapRect.null) { result, coordinate in
            let point = MKMapPoint(coordinate)
            return result.union(MKMapRect(x: point.x, y: point.y, width: 1, height: 1))
        }
        guard !bounds.isNull else { return .world }
        let minimumSpan = 1000 / MKMetersPerMapPointAtLatitude(coordinates[0].latitude)
        return bounds.insetBy(dx: -max(bounds.width * 0.25, minimumSpan / 2),
                              dy: -max(bounds.height * 0.35, minimumSpan / 2))
    }
}
