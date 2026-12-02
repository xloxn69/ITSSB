import ITSSBDesignSystem
import SwiftUI

struct ChildTrips: Identifiable {
    let id: String
    var label: String
    var trips: [AssignmentSummary]

    /// Older answers keep assignments separate; equal names never prove identity.
    static func groups(_ assignments: [AssignmentSummary]) -> [ChildTrips] {
        var groups: [String: ChildTrips] = [:]
        for assignment in assignments {
            let key = assignment.studentId.map { "student:\($0)" } ?? "assignment:\(assignment.assignmentId)"
            var group = groups[key] ?? ChildTrips(id: key, label: assignment.familyStudentTitle, trips: [])
            group.trips.append(assignment)
            groups[key] = group
        }
        let ordered = groups.values.sorted { $0.id < $1.id }
        return ordered.map { group in
            let sameName = ordered.filter { $0.label == group.label }
            guard sameName.count > 1, let index = sameName.firstIndex(where: { $0.id == group.id }) else {
                return group
            }
            var named = group
            named.label += " · School record \(index + 1)"
            return named
        }
    }

    static func label(for assignment: AssignmentSummary, in assignments: [AssignmentSummary]) -> String {
        groups(assignments).first { child in
            child.trips.contains { $0.assignmentId == assignment.assignmentId }
        }?.label ?? assignment.familyStudentTitle
    }

    func tripTitle(_ assignment: AssignmentSummary) -> String {
        let label = assignment.tripTitle
        let same = trips.filter { $0.tripTitle == label }.sorted { $0.assignmentId < $1.assignmentId }
        guard same.count > 1, let index = same.firstIndex(where: { $0.assignmentId == assignment.assignmentId }) else {
            return label
        }
        return "\(label) · Trip \(index + 1)"
    }
}

extension AssignmentSummary {
    var familyStudentTitle: String {
        familyLabel.map { "\(studentDisplayName) · \($0)" } ?? studentDisplayName
    }
    var directionTitle: String { direction?.title ?? "Direction unavailable" }
    var tripTitle: String { "\(directionTitle) · \(routeLabel) · \(stopLabel)" }
}

struct AssignmentPicker: View {
    let assignments: [AssignmentSummary]
    let selected: String?
    /// Opens the I10 dashboard, when there is one.
    var onShowAll: (() -> Void)?
    let onSelect: (String) -> Void

    var body: some View {
        Menu {
            let children = ChildTrips.groups(assignments)
            if children.count > 1, let onShowAll {
                Button("All students", systemImage: "list.bullet", action: onShowAll)
            }
            ForEach(children) { child in
                Section(child.label) {
                    ForEach(child.trips) { item in
                        Button(child.tripTitle(item)) { onSelect(item.assignmentId) }
                            .disabled(item.assignmentId == selected)
                    }
                }
            }
        } label: {
            Image(systemName: AppSymbols.students)
                .font(AppFonts.headline)
                .frame(width: AppSpacing.touchTarget, height: AppSpacing.touchTarget)
                .background(AppColors.surfaceMuted, in: .circle)
        }
        .accessibilityLabel("Choose child and trip")
        .tint(AppColors.textPrimary)
    }
}

/// A request approval has no assignment ID: always offer an explicit choice, even for one child.
struct ApprovedTripChoicesView: View {
    let assignments: [AssignmentSummary]
    let onSelect: (String) -> Void

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("Choose the student and direction you want to view. "
                         + "The school may still be updating your approved trips.")
                        .font(AppFonts.body)
                        .foregroundStyle(AppColors.textSecondary)
                }
                ForEach(ChildTrips.groups(assignments)) { child in
                    Section(child.label) {
                        ForEach(child.trips) { assignment in
                            Button(child.tripTitle(assignment)) { onSelect(assignment.assignmentId) }
                                .font(AppFonts.body)
                        }
                    }
                }
            }
            .crosswalkList()
            .navigationTitle("Choose a trip")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}
