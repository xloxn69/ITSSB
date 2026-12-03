import Foundation
import Observation

/// One assignment's current run; commands never survive a change of run.
@MainActor @Observable
final class CheckInViewModel {
    enum TripState: Equatable {
        case loading
        case failed
        case ready(TripCheckIn)
    }

    private struct Submission: Equatable {
        let assignmentId: String
        let runId: String
        let requestId: String
        let token: String
        let generation: UUID
    }

    var codeText = ""
    private(set) var trip: TripState = .loading
    private(set) var sending = false
    private(set) var outcome: CommandOutcome?
    private(set) var requestId: String
    private let assignmentID: String
    private(set) var currentAssignment: OwnAssignment?
    private let source: any EnrollmentSource
    private var assignmentReadID = UUID()
    private var runId: String?
    private var generation = UUID()
    private var pending: Submission?

    init(source: any EnrollmentSource, assignment: OwnAssignment, requestId: String = UUID().uuidString) {
        self.source = source
        self.assignmentID = assignment.id
        self.requestId = requestId
    }

    /// A receipt bridges subscription latency only within its original run.
    /// Acceptance time orders offline corrections; the subscription wins ties
    /// and also wins when a preview/older local value has no ordering time.
    var record: CheckInRecord? {
        guard case let .ready(current) = trip, current.runId != nil else { return nil }
        let receipt: CheckInRecord? = if case let .recorded(record, _) = outcome { record } else { nil }
        guard let stored = current.record else { return receipt }
        guard let receipt, let storedTime = stored.receivedAt, let receiptTime = receipt.receivedAt,
              receiptTime > storedTime else { return stored }
        return receipt
    }

    var alreadyRecorded: Bool {
        if case let .recorded(receipt, alreadyRecorded: true) = outcome { return receipt == record }
        return false
    }

    var canStartSubmission: Bool {
        guard case let .ready(current) = trip else { return false }
        return current.runId != nil && !sending && pending == nil && record == nil
    }

    /// True while a read restarts after a failure; the failed trip stays until a value arrives.
    private(set) var rereading = false

    /// Display metadata can change between runs while the selected assignment's ID stays the same.
    /// This read never retargets or cancels an attendance command.
    func watchAssignment() async {
        let readID = UUID()
        assignmentReadID = readID
        currentAssignment = nil
        defer {
            if assignmentReadID == readID { currentAssignment = nil }
        }
        do {
            for try await assignments in source.ownAssignments() {
                guard !Task.isCancelled, assignmentReadID == readID else { return }
                currentAssignment = assignments.first { $0.id == assignmentID }
            }
        } catch {
            // Only the display metadata is unavailable. The trip read owns retry and command state.
        }
    }

    /// Reads the current trip. Calling it again after a failure restarts only the read: an
    /// unanswered command for the same run stays reconcilable, and a new run clears it.
    func watch() async {
        rereading = trip == .failed
        defer { if !Task.isCancelled { rereading = false } }
        var received = false
        do {
            for try await value in source.tripCheckIn(assignmentId: assignmentID) {
                guard !Task.isCancelled else { return }
                received = true
                if value.runId != runId {
                    // The initial loaded run keeps the injected identity for deterministic tests.
                    if trip != .loading { requestId = UUID().uuidString }
                    generation = UUID()
                    pending = nil
                    outcome = nil
                    codeText = ""
                    sending = false
                    runId = value.runId
                }
                trip = .ready(value)
                rereading = false
            }
            // A subscription that ends before its first value has answered nothing.
            if !received, !Task.isCancelled { trip = .failed }
        } catch {
            if !Task.isCancelled { trip = .failed }
        }
    }

    /// Camera and manual entry both capture the complete command before sending.
    func submit(scanned text: String) async {
        guard canStartSubmission, let runId else { return }
        guard let token = ScopedToken.parse(text, purpose: .tripCheckIn, allowedHosts: EnrollmentLinks.allowedHosts)
        else { outcome = .problem(.invalid); return }
        pending = Submission(assignmentId: assignmentID, runId: runId, requestId: requestId,
                             token: token, generation: generation)
        await retryPendingSubmission()
    }

    /// An uncertain acknowledgement may only resend the original immutable command.
    func retryPendingSubmission() async {
        guard !sending, let command = pending, command.generation == generation,
              command.assignmentId == assignmentID, case let .ready(current) = trip,
              current.runId == command.runId else { return }
        sending = true
        let result: CommandOutcome
        do {
            result = try await source.recordCheckIn(requestId: command.requestId, token: command.token,
                                                   runId: command.runId)
        } catch {
            result = .unconfirmed
        }
        // Cancellation cannot retract an already sent mutation. Fence its answer
        // so it cannot change the next run's record or its in-flight state.
        guard command.generation == generation, pending == command else { return }
        sending = false
        outcome = result
        if result != .unconfirmed {
            pending = nil
            switch result {
            case .recorded: break
            default: requestId = UUID().uuidString
            }
        }
    }
}
