import Foundation
import Observation

/// Allowed hosts for scanned links. The real domain is a deployment decision
/// (docs/08 §9); until it exists, typed codes and the documentation host work.
enum EnrollmentLinks {
    static let allowedHosts: Set<String> = ["example.invalid"]
}

/// I05 → I06 → I07/I08: enter a route code, review the route, send the private request once.
@MainActor @Observable
final class JoinRouteViewModel {
    enum Phase: Equatable {
        case enterCode
        case checking
        case problem(TokenProblem)
        case signedOut
        case failed
        case form(token: String, preview: InvitationPreview)
    }

    enum StopChoice: Equatable {
        case stop(String)
        case schoolChooses
    }

    var codeText = ""
    var studentName = ""
    var address = ""
    var note = ""
    var stop: StopChoice?
    private(set) var phase: Phase = .enterCode
    private(set) var sending = false
    private(set) var outcome: CommandOutcome?

    /// One identity for this request, reused by every resend: a double tap
    /// or a retry after a lost answer never makes a second request.
    let requestId: String
    private let source: any EnrollmentSource

    init(source: any EnrollmentSource, initialCode: String = "", requestId: String = UUID().uuidString) {
        self.source = source
        self.codeText = initialCode
        self.requestId = requestId
    }

    var parsedCode: String? {
        ScopedToken.parse(codeText, purpose: .routeEnrollment, allowedHosts: EnrollmentLinks.allowedHosts)
    }

    var canSend: Bool {
        guard case .form = phase, !sending else { return false }
        return !studentName.trimmed.isEmpty && !address.trimmed.isEmpty && stop != nil
    }

    func checkCode() async {
        guard let token = parsedCode else { phase = .problem(.invalid); return }
        phase = .checking
        do {
            switch try await source.preview(token: token) {
            case .ready(let preview): phase = .form(token: token, preview: preview)
            case .problem(let problem): phase = .problem(problem)
            case .signedOut, .notPermitted: phase = .signedOut
            }
        } catch {
            phase = .failed
        }
    }

    func send() async {
        guard case let .form(token, _) = phase, canSend, let stop else { return }
        sending = true
        defer { sending = false }
        let stopId: String? = if case let .stop(id) = stop { id } else { nil }
        do {
            outcome = try await source.requestEnrollment(EnrollmentRequestInput(
                requestId: requestId, token: token, studentName: studentName.trimmed, address: address.trimmed,
                stopId: stopId, note: note.trimmed.isEmpty ? nil : note.trimmed))
        } catch {
            outcome = .unconfirmed
        }
    }

    /// Editing clears an old refusal. The identity stays: refused requests
    /// aren't stored, and an unconfirmed one must be resent unchanged.
    func edited() {
        if let outcome, outcome != .unconfirmed { self.outcome = nil }
    }
}

/// Link a student with a school-issued, single-use guardian code.
@MainActor @Observable
final class LinkStudentViewModel {
    var codeText = ""
    var guardianName = ""
    private(set) var sending = false
    private(set) var outcome: CommandOutcome?
    let requestId: String
    private let source: any EnrollmentSource

    init(source: any EnrollmentSource, initialCode: String = "", requestId: String = UUID().uuidString) {
        self.source = source
        self.codeText = initialCode
        self.requestId = requestId
    }

    var parsedCode: String? {
        ScopedToken.parse(codeText, purpose: .guardianLink, allowedHosts: EnrollmentLinks.allowedHosts)
    }

    var canSend: Bool { parsedCode != nil && !guardianName.trimmed.isEmpty && !sending && outcome != .sent }

    func send() async {
        guard canSend, let token = parsedCode else { return }
        sending = true
        defer { sending = false }
        do {
            outcome = try await source.requestLink(requestId: requestId, token: token,
                                                   guardianName: guardianName.trimmed)
        } catch {
            outcome = .unconfirmed
        }
    }
}

/// Lists the account's own enrollment and guardian requests.
@MainActor @Observable
final class RequestsViewModel {
    enum State: Equatable {
        case loading
        case failed
        case signedOut
        case ready(RequestsSnapshot)
    }

    private(set) var state: State = .loading
    private let source: any EnrollmentSource

    init(source: any EnrollmentSource) {
        self.source = source
    }

    func watch() async {
        do {
            for try await value in source.requests() { state = .ready(value) }
        } catch let error as EnrollmentAccessError {
            state = error == .signedOut ? .signedOut : .failed
        } catch {
            state = .failed
        }
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
