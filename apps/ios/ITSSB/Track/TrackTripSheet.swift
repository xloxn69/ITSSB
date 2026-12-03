import ITSSBDesignSystem
import SwiftUI

/// The trip in the sheet. The header (who, the status, and its age) is what the
/// smallest sheet shows, so the age stays visible however far the sheet is lowered.
struct TripSheet: View {
    let model: TrackViewModel
    let context: TrackContext
    let picker: AssignmentPicker
    let copy: StatusCopy
    let stopLabel: String
    var eta: EtaPresentation?
    var progress: StopProgressPresentation?
    var notice: ServiceNotice?
    var noticeIsHistorical = false
    var delay: String?
    var receiptSource: (any FamilyReceiptSource)?
    var receiptRunId: String?
    var receiptsAreActive = true
    var connectionLost = false
    var receiptReadRevision = 0
    var onReceiptHistory: (AssignmentSummary) -> Void = { _ in }
    var checkIn: CheckInEntry = .none
    var onCheckIn: () -> Void = {}
    @Environment(\.sheetIsCollapsed) private var collapsed
    @Environment(\.trackSheetStop) private var sheetStop
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    header
                        .id("track-sheet-top")
                    if !collapsed {
                        if let delay {
                            Text(delay)
                                .font(AppFonts.callout)
                                .foregroundStyle(AppColors.textPrimary)
                        }
                        if let notice { schoolNotice(notice) }
                        HStack(spacing: AppSpacing.md) {
                            Image(systemName: AppSymbols.stop)
                                .font(AppFonts.headline)
                                .foregroundStyle(AppColors.textSecondary)
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                                Text("Your stop")
                                    .font(AppFonts.footnote)
                                    .foregroundStyle(AppColors.textSecondary)
                                Text(stopLabel)
                                    .font(AppFonts.headline)
                                    .foregroundStyle(AppColors.textPrimary)
                            }
                        }
                        .padding(.vertical, AppSpacing.sm)
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("track-stop-detail")
                        CheckInButton(entry: checkIn, action: onCheckIn)
                        if let receiptSource {
                            FamilyReceiptSummary(assignment: context.assignment, displayedRunId: receiptRunId,
                                                 source: receiptSource,
                                                 isActive: receiptsAreActive, connectionLost: connectionLost,
                                                 readRevision: receiptReadRevision, onHistory: onReceiptHistory)
                                .id(context.assignment.assignmentId)
                                .padding(AppSpacing.lg)
                                .background(AppColors.surfaceMuted,
                                            in: .rect(cornerRadius: AppRadius.card, style: .continuous))
                        }
                        Text(copy.detail)
                            .font(AppFonts.callout)
                            .foregroundStyle(AppColors.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                        if sheetStop == .large, context.route != nil, !textSize.isAccessibilitySize {
                            TrackMap(model: model, isPreview: true)
                                .frame(height: AppSpacing.mapPreview)
                                .clipShape(.rect(cornerRadius: AppRadius.card))
                                .accessibilityLabel("Map overview of the approved route and your stop")
                        }
                    }
                }
                .padding(.horizontal, AppSpacing.screen)
                .padding(.bottom, collapsed ? AppSpacing.sheetInset : AppSpacing.lg)
            }
            .accessibilityIdentifier("persistent-map-sheet")
            .scrollBounceBehavior(.basedOnSize)
            .onChange(of: collapsed) { _, small in
                if small { reader.scrollTo("track-sheet-top", anchor: .top) }
            }
            .onChange(of: context.assignment.assignmentId) {
                reader.scrollTo("track-sheet-top", anchor: .top)
            }
        }
    }

    @ViewBuilder private var header: some View {
        if collapsed {
            statusHeader(compact: true).sheetHeader()
        } else {
            statusHeader(compact: false)
                // Measure the summary even while expanded, without measuring scrolled coordinates.
                .background(alignment: .topLeading) {
                    statusHeader(compact: true)
                        .hidden()
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                        .sheetHeader()
                }
        }
    }

    private func statusHeader(compact: Bool) -> some View {
        StatusHeader(context: context, picker: picker, copy: copy, eta: eta, progress: progress, compact: compact)
    }

    private func schoolNotice(_ notice: ServiceNotice) -> some View {
        SheetTile(symbol: AppSymbols.notice,
                  label: noticeIsHistorical ? "Last school notice" : "From your school") {
            Text(noticeIsHistorical ? "Notice for \(notice.serviceDate)" : StatusCopy.noticeTitle(notice))
                .font(AppFonts.headline)
                .foregroundStyle(AppColors.textPrimary)
            Text(notice.notice)
                .font(AppFonts.callout)
                .foregroundStyle(AppColors.textSecondary)
        }
    }
}

