import SwiftUI

// Crosswalk core components (docs/18_DESIGN_SYSTEM.md §Components).

// MARK: Cards

public extension View {
    /// Standard card: surface background, continuous rounded corners, card padding.
    func cardStyle() -> some View {
        padding(AppSpacing.lg)
            .background(AppColors.surface, in: .rect(cornerRadius: AppRadius.card, style: .continuous))
    }

    /// A card floating over the map: raised surface and a shadow.
    func floatingCardStyle() -> some View {
        padding(AppSpacing.lg)
            .background(AppColors.surfaceRaised, in: .rect(cornerRadius: AppRadius.card, style: .continuous))
            .elevation(.floating)
    }
}

// MARK: Lists

public extension View {
    /// Lists and forms on the page background, so every screen shares one background.
    func crosswalkList() -> some View {
        scrollContentBackground(.hidden)
            .contentMargins(.bottom, AppSpacing.lg, for: .scrollContent)
            .background(AppColors.background)
    }
}

// MARK: Status pill

/// A status and its age in one capsule: symbol, label, and age, on the tone's wash.
/// The age is never truncated.
public struct StatusPill: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let tone: StatusTone
    let label: String
    let age: String?
    let spokenAge: String?
    let symbol: String?

    /// `spokenAge` is what VoiceOver reads for the age ("11 seconds ago" for "11s ago").
    /// `symbol` replaces the tone's own symbol when the pill isn't about a position.
    public init(_ label: String, tone: StatusTone, age: String? = nil, spokenAge: String? = nil,
                symbol: String? = nil) {
        self.label = label
        self.tone = tone
        self.age = age
        self.spokenAge = spokenAge
        self.symbol = symbol
    }

    public var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: AppSpacing.xs) {
            Image(systemName: symbol ?? tone.symbol).accessibilityHidden(true)
            // The words wrap rather than truncate at large text sizes.
            Text(label)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            if let age {
                Text("·").accessibilityHidden(true)
                Text(age).font(AppFonts.age).fixedSize().layoutPriority(1)
            }
        }
        .font(AppFonts.subheadline.weight(.semibold))
        .foregroundStyle(tone.color)
        .padding(.horizontal, AppSpacing.md)
        .padding(.vertical, AppSpacing.xs)
        // A capsule while it is one line; a rounded rectangle once large text wraps it.
        .background(tone.wash, in: .rect(cornerRadius: typeSize.isAccessibilitySize ? AppRadius.md : AppRadius.sheet,
                                         style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([label, spokenAge ?? age].compactMap { $0 }.joined(separator: ", "))
    }
}

// MARK: Buttons

public extension View {
    /// Liquid Glass on iOS 26 and later, optionally tinted; the given fill on earlier iOS.
    @ViewBuilder
    func glassBackground(_ fill: Color, tint: Color? = nil, in shape: some Shape) -> some View {
        if #available(iOS 26, macOS 26, *) {
            glassEffect(.regular.tint(tint).interactive(), in: shape)
        } else {
            background(fill, in: shape)
        }
    }
}

/// Full-width primary action: brand-tinted glass (brand fill before iOS 26), ink label, 52pt tall.
public struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(AppFonts.headline)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: AppSpacing.buttonHeight)
            .padding(.horizontal, AppSpacing.lg)
            .foregroundStyle(isEnabled ? AppColors.onBrand : AppColors.textSecondary)
            .glassBackground(isEnabled ? AppColors.brand : AppColors.surfaceMuted,
                             tint: isEnabled ? AppColors.brand : nil,
                             in: .rect(cornerRadius: AppRadius.md, style: .continuous))
            .opacity(configuration.isPressed ? 0.85 : 1)
    }
}

/// Full-width secondary action: clear glass (surface and hairline border before iOS 26), ink label.
public struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    let destructive: Bool

    public init(destructive: Bool = false) { self.destructive = destructive }

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(AppFonts.headline)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: AppSpacing.buttonHeight)
            .padding(.horizontal, AppSpacing.lg)
            .foregroundStyle(!isEnabled ? AppColors.textTertiary
                             : destructive ? AppColors.statusStale : AppColors.textPrimary)
            .modifier(SecondaryBackground(isEnabled: isEnabled))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

