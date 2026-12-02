@preconcurrency import AVFoundation
import ITSSBDesignSystem
import SwiftUI

/// I17 entry: the student's own approved routes. Guardians see why they can't check in.
struct CheckInListView: View {
    let source: any EnrollmentSource
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }
    @State private var state: LoadState = .loading
    @State private var selectedAssignment: OwnAssignment?
    @State private var attempt = 0

    enum LoadState: Equatable {
        case loading, failed, ready([OwnAssignment])
    }

    var body: some View {
        Group {
            switch state {
            case .loading:
                ProgressView("Finding your trip…").frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed:
                FitOrScroll {
                    EmptyStateView("Couldn't find your trip", symbol: AppSymbols.failed,
                                   detail: "Check your connection and try again. "
                                       + "If you still can't check in, ask the driver to record you.",
                                   tint: AppColors.statusOffline, action: ("Try again", { attempt += 1 }))
                }
            case .ready(let own) where own.isEmpty:
                FitOrScroll {
                    EmptyStateView("Check-in is for students", symbol: "person.badge.shield.checkmark",
                                   detail: "Only a student's own approved account can check in. "
                                       + "Guardians can't check someone in from home.")
                }
            case .ready(let own):
                List(own) { assignment in
                    Button { selectedAssignment = assignment } label: {
                        CheckInTripContext(assignment: assignment)
                    }
                    .accessibilityIdentifier("check-in-trip-\(assignment.id)")
                }
                .crosswalkList()
            }
        }
        .navigationTitle("Check in")
        .navigationDestination(item: $selectedAssignment) { assignment in
            CheckInView(model: CheckInViewModel(source: source, assignment: assignment))
                .environment(\.tabPageActivity, tabPageActivity)
                .tabPageVisibility()
        }
        .task(id: ListRead(active: tabIsActive, attempt: attempt)) {
            guard tabIsActive else { return }
            state = .loading
            var received = false
            do {
                for try await own in source.ownAssignments() {
                    guard !Task.isCancelled else { return }
                    received = true
                    state = .ready(own)
                }
                // Ending before any answer is a failed read, not an endless spinner.
                if !received, !Task.isCancelled { state = .failed }
            } catch {
                if !Task.isCancelled { state = .failed }
            }
        }
    }
}

/// One read of the student's routes: restarts on return to the page and on Try again.
private struct ListRead: Hashable {
    let active: Bool
    let attempt: Int
}