/// Identity, primary trip fact and its age stay together at every height.
private struct StatusHeader: View {
    let context: TrackContext
    let picker: AssignmentPicker
    let copy: StatusCopy
    var eta: EtaPresentation?
    var progress: StopProgressPresentation?
    var compact = false
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            HStack(alignment: .top, spacing: AppSpacing.sm) {
                VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                    Text(ChildTrips.label(for: context.assignment, in: picker.assignments))
                        .font(compact ? AppFonts.subheadline.weight(.semibold) : AppFonts.title)
                        .foregroundStyle(AppColors.textPrimary)
                    Text("\(context.assignment.directionTitle) · \(context.assignment.routeLabel)")
                        .font(AppFonts.footnote)
                        .foregroundStyle(AppColors.textSecondary)
                }
                Spacer(minLength: 0)
                if picker.assignments.count > 1 { picker }
            }
            if let eta {
                VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                    Text(eta.headline)
                        .font(compact ? AppFonts.headline : AppFonts.arrival)
                        .foregroundStyle(AppColors.textPrimary)
                    if !compact {
                        Text("Estimated arrival · around \(eta.arrivalText)")
                            .font(AppFonts.callout)
                            .foregroundStyle(AppColors.textSecondary)
                    }
                    Text("\(eta.madeText). Estimates can change.")
                        .font(AppFonts.footnote)
                        .foregroundStyle(AppColors.textSecondary)
                }
            } else if let progress {
                Text(progress.headline)
                    .font(AppFonts.headline)
                    .foregroundStyle(AppColors.textPrimary)
            } else if !compact, copy.tone == .fresh || copy.tone == .aging {
                Text("Arrival estimate unavailable")
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            }
            if textSize.isAccessibilitySize {
                stackedLocation
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: AppSpacing.sm) {
                        locationStatus
                        if let age = copy.age { ageText(age) }
                    }
                    stackedLocation
                }
            }
            if !compact, let detail = progress?.detail {
                Text(detail)
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, AppSpacing.sheetInset)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("tracking-assignment-\(context.assignment.assignmentId)")
    }

    private var stackedLocation: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xxs) {
            locationStatus
            if let age = copy.age { ageText(age) }
        }
    }

    private var locationStatus: some View {
        Label(copy.tone == .fresh ? "Live location" : copy.title, systemImage: copy.systemImage)
            .font(AppFonts.subheadline.weight(.semibold))
            .foregroundStyle(copy.tone.color)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func ageText(_ age: String) -> some View {
        // Keep the label and interval split before the seconds gain a digit.
        // Otherwise the collapsed sheet can move its grabber during a drag.
        let displayed = textSize.isAccessibilitySize
            ? age.replacingOccurrences(of: "Updated ", with: "Updated\n", options: .anchored)
            : age
        return Text(displayed)
            .accessibilityLabel(age)
            .font(AppFonts.age)
            .foregroundStyle(copy.tone.color)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// A rounded block of related facts in the sheet, with an optional symbol and label.
private struct SheetTile<Content: View>: View {
    var symbol: String?
    var label: String?
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            if let label, let symbol {
                Label(label, systemImage: symbol)
                    .font(AppFonts.footnote.weight(.semibold))
                    .foregroundStyle(AppColors.textSecondary)
                    .padding(.bottom, AppSpacing.xxs)
            }
            content
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(AppSpacing.lg)
        // Muted, so a tile stands apart from the sheet it sits on (text stays AA on surfaceMuted).
        .background(AppColors.surfaceMuted, in: .rect(cornerRadius: AppRadius.card, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// I12/I16: the student's own check-in, from the trip. Emphasized at the stop.
private struct CheckInButton: View {
    let entry: CheckInEntry
    let action: () -> Void

    var body: some View {
        switch entry {
        case .none:
            EmptyView()
        case .available:
            Button(action: action) { Label("Check in", systemImage: AppSymbols.checkIn) }
                .buttonStyle(.secondary)
        case .atStop:
            Button(action: action) { Label("Scan bus code", systemImage: AppSymbols.checkIn) }
                .buttonStyle(.primary)
        }
    }
}