private struct SecondaryBackground: ViewModifier {
    let isEnabled: Bool

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: AppRadius.md, style: .continuous)
        if #available(iOS 26, macOS 26, *) {
            content.glassEffect(.regular.interactive(), in: shape)
        } else {
            content
                .background(AppColors.surface, in: shape)
                .overlay(shape.strokeBorder(isEnabled ? AppColors.borderStrong : AppColors.border,
                                            lineWidth: AppStroke.hairline))
        }
    }
}

/// A control over the map, like a toolbar button: an icon in a 44pt glass circle
/// (a raised circle before iOS 26). Give it an accessibility label with its words.
public struct MapControlButtonStyle: ButtonStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .labelStyle(.iconOnly)
            .font(AppFonts.headline)
            .foregroundStyle(AppColors.textPrimary)
            .frame(width: AppSpacing.touchTarget, height: AppSpacing.touchTarget)
            .contentShape(Circle())
            .modifier(MapControlBackground())
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

private struct MapControlBackground: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26, macOS 26, *) {
            content.glassEffect(.regular.interactive(), in: .circle)
        } else {
            content
                .background(AppColors.surfaceRaised, in: .circle)
                .overlay(Circle().strokeBorder(AppColors.border, lineWidth: AppStroke.hairline))
                .elevation(.overlay)
        }
    }
}

public extension ButtonStyle where Self == PrimaryButtonStyle {
    static var primary: PrimaryButtonStyle { PrimaryButtonStyle() }
}

public extension ButtonStyle where Self == SecondaryButtonStyle {
    static var secondary: SecondaryButtonStyle { SecondaryButtonStyle() }
    static var destructive: SecondaryButtonStyle { SecondaryButtonStyle(destructive: true) }
}

public extension ButtonStyle where Self == MapControlButtonStyle {
    static var mapControl: MapControlButtonStyle { MapControlButtonStyle() }
}

// MARK: Banner

/// A notice in reading order: tone wash, leading bar, symbol, title and message.
public struct Banner: View {
    let tone: StatusTone
    let title: String
    let message: String?
    let symbol: String?

    public init(_ title: String, message: String? = nil, tone: StatusTone, symbol: String? = nil) {
        self.title = title
        self.message = message
        self.tone = tone
        self.symbol = symbol
    }

