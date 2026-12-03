import ITSSBDesignSystem
import Observation
import SwiftUI

/// One linked student's line on I10, derived at render time so ages advance
/// and a position goes stale without another update.
struct DashboardRow: Equatable {
    typealias Tone = StatusTone

    let status: String
    let detail: String?
    let tone: Tone

    /// `onMap` is false for every trip except the one the map behind the sheet shows.
    static func make(snapshot: RunSnapshot?, failed: Bool, now: Date, connectionLost: Bool = false,
                     receivedAt: Date? = nil, onMap: Bool = true) -> DashboardRow {
        if failed { return DashboardRow(status: "Couldn't load this trip", detail: nil, tone: .unknown) }
        switch snapshot {
        case nil:
            return DashboardRow(status: connectionLost ? "Can't confirm right now" : "Checking…",
                                detail: connectionLost ? "Reconnecting…" : nil, tone: .unknown)
        case .accessUnavailable:
            return DashboardRow(status: "Not available", detail: "Access to this route was removed.", tone: .unknown)
        case let .noActiveRun(_, _, clock, notices):
            let current = connectionLost ? notices : notices.current(at: clock.ageClock(at: now))
            let copy = StatusCopy.noTrip(current, connectionLost: connectionLost, receivedAt: receivedAt)
            let extra = current.endedRun == nil ? nil : current.serviceNotice
            return row(copy: copy, extra: extra.map {
                connectionLost ? "Last school notice (\($0.serviceDate)): \($0.notice)"
                    : "\(StatusCopy.noticeTitle($0)): \($0.notice)"
            })
        case let .ready(_, _, run, clock, notices):
            if connectionLost {
                let age = run.position.map { AgeFormatter.updatedText(age: $0.age(at: now, clock: clock)) }
                return DashboardRow(status: "Can't confirm right now",
                                    detail: ["Reconnecting…", age].compactMap { $0 }.joined(separator: " · "),
                                    tone: .offline)
            }
            let presentation = LivePresentation.make(run: run, clock: clock, now: now)
            let copy = StatusCopy.make(presentation, run: run, clock: clock, now: now)
                .onMap(onMap, stop: run.assignedStop.label)
            let notice = notices.current(at: clock.ageClock(at: now)).serviceNotice
            if let notice {
                return DashboardRow(status: StatusCopy.noticeTitle(notice),
                                    detail: [notice.notice, copy.title, copy.age]
                                        .compactMap { $0 }.joined(separator: "\n"),
                                    tone: .unknown)
            }
            if let eta = EtaPresentation.make(run: run, clock: clock, now: now) {
                return DashboardRow(status: "\(eta.headline) to \(run.assignedStop.label)",
                                    detail: [eta.madeText, copy.age].compactMap { $0 }.joined(separator: " · "),
                                    tone: copy.tone)
            }
            return row(copy: copy)
        }
    }

    private static func row(copy: StatusCopy, extra: String? = nil) -> DashboardRow {
        DashboardRow(status: copy.title,
                     detail: [copy.detail, copy.age, extra].compactMap { $0 }.joined(separator: "\n"), tone: copy.tone)
    }
}

/// Watches every approved assignment's own run for I10. Each row only ever
/// holds its own assignment's answer.
@MainActor @Observable
final class GuardianDashboardModel {
    private(set) var snapshots: [String: RunSnapshot] = [:]
    private(set) var failed: Set<String> = []
    private(set) var receivedAt: [String: Date] = [:]
    /// The phone's link dropped after it had one.
    private(set) var connectionLost = false
    @ObservationIgnored private var connectionTask: Task<Void, Never>?

    @ObservationIgnored private let source: any LiveRunSource
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private var tasks: [String: Task<Void, Never>] = [:]

    init(source: any LiveRunSource, now: @escaping () -> Date = Date.init) {
        self.source = source
        self.now = now
    }

    /// Starts watching new assignments and stops (and forgets) removed ones.
    func update(assignmentIds: [String]) {
        if connectionTask == nil, !assignmentIds.isEmpty { watchConnection() }
        let wanted = Set(assignmentIds)
        for (id, task) in tasks where !wanted.contains(id) {
            task.cancel()
            tasks[id] = nil
            snapshots[id] = nil
            receivedAt[id] = nil
            failed.remove(id)
        }
        for id in assignmentIds where tasks[id] == nil {
            tasks[id] = Task { [weak self, source] in
                do {
                    for try await snapshot in source.run(assignmentId: id) {
                        guard let self, !Task.isCancelled else { return }
                        if case let .ready(assignmentId, _, _, _, _) = snapshot, assignmentId != id { continue }
                        if case let .noActiveRun(assignmentId, _, _, _) = snapshot, assignmentId != id { continue }
                        if self.snapshots[id]?.with(clock: .deviceOnly) != snapshot.with(clock: .deviceOnly) {
                            self.receivedAt[id] = self.now()
                        }
                        self.snapshots[id] = snapshot
                        self.failed.remove(id)
                    }
                } catch {
                    guard let self, !Task.isCancelled else { return }
                    self.failed.insert(id)
                }
            }
        }
    }

