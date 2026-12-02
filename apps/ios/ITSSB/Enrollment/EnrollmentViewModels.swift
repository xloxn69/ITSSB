import Foundation
import Observation

/// Link parsing never opens the scanned URL. Controlled school hosts are build configuration.
enum EnrollmentLinks {
    static let allowedHosts = hosts(from: Bundle.main.object(forInfoDictionaryKey: "InvitationLinkHosts") as? String)

    static func hosts(from value: String?) -> Set<String> {
        var hosts: Set<String> = ["example.invalid"]
        for item in (value ?? "").split(separator: ",") {
            let candidate = item.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !candidate.contains("*"),
                  let url = URLComponents(string: "https://\(candidate)"), let host = url.host, !host.isEmpty,
                  url.user == nil, url.password == nil, url.path.isEmpty, url.query == nil, url.fragment == nil,
                  url.port == nil || (1...65_535).contains(url.port ?? 0) else { continue }
            hosts.insert(url.port.map { "\(host):\($0)" } ?? host)
        }
        return hosts
    }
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

    func makeRequestsModel() -> RequestsViewModel { RequestsViewModel(source: source) }

    var parsedCode: String? {
        ScopedToken.parse(codeText, purpose: .routeEnrollment, allowedHosts: EnrollmentLinks.allowedHosts)
    }

    var canSend: Bool {
        // Send only the invitation on screen: a half-edited or different code blocks it.
        guard case let .form(token, _) = phase, parsedCode == token, !fieldsLocked, outcome != .sent else {
            return false
        }
        return relationship != nil && (relationship != .guardian || !applicantName.trimmed.isEmpty)
            && !studentName.trimmed.isEmpty && !address.trimmed.isEmpty && stop != nil
    }

    var submittedRequest: EnrollmentRequestInput? { pending }
    var fieldsLocked: Bool { sending || pending != nil }
    var canRetry: Bool { !sending && pending != nil && outcome == .unconfirmed }

    /// Scanning fills a draft; it never submits or replaces an unanswered request.
    @discardableResult
    func useScannedInvitation(_ text: String) -> Bool {
        guard !fieldsLocked, outcome != .sent, phase != .checking,
              let token = ScopedToken.parse(text, purpose: .routeEnrollment,
                                            allowedHosts: EnrollmentLinks.allowedHosts) else { return false }
        codeText = ScopedToken.format(token)
        phase = .enterCode
        stop = nil
        edited()
        return true
    }

    func checkCode() async {
        guard !fieldsLocked, phase != .checking else { return }
        guard let token = parsedCode else { phase = .problem(.invalid); return }
        let reviewed: String? = if case let .form(previous, _) = phase { previous } else { nil }
        phase = .checking
        do {
            switch try await source.preview(token: token) {
            case .ready(let preview):
                // A chosen stop belongs to the invitation it came from; a different one starts over.
                if reviewed != token { dropRouteStop() }
                phase = .form(token: token, preview: preview)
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

    /// The code text changed. A different invitation invalidates the checked preview and
    /// its stop, so the old route can never be sent under a new code; names, address and
    /// note stay. Reformatting the same code (case, dashes) keeps the review, including
    /// the incomplete steps while a character is retyped.
    func codeEdited() {
        edited()
        guard !fieldsLocked else { return }
        switch phase {
        case let .form(token, _):
            // Mid-edit (not yet a whole code) keeps the review; Send stays blocked until the
            // code matches again. A whole different code discards the review and its stop.
            if let code = parsedCode, code != token {
                phase = .enterCode
                dropRouteStop()
            }
        case .problem, .failed, .signedOut:
            // An answer about the previous code must not stay under a new one.
            phase = .enterCode
        case .enterCode, .checking:
            break
        }
    }

    /// A specific stop belongs to one route. "Let the school choose" applies to any route, so it stays.
    private func dropRouteStop() {
        if case .stop = stop { stop = nil }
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

    func makeRequestsModel() -> RequestsViewModel { RequestsViewModel(source: source) }

    var parsedCode: String? {
        ScopedToken.parse(codeText, purpose: .guardianLink, allowedHosts: EnrollmentLinks.allowedHosts)
    }

    var fieldsLocked: Bool { sending || pending != nil }
    var canRetry: Bool { !sending && pending != nil && outcome == .unconfirmed }
    var canSend: Bool { parsedCode != nil && !guardianName.trimmed.isEmpty && !fieldsLocked && outcome != .sent }

    @discardableResult
    func useScannedInvitation(_ text: String) -> Bool {
        guard !fieldsLocked, outcome != .sent,
              let token = ScopedToken.parse(text, purpose: .guardianLink,
                                            allowedHosts: EnrollmentLinks.allowedHosts) else { return false }
        codeText = ScopedToken.format(token)
        edited()
        return true
    }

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

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
