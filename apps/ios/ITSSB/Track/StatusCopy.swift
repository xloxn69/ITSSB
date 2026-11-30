import Foundation
import ITSSBDesignSystem

/// The words on the trip status card for one instant. Pure, so tests can pin
/// the rule that stale or missing data is never described as live.
struct StatusCopy: Equatable {
    /// The design system's status tones: fresh, aging, stale, no GPS, offline, unknown.
    typealias Tone = StatusTone

    let title: String
    let detail: String
    /// "Updated 12s ago", or nil when there is no position to age.
    let age: String?
    let systemImage: String
    let tone: Tone

    static func make(_ presentation: LivePresentation, run: TrackedRun, clock: ServerClock, now: Date,
                     timeZone: TimeZone = .current, connectionLost: Bool = false) -> StatusCopy {
        let age = run.position.map { AgeFormatter.updatedText(age: $0.age(at: now, clock: clock)) }
        let stop = run.assignedStop.label
        if connectionLost, case .live = presentation {
            // The phone is offline, not the bus (docs/06 I25).
            return StatusCopy(title: "Reconnecting",
                              detail: "Your phone lost its connection. The bus position keeps aging "
                                + "until updates return.",
                              age: age, systemImage: "wifi.slash", tone: .aging)
        }
        switch presentation {
        case .live(.fresh):
            // Location only: route progress is unknown until the backend tracks it (docs/08 §8),
            // so never claim the bus is approaching or hasn't passed the stop.
            return StatusCopy(title: "\(run.busLabel) is reporting its location",
                              detail: "Shown on the map with your stop, \(stop).",
                              age: age, systemImage: "location.fill", tone: .fresh)
        case .live(.aging):
            return StatusCopy(title: "Waiting for an update",
                              detail: "\(run.busLabel) hasn't reported for a little while.",
                              age: age, systemImage: "clock", tone: .aging)
        case .live(.stale), .stale:
            let reported = run.position.map { capturedTime($0.capturedAt, timeZone: timeZone) } ?? "earlier"
            return StatusCopy(title: "Last known location",
                              detail: "Reported at \(reported). The bus may have moved since then.",
                              age: age, systemImage: "exclamationmark.triangle.fill", tone: .stale)
        case .awaitingFirstPosition:
            return StatusCopy(title: "Waiting for the bus's location",
                              detail: "The trip has started, but \(run.busLabel) hasn't reported a location yet.",
                              age: nil, systemImage: "location.slash", tone: .unknown)
        case .gpsUnavailable(let status):
            // The age is the last position's, not the bus's last contact (the bus is connected).
            let lastPosition = run.position.map { AgeFormatter.lastPositionText(age: $0.age(at: now, clock: clock)) }
            let problem = status == .receiverMissing
                ? "Its GPS receiver isn't working."
                : "Its GPS can't get a signal right now."
            return StatusCopy(title: "Bus location unavailable",
                              detail: "\(run.busLabel) is connected. \(problem) The marker shows its last fix.",
                              age: lastPosition, systemImage: "location.slash.fill", tone: .noGps)
        case .notLive(let state):
            return StatusCopy(title: notLiveTitle(state), detail: "There's no live bus location for this trip.",
                              age: nil, systemImage: "bus", tone: .unknown)
        }
    }

    private static func notLiveTitle(_ state: RunState) -> String {
        switch state {
        case .completed: "Trip completed"
        case .cancelled: "Trip cancelled"
        case .scheduled: "Trip hasn't started"
        case .active: "Trip in progress"
        }
    }

    /// The card when no trip is running (docs/06 I19/I27). A cancellation
    /// uses fixed wording: staff's reason is for staff and drivers. A pending
    /// replacement is "being sent", not "on the way", until it starts.
    static func noTrip(_ notices: TripNotices, timeZone: TimeZone = .current) -> StatusCopy {
        let when = { (verb: String) in
            notices.endedRun?.endedAt.map { "\(verb) at \(capturedTime($0, timeZone: timeZone))" }
        }
        switch notices.endedRun?.state {
        case .cancelled? where notices.endedRun?.replacementPending == true:
            return StatusCopy(title: "Trip cancelled",
                              detail: "The school cancelled this trip and is arranging a replacement bus. "
                                + "Its location appears here once it starts.",
                              age: when("Cancelled"), systemImage: "arrow.triangle.swap", tone: .unknown)
        case .cancelled?:
            return StatusCopy(title: "Trip cancelled",
                              detail: "The school cancelled today's trip on this route. "
                                + "There's no live bus location for it.",
                              age: when("Cancelled"), systemImage: "xmark.circle", tone: .unknown)
        case .completed?:
            return StatusCopy(title: "Trip completed",
                              detail: "Today's trip on this route has finished. There's no live bus location now.",
                              age: when("Finished"), systemImage: "checkmark.circle", tone: .unknown)
        case nil:
            break
        }
        if let notice = notices.serviceNotice {
            return StatusCopy(title: noticeTitle(notice), detail: notice.notice, age: nil,
                              systemImage: "calendar.badge.exclamationmark", tone: .unknown)
        }
        return StatusCopy(title: "No trip right now",
                          detail: "Your bus isn't running this route at the moment. "
                            + "The live location appears when the trip starts.",
                          age: nil, systemImage: "bus", tone: .unknown)
    }

    /// A disconnected no-trip answer is history, including a known cancellation.
    /// `receivedAt` is a recorded phone receipt, never a guessed server check time.
    static func noTrip(_ notices: TripNotices, connectionLost: Bool, receivedAt: Date?,
                       timeZone: TimeZone = .current) -> StatusCopy {
        guard connectionLost else { return noTrip(notices, timeZone: timeZone) }
        let original = noTrip(notices, timeZone: timeZone)
        let known: String
        switch notices.endedRun?.state {
        case .cancelled?:
            known = notices.endedRun?.replacementPending == true
                ? "The school cancelled this trip and had arranged a replacement bus."
                : "The school cancelled this trip."
        case .completed?: known = "This trip was reported completed."
        case nil:
            known = notices.serviceNotice.map { "Last school notice (\($0.serviceDate)): \($0.notice)" }
                ?? "No trip was running at the last update."
        }
        var receiptStyle = Date.FormatStyle(date: .abbreviated, time: .shortened)
        receiptStyle.timeZone = timeZone
        let received = receivedAt.map {
            "Last received on this phone: \($0.formatted(receiptStyle))"
        } ?? "Last receipt time unavailable"
        let originalTime = notices.endedRun.flatMap { ended in
            original.age.map { "\($0) (\(ended.serviceDate))" }
        }
        return StatusCopy(title: notices.endedRun == nil ? "Can't confirm right now" : original.title,
                          detail: known + " Current trip updates can't be confirmed. Reconnecting…",
                          age: [originalTime, received].compactMap { $0 }.joined(separator: " · "),
                          systemImage: "wifi.slash", tone: .offline)
    }

    /// "No service today", "Starts 20 minutes late today".
    static func noticeTitle(_ notice: ServiceNotice) -> String {
        switch notice.kind {
        case .noService: "No service today"
        case .lateStart(let minutes): "Starts \(minutes) \(minutes == 1 ? "minute" : "minutes") late today"
        }
    }

    static func capturedTime(_ date: Date, timeZone: TimeZone) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .shortened)
        style.timeZone = timeZone
        return date.formatted(style)
    }
}
