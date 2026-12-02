/// School contact shared with signed-in families. Available before enrollment approval.
struct SchoolTransportContactDTO: Decodable, Equatable, Sendable {
    let officeName: String
    let phone: String?
    let email: String?
    let hours: String?
}

struct SchoolTransportContactReplyDTO: Decodable {
    let schemaVersion: Int
    let status: String
    let contact: SchoolTransportContactDTO?
}