private struct CheckInTripContext: View {
    let assignment: OwnAssignment

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xs) {
            Text(assignment.tripTitle)
                .font(AppFonts.headline)
                .foregroundStyle(AppColors.textPrimary)
            if let student = assignment.studentLabel {
                Text(student).font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
            }
            if let stop = assignment.stopLabel {
                Label(stop, systemImage: AppSymbols.stop)
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// I17 → I18 for one route.
struct CheckInView: View {
    @State private var model: CheckInViewModel
    @State private var cameraEntry: CameraEntry
    private let scannerDriver: () -> any ScannerDriver
    @State private var wantsManualEntry = false
    @State private var readAttempt = 0
    @FocusState private var manualEntryFocused: Bool
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }
    @Environment(\.scenePhase) private var scenePhase
    private var showsAssignment: Bool { tabIsActive && scenePhase == .active }

    /// Own this model for one navigation destination; callers create a destination per assignment.
    init(model: CheckInViewModel, camera: CameraPermission = .system,
         scannerDriver: @escaping () -> any ScannerDriver = { CameraCapture() }) {
        self._model = State(initialValue: model)
        self._cameraEntry = State(initialValue: CameraEntry(camera: camera))
        self.scannerDriver = scannerDriver
    }

    var body: some View {
        Form {
            if showsAssignment, case .ready = model.trip, let assignment = model.currentAssignment {
                Section {
                    CheckInTripContext(assignment: assignment)
                        .accessibilityIdentifier("check-in-context-\(assignment.id)")
                }
            }
            switch model.trip {
            case .loading:
                Section { ProgressView("Checking your trip…") }
            case .failed:
                Section {
                    Banner("Couldn't load this trip.", message: "Check your connection and try again. "
                               + "If you still can't check in, ask the driver to record you.",
                           tone: .offline, symbol: AppSymbols.failed)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
                Section {
                    Button(model.rereading ? "Checking your trip…" : "Try again") { readAttempt += 1 }
                        .disabled(model.rereading)
                        .accessibilityIdentifier("retry-trip-read")
                }
            case .ready(let trip) where trip.runId == nil:
                Section {
                    Banner("No trip running", message: "Your bus isn't running a trip now, "
                               + "so there's nothing to check in to.", tone: .unknown, symbol: AppSymbols.bus)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            case .ready:
                if let record = model.record {
                    recordedSection(record)
                } else {
                    scanSection
                }
            }
        }
        .crosswalkList()
        .navigationTitle("Check in on the bus")
        .tabPageVisibility()
        .navigationBarTitleDisplayMode(.inline)
        // Keep the run identity current until this destination is popped, including while hidden.
        .task(id: readAttempt) { await model.watch() }
        .task(id: showsAssignment) {
            if showsAssignment { await model.watchAssignment() }
        }
        .onChange(of: tabIsActive, initial: true) { _, active in
            if active { cameraEntry.appear() } else {
                manualEntryFocused = false
                wantsManualEntry = false
                cameraEntry.disappear()
            }
        }
        .onDisappear {
            manualEntryFocused = false
            cameraEntry.disappear()
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            // Leaving the app stops the camera (docs/06 §10).
            case .background: cameraEntry.cancel()
            // Back from Settings: the camera choice may have changed.
            case .active: if tabIsActive { cameraEntry.refresh() }
            default: break
            }
        }
        .onChange(of: model.requestId) { cameraEntry.cancel() }
        .onChange(of: model.canStartSubmission) { _, allowed in if !allowed { cameraEntry.cancel() } }
        .sheet(isPresented: $cameraEntry.isPresented, onDismiss: {
            if wantsManualEntry, tabIsActive { manualEntryFocused = true }
            wantsManualEntry = false
        }) {
            QRScannerView(driver: scannerDriver(), onCancel: { cameraEntry.cancel() }, onManual: {
                wantsManualEntry = true
                cameraEntry.cancel()
            }) { text in
                cameraEntry.cancel()
                Task { await model.submit(scanned: text) }
            }
        }
    }

    private func recordedSection(_ record: CheckInRecord) -> some View {
        Section {
            // The time and the source stay in the sentence: a check-in always says where it came from.
            Label {
                Text(record.familyLine(time: record.recordedAt.formatted(date: .omitted, time: .shortened)))
                    .font(AppFonts.headline)
                    .foregroundStyle(AppColors.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            } icon: {
                Image(systemName: record.boarded ? AppSymbols.checkedIn : AppSymbols.cancelled)
                    .foregroundStyle(record.boarded ? AppColors.statusFresh : AppColors.statusAging)
            }
            if model.alreadyRecorded {
                Text("A check-in record already existed for this trip. Nothing new was added.").font(AppFonts.footnote)
            }
            Text("This is a check-in record. It doesn't prove who got on the bus.")
                .font(AppFonts.footnote).foregroundStyle(AppColors.textSecondary)
        }
    }

    @ViewBuilder private var scanSection: some View {
        Section {
            switch cameraEntry.access {
            case .ready, .needsRequest:
                Button { Task { await cameraEntry.open { model.canStartSubmission } } } label: {
                    Label("Scan the code on the bus", systemImage: AppSymbols.checkIn)
                }
                .buttonStyle(.primary)
                .disabled(!model.canStartSubmission)
            case .denied:
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    Text("Camera access is off for ITSSB, so the code can't be scanned. "
                         + "Type the code below, or turn on the camera in Settings.")
                        .font(AppFonts.callout)
                        .foregroundStyle(AppColors.textPrimary)
                    Button("Open Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }
                    .buttonStyle(.secondary)
                }
            case .unavailable:
                Text("Camera unavailable. Enter the code below, or ask the driver to record you.")
                    .font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
            case nil:
                EmptyView()
            }
            TextField("Or type the check-in code", text: $model.codeText)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .font(AppFonts.numeric)
                .focused($manualEntryFocused)
                .tabInputVisibility()
                .disabled(!model.canStartSubmission)
            Button(model.sending ? "Checking in…" : "Check in") {
                Task { await model.submit(scanned: model.codeText) }
            }
            .disabled(!model.canStartSubmission || model.codeText.trimmed.isEmpty)
            .accessibilityIdentifier("submit-trip-check-in")
        } footer: {
            Text("No phone or no connection? The driver can record you.")
        }
        if let outcome = model.outcome {
            Section {
                OutcomeNotice(outcome: outcome, purpose: .tripCheckIn) {
                    Task { await model.retryPendingSubmission() }
                }
            }
        }
    }
}
