import ITSSBDesignSystem
import SwiftUI
import UIKit

/// I-alerts: notification permission, per-student approaching-alert choice,
/// and the in-app inbox (docs/08 §9.1, docs/10 §8).
struct AlertsView: View {
    @State private var model: AlertsViewModel
    let registrar: PushRegistrar?
    let tracking: any LiveRunSource
    /// Opened alert IDs (I21).
    @State private var path: [String] = []
    @State private var readMarks = AlertReadMarks()
    @State private var section = AlertSection.activity

    private enum AlertSection: String, CaseIterable {
        case activity = "Activity"
        case preferences = "Preferences"
    }

    init(tracking: any LiveRunSource, notifications: any NotificationSource, registrar: PushRegistrar?) {
        _model = State(initialValue: AlertsViewModel(tracking: tracking, notifications: notifications))
        self.registrar = registrar
        self.tracking = tracking
    }

    var body: some View {
        NavigationStack(path: $path) {
            content
                .navigationTitle("Alerts")
                .navigationBarTitleDisplayMode(.inline)
                .navigationDestination(for: String.self) { alertId in
                    if let alert = model.alerts.first(where: { $0.alertId == alertId }) {
                        AlertDetailView(alert: alert,
                                        assignment: model.assignments.first { $0.assignmentId == alert.assignmentId },
                                        tracking: tracking, childLabel: ChildTrips.groups(model.assignments).first {
                                            $0.trips.contains { $0.assignmentId == alert.assignmentId }
                                        }?.label)
                            .onAppear { readMarks.markRead(alertId) }
                    }
                }
        }
        #if DEBUG
        // `-ITSSBOpen alert` opens the first alert (I21), for screenshots.
        .onChange(of: model.alerts.first?.alertId) { _, id in
            if DebugLaunch.opens == "alert", path.isEmpty, let id { path = [id] }
        }
        #endif
        .onAppear { model.start() }
        .onDisappear { model.stop() }
        .task { await registrar?.refresh() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            ProgressView("Loading alerts…")
                .font(AppFonts.body)
                .foregroundStyle(AppColors.textSecondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .unavailable:
            FitOrScroll {
                EmptyStateView("Alerts not available", symbol: "bell.slash",
                               detail: "This account isn't linked to an approved route.")
            }
        case .failed:
            FitOrScroll {
                EmptyStateView("Couldn't load alerts", symbol: AppSymbols.failed,
                               detail: "Check your connection. Alerts will show again when it's back.",
                               tint: AppColors.statusOffline)
            }
        case .ready:
            VStack(spacing: 0) {
                Picker("Alerts section", selection: $section) {
                    ForEach(AlertSection.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, AppSpacing.screen)
                .padding(.vertical, AppSpacing.sm)
                List {
                    if section == .preferences {
                        if let registrar { PermissionSection(registrar: registrar) }
                        ForEach(ChildTrips.groups(model.assignments)) { child in
                            ForEach(child.trips) { assignment in
                                PreferenceSection(
                                    contextLabel: "\(child.label) · \(child.tripTitle(assignment))",
                                    assignment: assignment, preference: model.preferences[assignment.assignmentId],
                                    saving: model.saving.contains(assignment.assignmentId),
                                    failed: model.saveFailed.contains(assignment.assignmentId)) { enabled, minutes in
                                        Task { await model.save(assignmentId: assignment.assignmentId, enabled: enabled,
                                                                minutes: minutes) }
                                    }
                            }
                        }
                    } else {
                        Section("Recent alerts") {
                            if model.alerts.isEmpty {
                                Label("No alerts yet", systemImage: "bell")
                                    .font(AppFonts.headline)
                                Text("Bus alerts will appear here when there's something to report.")
                                    .font(AppFonts.callout)
                                    .foregroundStyle(AppColors.textSecondary)
                            }
                            ForEach(model.alerts) { alert in
                                NavigationLink(value: alert.alertId) {
                                    AlertRow(alert: alert, unread: !readMarks.isRead(alert.alertId))
                                }
                            }
                        }
                    }
                }
                .crosswalkList()
            }
            .crosswalkList()
        }
    }
}

private struct PermissionSection: View {
    let registrar: PushRegistrar

    var body: some View {
        Section {
            switch registrar.permission {
            case .authorized, .provisional:
                Label(registrar.pushEnabled ? "Notifications are on for this iPhone."
                          : "Notifications are allowed. This iPhone isn't registered for them yet.",
                      systemImage: registrar.pushEnabled ? "bell.badge" : "bell")
            case .notDetermined:
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    Text("Allow notifications to hear about your bus when the app is closed.")
                    Button("Allow notifications") { Task { await registrar.requestPermission() } }
                        .buttonStyle(.primary)
                }
            case .denied:
                VStack(alignment: .leading, spacing: AppSpacing.sm) {
                    Text("Notifications are off for ITSSB in Settings. Alerts still appear in this list.")
                    Button("Open Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }
                    .buttonStyle(.secondary)
                }
            }
            if registrar.registrationFailed {
                Banner("Couldn't update this iPhone's notification settings.",
                       message: "Will retry when you return.", tone: .stale)
            }
        }
        .font(AppFonts.callout)
        .foregroundStyle(AppColors.textPrimary)
    }
}

private struct PreferenceSection: View {
    let contextLabel: String
    let assignment: AssignmentSummary
    let preference: NotificationPreference?
    let saving: Bool
    let failed: Bool
    let onChange: (Bool, Int) -> Void

    private static let choices = [2, 3, 5, 7, 10, 15]

    var body: some View {
        Section(contextLabel) {
            if let preference {
                Toggle("Alert me when the bus is about to reach \(assignment.stopLabel)", isOn: Binding(
                    get: { preference.approachingEnabled },
                    set: { onChange($0, preference.approachingMinutes) }))
                    .disabled(saving)
                Picker("How far ahead", selection: Binding(
                    get: { preference.approachingMinutes },
                    set: { onChange(true, $0) })) {
                    ForEach(Array(Set(Self.choices + [preference.approachingMinutes])).sorted(), id: \.self) {
                        Text("About \($0) min").tag($0)
                    }
                }
                .disabled(saving || !preference.approachingEnabled)
                if failed {
                    Banner("Couldn't save.", message: "Your previous choice is still in effect.", tone: .stale)
                }
            } else {
                Text("Loading…").foregroundStyle(AppColors.textSecondary)
            }
        }
        .font(AppFonts.callout)
    }
}

private struct AlertRow: View {
    let alert: AlertItem
    var unread = false

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xxs) {
            HStack(spacing: AppSpacing.sm) {
                if unread {
                    Circle().fill(AppColors.brandText)
                        .frame(width: AppSpacing.sm, height: AppSpacing.sm)
                        .accessibilityLabel("Unread")
                }
                Text("Bus approaching \(alert.stopLabel)")
                    .font(unread ? AppFonts.headline : AppFonts.body)
                    .foregroundStyle(AppColors.textPrimary)
            }
            Text("Estimated arrival \(time(alert.predictedArrivalAt)), "
                 + "from an estimate made at \(time(alert.predictionGeneratedAt)).")
                .font(AppFonts.footnote)
                .foregroundStyle(AppColors.textSecondary)
        }
        .accessibilityElement(children: .combine)
    }

    private func time(_ date: Date) -> String { StatusCopy.capturedTime(date, timeZone: .current) }
}
