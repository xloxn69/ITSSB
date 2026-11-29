import SwiftUI

/// The meaning a status carries, independent of the words. Each tone has a text
/// color, a soft wash for its background, and a symbol, so state never depends
/// on color alone. Freshness is green → amber → red; "can't get data" (no GPS,
/// offline) uses cool hues so it never reads as merely old.
public enum StatusTone: CaseIterable, Sendable {
    case fresh, aging, stale, noGps, offline, unknown

    /// Text and icon color. AA (4.5:1) or better on every surface and on the tone's wash (tested in packages/ui).
    public var color: Color {
        switch self {
        case .fresh: AppColors.statusFresh
        case .aging: AppColors.statusAging
        case .stale: AppColors.statusStale
        case .noGps: AppColors.statusNoGps
        case .offline: AppColors.statusOffline
        case .unknown: AppColors.statusUnknown
        }
    }

    public var wash: Color {
        switch self {
        case .fresh: AppColors.statusFreshWash
        case .aging: AppColors.statusAgingWash
        case .stale: AppColors.statusStaleWash
        case .noGps: AppColors.statusNoGpsWash
        case .offline: AppColors.statusOfflineWash
        case .unknown: AppColors.surfaceMuted
        }
    }

    public var symbol: String {
        switch self {
        case .fresh: AppSymbols.fresh
        case .aging: AppSymbols.aging
        case .stale: AppSymbols.stale
        case .noGps: AppSymbols.noGps
        case .offline: AppSymbols.offline
        case .unknown: AppSymbols.unknown
        }
    }
}

/// Iconography: SF Symbols only, one name per meaning, used the same way everywhere.
public enum AppSymbols {
    public static let bus = "bus.fill"
    public static let stop = "figure.stand"
    public static let route = "point.topleft.down.to.point.bottomright.curvepath"
    public static let fresh = "location.fill"
    public static let aging = "clock"
    public static let stale = "exclamationmark.triangle.fill"
    public static let noGps = "location.slash.fill"
    public static let offline = "wifi.slash"
    public static let unknown = "questionmark.circle"
    public static let checkIn = "qrcode.viewfinder"
    public static let checkedIn = "checkmark.circle.fill"
    public static let cancelled = "xmark.circle"
    public static let completed = "checkmark.circle"
    public static let noAccess = "lock.fill"
    public static let signedOut = "person.crop.circle.badge.exclamationmark"
    public static let failed = "exclamationmark.icloud"
    public static let alert = "bell.fill"
    public static let followBus = "location.north.line.fill"
    public static let chevron = "chevron.right"
    /// An estimate's tile in the trip sheet.
    public static let eta = "clock.badge"
    /// A notice from the school.
    public static let notice = "megaphone"
    /// The student switcher.
    public static let students = "person.2"
    // The sheet's tabs.
    public static let trackTab = "bus"
    public static let routeTab = "map"
    public static let alertsTab = "bell"
    public static let accountTab = "person.crop.circle"
}
