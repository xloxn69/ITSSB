import Foundation
import Observation

enum SchoolContactState: Equatable, Sendable {
    case checking, reconnecting, unpublished, signedOut, failed
    case ready(SchoolTransportContactDTO)
}

protocol SchoolContactSource: Sendable {
    func connection() -> AsyncStream<Bool>
    func updates(readID: UUID) -> AsyncThrowingStream<SchoolContactState, Error>
}

struct ConvexSchoolContactSource: SchoolContactSource {
    let client: any ConvexQuerying

    func connection() -> AsyncStream<Bool> { client.connectionStates() }

    func updates(readID: UUID) -> AsyncThrowingStream<SchoolContactState, Error> {
        // Each visit, retry and reconnect must get a new server result.
        client.subscribe("schoolContact:get", args: ["readKey": readID.uuidString],
                         as: SchoolTransportContactReplyDTO.self) { reply in
            guard reply.schemaVersion == 1 else { return .failed }
            switch reply.status {
            case "ready": return reply.contact.map(SchoolContactState.ready) ?? .unpublished
            case "access_unavailable": return .signedOut
            default: return .failed
            }
        }
    }
}

@MainActor
@Observable
final class SchoolContactModel {
    private(set) var state: SchoolContactState = .checking
    private(set) var readID = UUID()
    private(set) var connected = true

    func reset() {
        connected = true
        retry()
    }

    func retry() {
        readID = UUID()
        state = connected ? .checking : .reconnecting
    }

    func connectionChanged(_ connected: Bool) {
        guard self.connected != connected else { return }
        self.connected = connected
        retry()
    }

    func watch(_ source: any SchoolContactSource, readID: UUID) async {
        guard isCurrent(readID) else { return }
        do {
            for try await contact in source.updates(readID: readID) {
                guard isCurrent(readID) else { return }
                state = contact
            }
        } catch {
            // A disconnected or retired read cannot publish a failure either.
        }
        if isCurrent(readID) { state = .failed }
    }

    private func isCurrent(_ readID: UUID) -> Bool {
        self.readID == readID && connected && !Task.isCancelled
    }
}