    private func watchConnection() {
        connectionTask = Task { [weak self, source] in
            var everConnected = false
            for await connected in source.connection() {
                guard let self, !Task.isCancelled else { return }
                everConnected = everConnected || connected
                self.connectionLost = everConnected && !connected
            }
        }
    }

    func stop() {
        update(assignmentIds: [])
        connectionTask?.cancel()
        connectionTask = nil
        connectionLost = false
    }
}

/// I10 Guardian dashboard: every approved linked student and their own trip.
struct GuardianDashboardView: View {
    let assignments: [AssignmentSummary]
    /// The trip whose bus and stop the map behind the sheet shows.
    var mapAssignmentId: String?
    @State private var model: GuardianDashboardModel
    let onExpand: () -> Void
    let onSelect: (String) -> Void
    @Environment(\.sheetIsCollapsed) private var collapsed

    let familyRecords: GuardianReceiptConfiguration?

    private var children: [ChildTrips] { ChildTrips.groups(assignments) }

    init(source: any LiveRunSource, assignments: [AssignmentSummary], mapAssignmentId: String? = nil,
         onExpand: @escaping () -> Void, familyRecords: GuardianReceiptConfiguration? = nil,
         onSelect: @escaping (String) -> Void) {
        _model = State(initialValue: GuardianDashboardModel(source: source))
        self.assignments = assignments
        self.mapAssignmentId = mapAssignmentId
        self.onExpand = onExpand
        self.familyRecords = familyRecords
        self.onSelect = onSelect
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { timeline in
            ScrollViewReader { reader in
                ScrollView {
                    VStack(alignment: .leading, spacing: AppSpacing.xl) {
                        header.id("guardian-sheet-top")
                        if !collapsed {
                            ForEach(children) { child in
                                VStack(alignment: .leading, spacing: AppSpacing.md) {
                                    Text(child.label)
                                        .font(AppFonts.title)
                                        .foregroundStyle(AppColors.textPrimary)
                                        .accessibilityAddTraits(.isHeader)
                                    ForEach(child.trips) { assignment in
                                        let row = DashboardRow.make(snapshot: model.snapshots[assignment.assignmentId],
                                                        failed: model.failed.contains(assignment.assignmentId),
                                                        now: timeline.date, connectionLost: model.connectionLost,
                                                        receivedAt: model.receivedAt[assignment.assignmentId],
                                                        onMap: assignment.assignmentId == mapAssignmentId)
                                        if assignment.id != child.trips.first?.id { Divider() }
                                        Button { onSelect(assignment.assignmentId) } label: {
                                            StudentRow(assignment: assignment, row: row)
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityIdentifier("dashboard-trip-\(assignment.assignmentId)")
                                        if let familyRecords {
                                            let failed = model.failed.contains(assignment.assignmentId)
                                            let snapshot = failed ? nil : model.snapshots[assignment.assignmentId]
                                            familyRecords.summary(for: assignment, snapshot: snapshot)
                                        }
                                    }
                                }
                                .cardStyle()
                            }
                        }
                    }
                    .padding(.horizontal, AppSpacing.screen)
                    .padding(.bottom, collapsed ? AppSpacing.sheetInset : AppSpacing.lg)
                }
                .scrollBounceBehavior(.basedOnSize)
                .accessibilityIdentifier("guardian-dashboard")
                .onChange(of: collapsed) { _, small in
                    if small { reader.scrollTo("guardian-sheet-top", anchor: .top) }
                }
            }
        }
        .onAppear { model.update(assignmentIds: assignments.map(\.assignmentId)) }
        .onChange(of: assignments.map(\.assignmentId)) { _, ids in model.update(assignmentIds: ids) }
        .onDisappear { model.stop() }
    }

    @ViewBuilder private var header: some View {
        if collapsed {
            Button(action: onExpand) { compactHeader }
                .buttonStyle(.plain)
                .accessibilityIdentifier("guardian-compact-summary")
                .sheetHeader()
                .accessibilityHint("Shows the students' approved trips")
        } else {
            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                Text("Your students").font(AppFonts.title)
                Text(mapCaption.map { "The map shows \($0). Choose a trip to see its bus." }
                     ?? "Choose a trip to see its bus on the map.")
                    .font(AppFonts.callout)
                    .foregroundStyle(AppColors.textSecondary)
            }
            .foregroundStyle(AppColors.textPrimary)
            .padding(.top, AppSpacing.sheetInset)
            .background(alignment: .topLeading) {
                compactHeader.hidden().allowsHitTesting(false).accessibilityHidden(true).sheetHeader()
            }
        }
    }

