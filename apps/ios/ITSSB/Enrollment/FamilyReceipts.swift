import Foundation
import Observation

/// Read-only family records. A recorded outcome never establishes current custody.
struct FamilyTripReceipt: Identifiable, Equatable, Sendable {
    let id: String
    let routeLabel: String
    let studentDisplayName: String
    let stopLabel: String
    let state: RunState
    let rosterReceivedAt: Date
    let startedAt: Date?
    let endedAt: Date?
    let record: CheckInRecord?
}

struct FamilyReceiptPage: Equatable, Sendable {
    let assignmentId: String
    let receipts: [FamilyTripReceipt]
    let nextCursor: String?
}

protocol FamilyReceiptSource: Sendable {
    func tripCheckIn(assignmentId: String) -> AsyncThrowingStream<TripCheckIn, Error>
    func receipts(assignmentId: String, cursor: String?) -> AsyncThrowingStream<FamilyReceiptPage, Error>
}

enum FamilyReceiptState<Value: Equatable>: Equatable {
    case loading
    case ready(Value)
    case failed
    case signedOut
    case notPermitted
}

@Observable @MainActor
final class CurrentFamilyRecordModel {
    private(set) var state: FamilyReceiptState<TripCheckIn> = .loading
    private var generation = 0

    /// Tracking and check-in subscriptions can arrive in either order.
    func displayedState(for runId: String?) -> FamilyReceiptState<TripCheckIn> {
        guard case let .ready(trip) = state else { return state }
        return trip.runId == runId ? state : .loading
    }

    func clear() {
        generation += 1
        state = .loading
    }

    func watch(source: any FamilyReceiptSource, assignmentId: String) async {
        clear()
        let token = generation
        do {
            for try await value in source.tripCheckIn(assignmentId: assignmentId) {
                guard token == generation, !Task.isCancelled else { return }
                state = .ready(value)
            }
            if token == generation, !Task.isCancelled, state == .loading { state = .failed }
        } catch {
            guard token == generation, !Task.isCancelled else { return }
            if let access = error as? EnrollmentAccessError {
                state = access == .signedOut ? .signedOut : .notPermitted
            } else { state = .failed }
        }
    }
}

@Observable @MainActor
final class FamilyReceiptHistoryModel {
    private(set) var state: FamilyReceiptState<FamilyReceiptPage> = .loading
    private(set) var cursor: String?
    private(set) var previous: [String?] = []
    private(set) var attempt = 0
    private var assignmentId: String?
    private var generation = 0

    func select(_ id: String) {
        guard assignmentId != id else { return }
        assignmentId = id
        cursor = nil
        previous = []
        invalidate()
    }

    func next() {
        guard case let .ready(page) = state, let next = page.nextCursor else { return }
        previous.append(cursor)
        cursor = next
        invalidate()
    }

    func back() {
        guard !previous.isEmpty else { return }
        cursor = previous.removeLast()
        invalidate()
    }

    func reload() { invalidate() }

    func clear() {
        generation += 1
        state = .loading
    }

    private func invalidate() {
        clear()
        attempt += 1
    }

    func watch(source: any FamilyReceiptSource, assignmentId: String) async {
        if self.assignmentId != assignmentId {
            self.assignmentId = assignmentId
            cursor = nil
            previous = []
        }
        clear()
        let token = generation
        do {
            for try await page in source.receipts(assignmentId: assignmentId, cursor: cursor) {
                guard token == generation, !Task.isCancelled else { return }
                guard page.assignmentId == assignmentId, page.receipts.count <= 10,
                      Set(page.receipts.map(\.id)).count == page.receipts.count,
                      page.nextCursor == nil || (page.nextCursor != cursor
                          && !previous.contains(page.nextCursor)) else {
                    state = .failed
                    return
                }
                state = .ready(page)
            }
            if token == generation, !Task.isCancelled, state == .loading { state = .failed }
        } catch {
            guard token == generation, !Task.isCancelled else { return }
            if let access = error as? EnrollmentAccessError {
                state = access == .signedOut ? .signedOut : .notPermitted
            } else { state = .failed }
        }
    }
}

extension CheckInRecord {
    /// Student wording is third-person here: a guardian must never be told it was their scan.
    var familyReceiptTitle: String {
        switch source {
        case .studentQrClaim: "Student scan recorded"
        case .staffRecorded: boarded ? "Boarding recorded by staff" : "Not boarded recorded by staff"
        case .staffCorrection: boarded ? "Corrected to boarded by staff" : "Corrected to not boarded by staff"
        }
    }
}
