import Foundation

/// A validated external link can fill an invitation draft. It cannot send one.
enum SchoolInvitation: Equatable, Sendable {
    case route(String)
    case guardian(String)

    init?(url: URL, allowedHosts: Set<String>) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.user == nil, components.password == nil else { return nil }
        switch components.path {
        case ScopedToken.Purpose.routeEnrollment.linkPath:
            guard let code = ScopedToken.parse(url.absoluteString, purpose: .routeEnrollment,
                                               allowedHosts: allowedHosts) else { return nil }
            self = .route(code)
        case ScopedToken.Purpose.guardianLink.linkPath:
            guard let code = ScopedToken.parse(url.absoluteString, purpose: .guardianLink,
                                               allowedHosts: allowedHosts) else { return nil }
            self = .guardian(code)
        default:
            return nil
        }
    }

    var title: String {
        switch self {
        case .route: "Route invitation"
        case .guardian: "Guardian invitation"
        }
    }
}