    public var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: AppSpacing.sm) {
            Image(systemName: symbol ?? tone.symbol)
                .foregroundStyle(tone.color)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                Text(title).font(AppFonts.headline).foregroundStyle(AppColors.textPrimary)
                if let message {
                    Text(message).font(AppFonts.callout).foregroundStyle(AppColors.textPrimary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(AppSpacing.md)
        .padding(.leading, AppStroke.bannerBar)
        .background(tone.wash, in: .rect(cornerRadius: AppRadius.md, style: .continuous))
        .overlay(alignment: .leading) {
            UnevenRoundedRectangle(topLeadingRadius: AppRadius.md, bottomLeadingRadius: AppRadius.md,
                                   style: .continuous)
                .fill(tone.color)
                .frame(width: AppStroke.bannerBar)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: Empty and error state

/// One template for every empty, error and no-access state: symbol, title, detail, one action.
public struct EmptyStateView: View {
    let symbol: String
    let title: String
    let detail: String
    let tint: Color
    let action: (label: String, run: () -> Void)?

    public init(_ title: String, symbol: String, detail: String, tint: Color = AppColors.textSecondary,
                action: (label: String, run: () -> Void)? = nil) {
        self.title = title
        self.symbol = symbol
        self.detail = detail
        self.tint = tint
        self.action = action
    }

    public var body: some View {
        VStack(spacing: AppSpacing.md) {
            Image(systemName: symbol)
                .font(.system(size: AppSpacing.emptyStateSymbol))
                .foregroundStyle(tint)
                .accessibilityHidden(true)
            Text(title)
                .font(AppFonts.title)
                .foregroundStyle(AppColors.textPrimary)
                .multilineTextAlignment(.center)
            Text(detail)
                .font(AppFonts.callout)
                .foregroundStyle(AppColors.textSecondary)
                .multilineTextAlignment(.center)
            if let action {
                Button(action.label, action: action.run)
                    .buttonStyle(.primary)
                    .padding(.top, AppSpacing.sm)
            }
        }
        .padding(AppSpacing.xl)
        .frame(maxWidth: .infinity)
    }
}

/// Centers its content when it fits, and scrolls it when large text makes it taller than the screen,
/// so an empty state's action is never cut off.
public struct FitOrScroll<Content: View>: View {
    @ViewBuilder let content: Content

    public init(@ViewBuilder content: () -> Content) { self.content = content() }

    public var body: some View {
        ViewThatFits(in: .vertical) {
            content.frame(maxHeight: .infinity)
            ScrollView { content }
        }
    }
}

// MARK: Map overlays

/// The bus on the map. Yellow only while the position is fresh or aging; a stale or
/// no-GPS position is grey with a badge, because yellow means "this is where the bus is".
/// Both rings keep it visible on any map color.
public struct BusMarkerView: View {
    let tone: StatusTone
    let spokenLabel: String

    /// `spokenLabel` is what VoiceOver reads, with the bus and its age: "Bus 12, last reported 5 minutes ago".
    public init(tone: StatusTone, spokenLabel: String) {
        self.tone = tone
        self.spokenLabel = spokenLabel
    }

    private var isCurrent: Bool { tone == .fresh || tone == .aging }

    public var body: some View {
        Image(systemName: AppSymbols.bus)
            .font(AppFonts.headline)
            .foregroundStyle(isCurrent ? AppColors.onBrand : AppColors.surface)
            .frame(width: AppSpacing.busMarker, height: AppSpacing.busMarker)
            .background(isCurrent ? AppColors.brand : AppColors.statusUnknown, in: .circle)
            .overlay(Circle().strokeBorder(AppColors.surface, lineWidth: AppStroke.ring))
            .padding(AppStroke.ring)
            .background(AppColors.markerOutline, in: .circle)
            .overlay(alignment: .topTrailing) {
                if tone != .fresh {
                    Image(systemName: tone.symbol)
                        .font(AppFonts.caption.weight(.bold))
                        .foregroundStyle(tone.color)
                        .padding(AppSpacing.xxs + AppSpacing.xxs)
                        .background(AppColors.surfaceRaised, in: .circle)
                        .overlay(Circle().strokeBorder(tone.color, lineWidth: AppStroke.hairline))
                        .offset(x: AppSpacing.xs, y: -AppSpacing.xs)
                }
            }
            // Map overlays stop growing at xxLarge so they don't cover the route; the card
            // below carries the same age at full size.
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spokenLabel)
    }
}

/// The family's own stop on the map: a small ink circle with a figure, ringed so it reads on any map.
public struct StopMarkerView: View {
    public init() {}

    public var body: some View {
        Image(systemName: AppSymbols.stop)
            .font(AppFonts.footnote.weight(.bold))
            .foregroundStyle(AppColors.surface)
            .frame(width: AppSpacing.stopMarker, height: AppSpacing.stopMarker)
            .background(AppColors.assignedStop, in: .circle)
            .overlay(Circle().strokeBorder(AppColors.surface, lineWidth: AppStroke.ring))
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
            .accessibilityHidden(true)
    }
}

/// The age chip beside the bus marker: "Bus 12 · 11s", or "Last known · 5 min" once stale.
public struct FreshnessChip: View {
    let text: String
    let tone: StatusTone
    let spokenText: String?

    public init(_ text: String, tone: StatusTone, spokenText: String? = nil) {
        self.text = text
        self.tone = tone
        self.spokenText = spokenText
    }

    public var body: some View {
        Text(text)
            .font(AppFonts.caption.weight(.semibold).monospacedDigit())
            .foregroundStyle(tone == .fresh ? AppColors.textPrimary : tone.color)
            .padding(.horizontal, AppSpacing.sm)
            .padding(.vertical, AppSpacing.xxs)
            .background(AppColors.surfaceRaised, in: .capsule)
            .overlay(Capsule().strokeBorder(AppColors.markerOutline.opacity(0.2), lineWidth: AppStroke.hairline))
            .fixedSize()
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
            .accessibilityLabel(spokenText ?? text)
    }
}
