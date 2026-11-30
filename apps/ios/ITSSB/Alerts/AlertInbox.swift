import Foundation

enum AlertInbox {
    struct Day: Identifiable {
        let date: Date
        let alerts: [AlertItem]
        var id: Date { date }
    }

    /// Group the alert's sent date, never the estimate or the currently active run's date.
    static func days(_ alerts: [AlertItem], calendar: Calendar) -> [Day] {
        Dictionary(grouping: alerts) { calendar.startOfDay(for: $0.createdAt) }
            .map { date, items in
                Day(date: date, alerts: items.sorted {
                    if $0.createdAt != $1.createdAt { return $0.createdAt > $1.createdAt }
                    return $0.alertId < $1.alertId
                })
            }
            .sorted { $0.date > $1.date }
    }

    /// Labels are from the currently approved assignment; the alert keeps its own stop and times.
    static func tripLabel(for alert: AlertItem, assignments: [AssignmentSummary]) -> String? {
        for child in ChildTrips.groups(assignments) {
            if let trip = child.trips.first(where: { $0.assignmentId == alert.assignmentId }) {
                return "\(child.label) · \(child.tripTitle(trip))"
            }
        }
        return nil
    }

    static func dateTime(_ date: Date, calendar: Calendar) -> String {
        date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened,
                                        calendar: calendar, timeZone: calendar.timeZone))
    }
}
