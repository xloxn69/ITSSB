import ITSSBDesignSystem
import SwiftUI

@MainActor
struct GuardianReceiptConfiguration {
    let source: any FamilyReceiptSource
    let isActive: Bool
    let connectionLost: Bool
    let readRevision: Int
    let onHistory: (AssignmentSummary) -> Void

    func summary(for assignment: AssignmentSummary, snapshot: RunSnapshot?) -> some View {
        let runId: String?
        if case let .ready(_, _, run, _, _) = snapshot { runId = run.runId } else { runId = nil }
        return FamilyReceiptSummary(assignment: assignment, displayedRunId: runId, source: source,
                                    isActive: isActive, connectionLost: connectionLost, readRevision: readRevision,
                                    onHistory: onHistory)
            .id(assignment.assignmentId)
    }
}

/// Family access to recorded facts, with no check-in submission controls.
struct FamilyReceiptSummary: View {
    let assignment: AssignmentSummary
    let displayedRunId: String?
    let source: any FamilyReceiptSource
    var isActive = true
    var connectionLost = false
    var readRevision = 0
    @State private var lastReadRevision: Int?
    let onHistory: (AssignmentSummary) -> Void
    @State private var model = CurrentFamilyRecordModel()
    @State private var attempt = 0
    #if DEBUG
    @State private var openedFixture = false
    #endif
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.sm) {
            Text(connectionLost ? "Last received check-in record" : "Check-in record")
                .font(AppFonts.headline)
            current
            Text("A record does not confirm who is on the bus now.")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            Button("Recent trip records") { onHistory(assignment) }
                .buttonStyle(.secondary)
                .accessibilityIdentifier("family-receipts-\(assignment.assignmentId)")
        }
        .font(AppFonts.callout)
        .foregroundStyle(AppColors.textPrimary)
        .task(id: "\(assignment.assignmentId):\(isActive):\(scenePhase == .active)"
                  + ":\(connectionLost):\(readRevision):\(attempt)") {
            guard isActive, scenePhase == .active else { model.clear(); return }
            #if DEBUG
            if !openedFixture {
                openedFixture = true
                let args = ProcessInfo.processInfo.arguments
                if let index = args.firstIndex(of: "-ITSSBReceiptHistory"), index + 1 < args.count,
                   args[index + 1] == assignment.assignmentId { onHistory(assignment) }
            }
            #endif
            guard !connectionLost else { return }
            model.clear()
            lastReadRevision = readRevision
            await model.watch(source: source, assignmentId: assignment.assignmentId)
        }
    }

    @ViewBuilder private var current: some View {
        let result = connectionLost || lastReadRevision == readRevision
            ? model.displayedState(for: displayedRunId) : .loading
        switch result {
        case .loading:
            if connectionLost {
                Text("Reconnect to check for a record.")
            } else {
                ProgressView("Loading check-in record…")
            }
        case let .ready(trip):
            if let record = trip.record {
                FamilyReceiptRecord(record: record)
            } else if trip.runId == nil {
                Text("No active trip. Recent trip records remain available.")
            } else { Text("No check-in recorded") }
        case .failed:
            Text("Couldn't load the current check-in record.")
            Button("Try record again") { attempt += 1 }.buttonStyle(.secondary)
        case .signedOut:
            Text("Sign in again to view check-in records.")
        case .notPermitted:
            Text("Check-in records are no longer available for this trip.")
        }
    }
}

struct FamilyReceiptRecord: View {
    let record: CheckInRecord

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xxs) {
            Text(record.familyReceiptTitle).font(AppFonts.headline)
            if let original = record.originalRecordedAt {
                Text("Amended \(record.recordedAt.formatted(date: .abbreviated, time: .shortened))")
                Text("Original record \(original.formatted(date: .abbreviated, time: .shortened))")
            } else {
                Text("Recorded \(record.recordedAt.formatted(date: .abbreviated, time: .shortened))")
            }
            if let received = record.receivedAt {
                Text("Received by school \(received.formatted(date: .abbreviated, time: .shortened))")
                    .foregroundStyle(AppColors.textSecondary)
            }
        }
        .font(AppFonts.callout)
        .fixedSize(horizontal: false, vertical: true)
    }
}

