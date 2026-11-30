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
    var relationship: EnrollmentRelationship?
    var applicantName = ""
    var studentName = ""
    var address = ""
    var note = ""
    var stop: StopChoice?
    private(set) var phase: Phase = .enterCode
    private(set) var sending = false
    private(set) var outcome: CommandOutcome?

    /// A pending command owns both its identity and its exact submitted details.
    private(set) var requestId: String
    private var pending: EnrollmentRequestInput?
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
        guard case .form = phase, !fieldsLocked, outcome != .sent else { return false }
        return relationship != nil && (relationship != .guardian || !applicantName.trimmed.isEmpty)
            && !studentName.trimmed.isEmpty && !address.trimmed.isEmpty && stop != nil
    }

    var submittedRequest: EnrollmentRequestInput? { pending }
    var fieldsLocked: Bool { sending || pending != nil }
    var canRetry: Bool { !sending && pending != nil && outcome == .unconfirmed }

    func checkCode() async {
        guard !fieldsLocked, phase != .checking else { return }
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
        guard !sending, outcome != .sent else { return }
        if pending == nil {
            guard case let .form(token, _) = phase, canSend, let stop else { return }
            let stopId: String? = if case let .stop(id) = stop { id } else { nil }
            pending = EnrollmentRequestInput(
                requestId: requestId, token: token, studentName: studentName.trimmed, address: address.trimmed,
                stopId: stopId, note: note.trimmed.isEmpty ? nil : note.trimmed,
                relationship: relationship, applicantName: relationship == .guardian ? applicantName.trimmed : nil)
        }
        guard let pending else { return }
        sending = true
        defer { sending = false }
        do {
            outcome = try await source.requestEnrollment(pending)
        } catch {
            outcome = .unconfirmed
        }
        if outcome != .unconfirmed, outcome != .sent { self.pending = nil }
    }

    func retryPendingSubmission() async {
        guard canRetry else { return }
        await send()
    }

    @discardableResult
    func startAnotherRequest() -> Bool {
        guard !sending, outcome == .sent else { return false }
        pending = nil
        outcome = nil
        requestId = UUID().uuidString
        codeText = ""
        relationship = nil
        applicantName = ""
        studentName = ""
        address = ""
        note = ""
        stop = nil
        phase = .enterCode
        return true
    }

    /// Only a definitive refusal permits a new draft and a new command identity.
    func edited() {
        guard !fieldsLocked, outcome != nil else { return }
        requestId = UUID().uuidString
        outcome = nil
    }
}

/// Link a student with a school-issued, single-use guardian code.
@MainActor @Observable
final class LinkStudentViewModel {
    var codeText = ""
    var guardianName = ""
    private(set) var sending = false
    private(set) var outcome: CommandOutcome?
    private(set) var requestId: String
    private struct Submission {
        let requestId: String
        let token: String
        let guardianName: String
    }
    private var pending: Submission?
    private let source: any EnrollmentSource

    init(source: any EnrollmentSource, initialCode: String = "", requestId: String = UUID().uuidString) {
        self.source = source
        self.codeText = initialCode
        self.requestId = requestId
    }

    var parsedCode: String? {
        ScopedToken.parse(codeText, purpose: .guardianLink, allowedHosts: EnrollmentLinks.allowedHosts)
    }

    var fieldsLocked: Bool { sending || pending != nil }
    var canRetry: Bool { !sending && pending != nil && outcome == .unconfirmed }
    var canSend: Bool { parsedCode != nil && !guardianName.trimmed.isEmpty && !fieldsLocked && outcome != .sent }

    func send() async {
        guard !sending, outcome != .sent else { return }
        if pending == nil {
            guard canSend, let token = parsedCode else { return }
            pending = Submission(requestId: requestId, token: token, guardianName: guardianName.trimmed)
        }
        guard let pending else { return }
        sending = true
        defer { sending = false }
        do {
            outcome = try await source.requestLink(requestId: pending.requestId, token: pending.token,
                                                   guardianName: pending.guardianName)
        } catch {
            outcome = .unconfirmed
        }
        if outcome != .unconfirmed, outcome != .sent { self.pending = nil }
    }

    func retryPendingSubmission() async {
        guard canRetry else { return }
        await send()
    }

    @discardableResult
    func startAnotherRequest() -> Bool {
        guard !sending, outcome == .sent else { return false }
        pending = nil
        outcome = nil
        requestId = UUID().uuidString
        codeText = ""
        guardianName = ""
        return true
    }

    func edited() {
        guard !fieldsLocked, outcome != nil else { return }
        requestId = UUID().uuidString
        outcome = nil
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
