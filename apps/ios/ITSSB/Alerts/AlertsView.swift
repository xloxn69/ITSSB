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
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }
    @Environment(\.tabRefresh) private var tabRefresh
    @Environment(\.calendar) private var calendar
    @Environment(\.timeZone) private var timeZone

    private var inboxCalendar: Calendar {
        var local = calendar
        local.timeZone = timeZone
        return local
    }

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
                            .environment(\.tabPageActivity, tabPageActivity)
                            .tabPageVisibility()
                            .onChange(of: tabIsActive, initial: true) { _, active in
                                if active { readMarks.markRead(alertId) }
                            }
                    } else {
                        if model.state == .loading {
                            ProgressView("Checking this alert…")
                        } else {
                            FitOrScroll {
                                EmptyStateView("Alert unavailable", symbol: AppSymbols.noAccess,
                                               detail: "Return to Alerts to check the latest available entries.")
                            }
                        }
                    }
                }
        }
        #if DEBUG
        // `-ITSSBOpen alert` opens the first alert (I21), for screenshots.
        .onAppear {
            if DebugLaunch.opens == "missingAlert" { path = ["fictional_missing_alert"] }
            if DebugLaunch.opens == "alertPreferences" { section = .preferences }
        }
        .onChange(of: model.alerts.first?.alertId) { _, id in
            if DebugLaunch.opens == "alert", path.isEmpty, let id { path = [id] }
        }
        #endif
        .onChange(of: tabIsActive, initial: true) { _, active in model.setVisible(active) }
        .onChange(of: tabRefresh) { if tabIsActive, model.needsRecovery { model.reload() } }
        .onDisappear { model.stop() }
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
                               detail: "Check your connection and try again. Any unanswered change is kept for retry.",
                               tint: AppColors.statusOffline, action: ("Try again", { model.reload() }))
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
                                    failed: model.saveFailed.contains(assignment.assignmentId),
                                    rejected: model.saveRejected.contains(assignment.assignmentId),
                                    pending: model.pending[assignment.assignmentId],
                                    unavailable: model.preferenceUnavailable.contains(assignment.assignmentId),
                                    loadFailed: model.preferenceFailed.contains(assignment.assignmentId),
                                    onRetry: { Task { await model.retrySave(assignmentId: assignment.assignmentId) } },
                                    onReload: { model.reloadPreference(assignmentId: assignment.assignmentId) },
                                    onTripUpdates: { enabled in
                                        guard let preference = model.preferences[assignment.assignmentId]
                                        else { return }
                                        Task { await model.save(assignmentId: assignment.assignmentId,
                                                                enabled: preference.approachingEnabled,
                                                                minutes: preference.approachingMinutes,
                                                                tripUpdatesEnabled: enabled) }
                                    }
                                ) { enabled, minutes in
                                        Task { await model.save(assignmentId: assignment.assignmentId, enabled: enabled,
                                                                minutes: minutes) }
                                    }
                            }
                        }
                    } else if model.alerts.isEmpty {
                        Section("Recent alerts") {
                            Label("No alerts yet", systemImage: "bell")
                                .font(AppFonts.headline)
                            Text("Bus alerts will appear here when there's something to report.")
                                .font(AppFonts.callout)
                                .foregroundStyle(AppColors.textSecondary)
                        }
                    } else {
                        ForEach(AlertInbox.days(model.alerts, calendar: inboxCalendar)) { day in
                            Section {
                                ForEach(day.alerts) { alert in
                                    NavigationLink(value: alert.alertId) {
                                        AlertRow(alert: alert, unread: !readMarks.isRead(alert.alertId),
                                                 tripLabel: AlertInbox.tripLabel(for: alert,
                                                                                assignments: model.assignments),
                                                 calendar: inboxCalendar)
                                    }
                                    .accessibilityIdentifier("inbox-alert-\(alert.alertId)")
                                }
                            } header: {
                                Text(day.date, format: .dateTime.day().month(.wide).year())
                            } footer: {
                                Text("Dates and times use this phone's time zone. "
                                     + "Trip labels reflect current approved assignments.")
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
    let rejected: Bool
    let pending: AlertPreferenceCommand?
    let unavailable: Bool
    let loadFailed: Bool
    let onRetry: () -> Void
    let onReload: () -> Void
    let onTripUpdates: (Bool) -> Void
    let onChange: (Bool, Int) -> Void

    private static let choices = [2, 3, 5, 7, 10, 15]

    var body: some View {
        Section(contextLabel) {
            if let preference {
                Toggle("Phone alerts for cancellations and replacement starts", isOn: Binding(
                    get: { preference.tripUpdatesEnabled }, set: onTripUpdates))
                    .disabled(pending != nil)
                    .accessibilityIdentifier("trip-update-preference-\(assignment.assignmentId)")
                Text("Trip updates stay in Activity even when phone notifications are off. "
                     + "Phone delivery also needs notification permission.")
                    .foregroundStyle(AppColors.textSecondary)
                Toggle("Alert me when the bus is about to reach \(assignment.stopLabel)", isOn: Binding(
                    get: { preference.approachingEnabled },
                    set: { onChange($0, preference.approachingMinutes) }))
                    .disabled(pending != nil)
                Picker("How far ahead", selection: Binding(
                    get: { preference.approachingMinutes },
                    set: { onChange(true, $0) })) {
                    ForEach(Array(Set(Self.choices + [preference.approachingMinutes])).sorted(), id: \.self) {
                        Text("About \($0) min").tag($0)
                    }
                }
                .disabled(pending != nil || !preference.approachingEnabled)
                if let pending {
                    Text("Requested: \(choice(pending.enabled, pending.minutes)). "
                         + "Last confirmed: \(choice(preference.approachingEnabled, preference.approachingMinutes)).")
                        .foregroundStyle(AppColors.textSecondary)
                    if let updates = pending.tripUpdatesEnabled {
                        Text("Trip updates requested: \(updates ? "On" : "Off"). "
                             + "Last confirmed: \(preference.tripUpdatesEnabled ? "On" : "Off").")
                            .foregroundStyle(AppColors.textSecondary)
                    }
                }
                if rejected {
                    Banner("Change refused.", message: "Check the available choices and try again.", tone: .stale)
                }
                if saving { ProgressView("Saving your choice…") }
                if failed && !saving {
                    let matches = pending?.enabled == preference.approachingEnabled
                        && pending?.minutes == preference.approachingMinutes
                        && (pending?.tripUpdatesEnabled == nil
                            || pending?.tripUpdatesEnabled == preference.tripUpdatesEnabled)
                    Banner(matches ? "Saved choice updated." : "Save not confirmed.",
                           message: matches
                            ? "The school now reports your requested choice. Retry save to finish before editing again."
                            : "Your change may already be saved. Retry the same change before editing again.",
                           tone: .stale)
                    Button("Retry save", action: onRetry).buttonStyle(.secondary)
                }
            } else if unavailable {
                Text("Alert preferences are not available for this trip. Your school may need to restore access.")
                    .foregroundStyle(AppColors.textSecondary)
                Button("Try again", action: onReload).buttonStyle(.secondary)
            } else if !loadFailed {
                Text("Loading…").foregroundStyle(AppColors.textSecondary)
            }
            if loadFailed && !unavailable {
                Text("Couldn't load the latest choice. Any unanswered change is kept for retry.")
                    .foregroundStyle(AppColors.textSecondary)
                Button("Try again", action: onReload).buttonStyle(.secondary)
            }
        }
        .font(AppFonts.callout)
    }

    private func choice(_ enabled: Bool, _ minutes: Int) -> String {
        enabled ? "On, about \(minutes) minutes ahead" : "Off"
    }
}

private struct AlertRow: View {
    let alert: AlertItem
    var unread = false
    let tripLabel: String?
    let calendar: Calendar

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.xxs) {
            Text(tripLabel ?? "Trip details unavailable")
                .font(AppFonts.callout)
                .foregroundStyle(AppColors.textPrimary)
            HStack(spacing: AppSpacing.sm) {
                if unread {
                    Circle().fill(AppColors.brandText)
                        .frame(width: AppSpacing.sm, height: AppSpacing.sm)
                        .accessibilityLabel("Unread")
                }
                Text(alert.title)
                    .font(unread ? AppFonts.headline : AppFonts.body)
                    .foregroundStyle(AppColors.textPrimary)
            }
            Text("\(unread ? "Unread" : "Read") · "
                 + "\(alert.tripUpdate == nil ? "Sent" : "Recorded") \(dateTime(alert.createdAt))")
                .font(AppFonts.footnote)
                .foregroundStyle(AppColors.textSecondary)
            if let estimate = alert.estimate {
                Text("Estimated arrival \(dateTime(estimate.arrivalAt)), "
                     + "from an estimate made at \(dateTime(estimate.generatedAt)).")
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            } else if let update = alert.tripUpdate {
                Text(update.serviceDate.map {
                    "Service date \($0). Earlier school update; view current trip for status."
                }
                     ?? "Earlier school update; view current trip for status.")
                    .font(AppFonts.footnote)
                    .foregroundStyle(AppColors.textSecondary)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func dateTime(_ date: Date) -> String { AlertInbox.dateTime(date, calendar: calendar) }
}
