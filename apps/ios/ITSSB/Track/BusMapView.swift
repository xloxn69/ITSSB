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

    /// Transient camera state belongs to the map (docs/06 §6).
    @State private var camera: MapCameraPosition = .automatic
    @State private var following = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @AppStorage(DisplayPreferenceKey.reduceMapMotion) private var appReduceMotion = false

    var body: some View {
        ZStack(alignment: .topTrailing) {
            // A top margin as tall as the control, so the bus and its age are never framed under it.
            map.safeAreaPadding(.top, bus == nil ? 0 : AppSpacing.touchTarget + AppSpacing.screen)
            followButton
        }
    }

    private var map: some View {
        Map(position: $camera) {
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
                }
                .annotationTitles(.hidden)
            }
        }
        // Muted, with no points of interest: the route, the stop and the bus are what stand out.
        .mapStyle(.standard(emphasis: .muted, pointsOfInterest: .excludingAll))
        .mapControls { MapCompass() }
        .onMapCameraChange(frequency: .onEnd) { _ in
            if camera.positionedByUser { following = false }
        }
        .onChange(of: bus?.eventId) {
            if following, let bus { camera = .camera(MapCamera(centerCoordinate: bus.location, distance: 1500)) }
        }
    }

    @ViewBuilder private var followButton: some View {
        if let bus, !following {
            Button {
                following = true
                let motion = MapMotion.followTransaction(systemReduceMotion: systemReduceMotion,
                                                         appReduceMotion: appReduceMotion)
                withTransaction(motion) {
                    camera = .camera(MapCamera(centerCoordinate: bus.location, distance: 1500))
                }
            } label: {
                Label(isCurrent ? "Follow bus" : "Show last position", systemImage: AppSymbols.followBus)
                    .labelStyle(MapControlLabelStyle())
            }
            .buttonStyle(.mapControl)
            .accessibilityLabel(isCurrent ? "Follow bus" : "Show last position")
            .padding(AppSpacing.screen)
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

/// Map controls show their words, or only the icon at accessibility text sizes so they never overlap.
struct MapControlLabelStyle: LabelStyle {
    @Environment(\.dynamicTypeSize) private var typeSize

    func makeBody(configuration: Configuration) -> some View {
        if typeSize.isAccessibilitySize {
            configuration.icon
        } else {
            HStack(spacing: AppSpacing.xs) {
                configuration.icon
                configuration.title
            }
        }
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
