import Foundation
import Observation

/// Only the signed-in account's server-provided request history, with explicit recovery.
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
    private var generation = UUID()

    init(source: any EnrollmentSource) { self.source = source }

    func watch() async {
        let attempt = UUID()
        generation = attempt
        state = .loading
        do {
            for try await value in source.requests() {
                guard generation == attempt, !Task.isCancelled else { return }
                state = .ready(value)
            }
            guard generation == attempt, !Task.isCancelled else { return }
            state = .failed
        } catch {
            guard generation == attempt, !Task.isCancelled else { return }
            state = (error as? EnrollmentAccessError) == .signedOut ? .signedOut : .failed
        }
    }
}
