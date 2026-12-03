import SwiftUI

/// Crosswalk color tokens (docs/18_DESIGN_SYSTEM.md). Views use these, never literal colors.
///
/// Every value has a twin in packages/ui/src/tokens.ts; a test fails if they differ.
/// Status colors carry meaning, so they are always paired with text or an icon;
/// color alone never communicates state.
public enum AppColors {
    // MARK: Surfaces

    public static let background = Color(light: "F7F7F5", dark: "121314")
    public static let surface = Color(light: "FFFFFF", dark: "242527")
    /// Cards and controls that float over the map.
    public static let surfaceRaised = Color(light: "FFFFFF", dark: "2B2D30")
    public static let surfaceMuted = Color(light: "EEEEEA", dark: "292C30")
    public static let border = Color(light: "DEDED8", dark: "33373C")
    /// Edges that identify a control (fields, secondary buttons): 3:1 against the page.
    public static let borderStrong = Color(light: "858A91", dark: "6B7078")

    // MARK: Text

    public static let textPrimary = Color(light: "16181B", dark: "F2F3F5")
    public static let textSecondary = Color(light: "5C6168", dark: "A3A9B1")
    /// Footnotes and placeholders. AA on every surface (4.7:1 on surfaceMuted).
    public static let textTertiary = Color(light: "63686F", dark: "8E949C")

    // MARK: Brand

    /// School-bus yellow. A fill only (bus marker, primary buttons), never text on a light surface.
    public static let brand = Color(light: "F2B300", dark: "FFD13C")
    /// Text/icons placed on `brand`.
    public static let onBrand = Color(light: "16181B", dark: "16181B")
    /// Brand as text or tint: links, the selected tab, pickers (6.65:1 on white).
    public static let brandText = Color(light: "7A5600", dark: "FFD13C")
    /// A soft brand fill behind selected rows and the selected tab.
    public static let brandWash = Color(light: "FFF1BF", dark: "3A2F0A")

    // MARK: Map

    /// The school's approved route line. Distinct from the brand-yellow bus marker.
    public static let route = Color(light: "2F6FDE", dark: "75A1FF")
    /// The family's own assigned stop.
    public static let assignedStop = Color(light: "16181B", dark: "F2F3F5")
    /// The outer ring on map markers, so they stand out from any map color.
    public static let markerOutline = Color(light: "16181B", dark: "16181B")
    /// A faint school-bus warmth over the muted base map. The route, stop and bus draw above it.
    public static let mapTint = brandWash.opacity(0.35)

    // MARK: Status

    /// The position is current (fresh).
    public static let statusFresh = Color(light: "176B3A", dark: "54C98B")
    public static let statusFreshWash = Color(light: "E3F4EA", dark: "163322")
    /// The position is getting old.
    public static let statusAging = Color(light: "8A5200", dark: "F0A23B")
    public static let statusAgingWash = Color(light: "FFEBD2", dark: "3A2810")
    /// The position is old: shown only as last known.
    public static let statusStale = Color(light: "B3261E", dark: "FF625C")
    public static let statusStaleWash = Color(light: "FBE4E2", dark: "3D1C1A")
    /// The bus is reporting but its GPS has no fix. Cool hue: "can't get it", not "old".
    public static let statusNoGps = Color(light: "46549E", dark: "8FA2F0")
    public static let statusNoGpsWash = Color(light: "E6E9F7", dark: "1F2545")
    /// No connection (this phone, or the bus to the school server).
    public static let statusOffline = Color(light: "505866", dark: "B3BBC8")
    public static let statusOfflineWash = Color(light: "ECEEF1", dark: "262A30")
    /// Nothing known yet.
    public static let statusUnknown = Color(light: "62676E", dark: "8E949C")
}