    @Environment(\.dynamicTypeSize) private var textSize

    private var compactHeader: some View {
        Group {
            if textSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    compactStudents
                    compactAction
                }
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .center, spacing: AppSpacing.md) {
                        compactStudents
                        Spacer(minLength: 0)
                        compactAction
                    }
                    VStack(alignment: .leading, spacing: AppSpacing.sm) {
                        compactStudents
                        compactAction
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, AppSpacing.sheetInset)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }

    private var compactStudents: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xxs) {
            Text("Your students")
                .font(AppFonts.footnote)
                .foregroundStyle(AppColors.textSecondary)
            Text(children.prefix(2).map(\.label).joined(separator: " · "))
                .font(AppFonts.headline)
                .foregroundStyle(AppColors.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            if children.count > 2 {
                Text("+\(children.count - 2) more")
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            }
            // Collapsed, the map is the main answer: say whose bus it is.
            if let mapCaption {
                Label("Map: \(mapCaption)", systemImage: AppSymbols.routeTab)
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            }
        }
    }

    /// "Sam Example · To school" for the trip the map shows, or nil when it shows none.
    private var mapCaption: String? {
        guard let id = mapAssignmentId,
              let assignment = assignments.first(where: { $0.assignmentId == id }) else { return nil }
        return "\(ChildTrips.label(for: assignment, in: assignments)) · \(assignment.directionTitle)"
    }

    private var compactAction: some View {
        HStack(spacing: AppSpacing.xs) {
            Text("View trips")
            Image(systemName: AppSymbols.chevron)
                .accessibilityHidden(true)
        }
        .font(AppFonts.subheadline.weight(.semibold))
        .foregroundStyle(AppColors.brandText)
    }
}

private struct StudentRow: View {
    let assignment: AssignmentSummary
    let row: DashboardRow

    var body: some View {
        HStack(spacing: AppSpacing.md) {
            VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                Text(assignment.directionTitle)
                    .font(AppFonts.headline)
                    .foregroundStyle(AppColors.textPrimary)
                Text(assignment.routeLabel)
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
                Text(row.status)
                    .font(AppFonts.callout)
                    .foregroundStyle(AppColors.textPrimary)
                if let detail = row.detail {
                    Text(detail)
                        .font(AppFonts.age)
                        .foregroundStyle(color)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Label(assignment.stopLabel, systemImage: AppSymbols.stop)
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            }
            Spacer()
            Image(systemName: AppSymbols.chevron)
                .font(AppFonts.footnote.weight(.semibold))
                .foregroundStyle(AppColors.textSecondary)
                .accessibilityHidden(true)
        }
        .frame(minHeight: AppSpacing.touchTarget)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }

    private var color: Color {
        row.tone == .unknown ? AppColors.textSecondary : row.tone.color
    }
}

/// When Track offers the student's own check-in (docs/06 I12, I16). Guardians
/// never check a student in, and there is nothing to check in to without a running trip.
enum CheckInEntry: Equatable {
    case none
    case available
    /// The bus reports it is at the student's stop: check-in is emphasized.
    case atStop

    static func make(relationship: AssignmentSummary.Relationship, run: TrackedRun,
                     presentation: LivePresentation) -> CheckInEntry {
        guard relationship == .self, run.state == .active else { return .none }
        return run.assignedStop.status == .atStop && presentation.supportsCurrentProximity ? .atStop : .available
    }
}

private extension StatusCopy {
    /// Only the trip on the map may say it is shown there.
    func onMap(_ onMap: Bool, stop: String) -> StatusCopy {
        guard !onMap, detail.hasPrefix("Shown on the map") else { return self }
        return StatusCopy(title: title, detail: "Your stop, \(stop). Choose this trip to see it on the map.",
                          age: age, systemImage: systemImage, tone: tone)
    }
}
