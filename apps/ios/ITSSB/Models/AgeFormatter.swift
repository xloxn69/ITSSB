import Foundation

/// Formats a position's age for people: "Updated 8s ago", "Updated 3 min ago".
/// Every form rounds the same whole seconds down, so the chip, the card and
/// VoiceOver always agree.
enum AgeFormatter {
    static func updatedText(age: TimeInterval) -> String {
        "Updated \(agoText(age: age))"
    }

    /// For a bus whose GPS has no fix: the age belongs to its last position, not to its last contact.
    static func lastPositionText(age: TimeInterval) -> String {
        "Last position \(agoText(age: age))"
    }

    /// The map chip under the bus marker: "now", "12s", "3 min", "1 h+".
    static func shortText(age: TimeInterval) -> String {
        let seconds = Int(age.rounded(.down))
        switch seconds {
        case ..<5: return "now"
        case ..<60: return "\(seconds)s"
        case ..<3600: return "\(seconds / 60) min"
        default: return "1 h+"
        }
    }

    /// What VoiceOver reads: "12 seconds ago", not "12 s ago".
    static func spokenText(age: TimeInterval) -> String {
        let seconds = Int(age.rounded(.down))
        switch seconds {
        case ..<5: return "just now"
        case ..<60: return "\(seconds) \(seconds == 1 ? "second" : "seconds") ago"
        case ..<3600: return "\(seconds / 60) \(seconds / 60 == 1 ? "minute" : "minutes") ago"
        default: return "over an hour ago"
        }
    }

    private static func agoText(age: TimeInterval) -> String {
        let seconds = Int(age.rounded(.down))
        switch seconds {
        case ..<5: return "just now"
        case ..<60: return "\(seconds)s ago"
        case ..<3600: return "\(seconds / 60) min ago"
        default: return "over an hour ago"
        }
    }
}
