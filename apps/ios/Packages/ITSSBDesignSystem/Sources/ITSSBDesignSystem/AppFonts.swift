import SwiftUI

/// Crosswalk type scale. Built on system text styles so Dynamic Type works everywhere;
/// never a fixed point size. Caption is the smallest style used.
public enum AppFonts {
    /// Screen titles (34pt at the default size).
    public static let largeTitle = Font.largeTitle.weight(.bold)
    /// Section and sheet titles (22pt).
    public static let title = Font.title2.weight(.semibold)
    /// The status headline on a card: "Last known location" (20pt).
    public static let statusTitle = Font.title3.weight(.semibold)
    /// The arrival estimate, scaled with the system accessibility setting.
    public static let arrival = Font.largeTitle.weight(.bold).monospacedDigit()
    /// Row titles and button labels (17pt semibold).
    public static let headline = Font.headline
    public static let body = Font.body
    /// Supporting text under a headline (16pt).
    public static let callout = Font.callout
    /// Secondary lines and pill labels (15pt).
    public static let subheadline = Font.subheadline
    /// Notes such as "Estimates can change" (13pt).
    public static let footnote = Font.footnote
    public static let caption = Font.caption
    /// Times and ages ("Updated 12s ago"), with digits that don't jitter as they change.
    public static let numeric = Font.body.monospacedDigit()
    /// A position's or estimate's age, always next to what it describes (15pt semibold).
    public static let age = Font.subheadline.weight(.semibold).monospacedDigit()
}