struct FamilyReceiptHistory: View {
    let assignment: AssignmentSummary
    let source: any FamilyReceiptSource
    var connectionLost = false
    var readRevision = 0
    @State private var lastReadRevision: Int?
    @State private var model = FamilyReceiptHistoryModel()
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        ScrollViewReader { reader in
            List {
                Section {
                    Text(assignment.studentDisplayName).font(AppFonts.headline)
                        .id("receipt-history-top")
                    Text("\(assignment.directionTitle) · \(assignment.routeLabel) · \(assignment.stopLabel)")
                    Text("Historical records, not current location or custody. Times use this phone's time zone.")
                        .foregroundStyle(AppColors.textSecondary)
                    if connectionLost {
                        Text("Connection lost. These are the last received records; they may have changed.")
                            .foregroundStyle(AppColors.textSecondary)
                    }
                }
                content
            }
            .font(AppFonts.body)
            .crosswalkList()
            .accessibilityIdentifier("family-receipt-history-list")
            .onChange(of: model.attempt) { reader.scrollTo("receipt-history-top", anchor: .top) }
        }
        .safeAreaInset(edge: .bottom) {
            if showsPagination {
                pagination
                    .padding(AppSpacing.screen)
                    .frame(maxWidth: .infinity)
                    .background(AppColors.surface)
            }
        }
        .navigationTitle("Recent trip records")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(assignment.assignmentId):\(model.attempt):\(scenePhase == .active)"
                  + ":\(connectionLost):\(readRevision)") {
            guard scenePhase == .active else { model.clear(); return }
            guard !connectionLost else { return }
            model.clear()
            lastReadRevision = readRevision
            await model.watch(source: source, assignmentId: assignment.assignmentId)
        }
    }

    @ViewBuilder private var pagination: some View {
        if dynamicTypeSize.isAccessibilitySize {
            Menu {
                paginationButtons
            } label: {
                Text("Trip pages").frame(maxWidth: .infinity)
            }
            .buttonStyle(.secondary)
            .accessibilityIdentifier("receipt-history-pages")
        } else {
            HStack(spacing: AppSpacing.sm) { paginationButtons }
                .buttonStyle(.secondary)
        }
    }

    private var pageState: FamilyReceiptState<FamilyReceiptPage> {
        connectionLost || lastReadRevision == readRevision ? model.state : .loading
    }

    private var showsPagination: Bool {
        guard !connectionLost else { return false }
        switch pageState {
        case let .ready(page): return !model.previous.isEmpty || page.nextCursor != nil
        case .failed: return !model.previous.isEmpty
        default: return false
        }
    }

    @ViewBuilder private var paginationButtons: some View {
        Button("Newer trips") { model.back() }.disabled(model.previous.isEmpty)
        if case let .ready(page) = pageState {
            Button("Older trips") { model.next() }.disabled(page.nextCursor == nil)
        }
    }

    @ViewBuilder private var content: some View {
        switch pageState {
        case .loading:
            Section {
                if connectionLost {
                    Text("Reconnect to load trip records.")
                } else {
                    ProgressView("Loading trip records…")
                }
            }
        case let .ready(page):
            if page.receipts.isEmpty {
                Section {
                    Text("No recent trip records")
                    Text("Only trips with a captured approved roster appear here. No record does not mean absent.")
                        .foregroundStyle(AppColors.textSecondary)
                }
            }
            ForEach(page.receipts) { receipt in
                Section {
                    VStack(alignment: .leading, spacing: AppSpacing.sm) {
                        Text(receipt.studentDisplayName).font(AppFonts.headline)
                        Text("\(receipt.routeLabel) · \(receipt.stopLabel)")
                        Text("Trip \(receipt.state.rawValue)")
                        if let started = receipt.startedAt {
                            Text("Started \(started.formatted(date: .abbreviated, time: .shortened))")
                        }
                        if let ended = receipt.endedAt {
                            Text("Ended \(ended.formatted(date: .abbreviated, time: .shortened))")
                        }
                        Text("Roster received "
                             + receipt.rosterReceivedAt.formatted(date: .abbreviated, time: .shortened))
                            .foregroundStyle(AppColors.textSecondary)
                        if let record = receipt.record {
                            FamilyReceiptRecord(record: record)
                        } else { Text("No check-in recorded") }
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("family-receipt-\(receipt.id)")
                }
            }
            Section {
                Text("Latest accepted roster first. Late uploads can arrive after a trip's recorded start.")
                    .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
            }
        case .failed:
            Section {
                Text("Couldn't load these trip records.")
                Button("Try records again") { model.reload() }
            }
        case .signedOut:
            Section { Text("Sign in again to view trip records.") }
        case .notPermitted:
            Section { Text("Trip records are no longer available for this assignment.") }
        }
    }
}
