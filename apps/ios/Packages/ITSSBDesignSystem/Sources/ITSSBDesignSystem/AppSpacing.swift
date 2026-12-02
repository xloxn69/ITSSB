import SwiftUI

/// 4-point spacing scale. Use these instead of numeric padding (lint-enforced).
public enum AppSpacing {
    public static let xxs: CGFloat = 2
    public static let xs: CGFloat = 4
    public static let sm: CGFloat = 8
    public static let md: CGFloat = 12
    public static let lg: CGFloat = 16
    public static let xl: CGFloat = 24
    public static let xxl: CGFloat = 32
    public static let xxxl: CGFloat = 40

    /// Standard inset from the screen edge.
    public static let screen: CGFloat = lg
    /// Width of the route line on the map.
    public static let routeLine: CGFloat = 5
    /// Minimum tappable size (Apple HIG).
    public static let touchTarget: CGFloat = 44
    /// Height of a primary or secondary button.
    public static let buttonHeight: CGFloat = 52
    /// Height of a small, non-interactive map inside a list (My route, stop details).
    public static let mapPreview: CGFloat = 240
    /// Minimum live scanner preview height when large text needs scrolling.
    public static let scannerPreviewMinimum: CGFloat = 160
    /// Diameter of the bus marker on the map.
    public static let busMarker: CGFloat = 40
    /// Diameter of the stop marker on the map.
    public static let stopMarker: CGFloat = 28
    /// Symbol size in an empty or error state.
    public static let emptyStateSymbol: CGFloat = 44
    /// The smallest map sheet's lowest height (above the home indicator), and its height until measured.
    public static let sheetCollapsedMinimum: CGFloat = 160
    /// Space between the map sheet's grabber and its first line, and below the header in the smallest sheet.
    public static let sheetInset: CGFloat = md
    /// The map's toolbar row (Route, Account, Follow) kept visible above the full-height sheet.
    public static let mapToolbarReserve: CGFloat = touchTarget + sm
}

/// Corner radius scale. Use these instead of numeric radii (lint-enforced).
public enum AppRadius {
    public static let sm: CGFloat = 8
    /// Buttons, fields and banners.
    public static let md: CGFloat = 12
    public static let card: CGFloat = 16
    public static let sheet: CGFloat = 24
}

/// Line widths (rings, borders, hairlines).
public enum AppStroke {
    public static let hairline: CGFloat = 1
    public static let ring: CGFloat = 2
    /// The leading bar on a banner.
    public static let bannerBar: CGFloat = 4
}
