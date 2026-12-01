#if DEBUG
@preconcurrency import AVFoundation
import Foundation

/// Fictional enrollment answers for previews and screenshots only.
struct PreviewEnrollmentSource: EnrollmentSource, FamilyReceiptSource {
    enum Variant: String, Sendable {
        case normal, offline, guardian, guardianOffline, noAccountInfo, noTrip, recorded, corrected, empty, cameraDenied
        case requestsRetry
        case receipts, receiptsCorrected, receiptsEmpty, receiptsDenied, receiptsFailure, receiptsRetry
        case receiptsCollapse, receiptsPreviousRun
        case cameraReady, cameraPreparing, cameraFailed, cameraTorchFailure, cameraUnavailable
        case cameraRouteInvitation, cameraGuardianInvitation, cameraMalformedInvitation
    }
    var variant: Variant = .normal
    private let requestRecovery = PreviewRequestRecovery()
    private let receiptRecovery = PreviewRequestRecovery()
    private let receiptRestarts = PreviewReceiptRestarts()

    static let stops = [
        EligibleStop(id: "demo_stop_001", label: "Oak & Pine", sequence: 0, instructions: "North corner"),
        EligibleStop(id: "demo_stop_002", label: "Maple Court", sequence: 1, instructions: nil)
    ]

    var guardianEnrollment: Bool { variant == .guardian || variant == .guardianOffline }

    func preview(token: String) async throws -> PreviewResult {
        if token.hasPrefix("EXP") { return .problem(.expired) }
        if token.hasPrefix("GRD") { return .problem(.wrongPurpose) }
        return .ready(InvitationPreview(routeLabel: "Route 17 Morning", towardSchool: true,
                                        expiresAt: Date().addingTimeInterval(3 * 86_400), stops: Self.stops,
                                        applicantAccount: variant == .noAccountInfo ? nil : EnrollmentApplicantAccount(
                                            displayName: guardianEnrollment ? "Jordan Guardian" : "Alex Fictional",
                                            verifiedEmail: guardianEnrollment
                                                ? "jordan@example.invalid" : "alex@example.invalid")))
    }

    func requestEnrollment(_ input: EnrollmentRequestInput) async throws -> CommandOutcome {
        if variant == .offline || variant == .guardianOffline { throw URLError(.notConnectedToInternet) }
        if input.studentName.lowercased().contains("refuse") {
            return .refused(code: "already_requested",
                            message: "A request for this route is already waiting for the school.")
        }
        return .sent
    }

    func requestLink(requestId: String, token: String, guardianName: String) async throws -> CommandOutcome {
        if variant == .offline { throw URLError(.notConnectedToInternet) }
        return .sent
    }

    func requests() -> AsyncThrowingStream<RequestsSnapshot, Error> {
        if variant == .offline || (variant == .requestsRetry && requestRecovery.failFirst()) {
            return AsyncThrowingStream { $0.finish(throwing: URLError(.notConnectedToInternet)) }
        }
        let now = Date()
        let snapshot = variant == .empty ? RequestsSnapshot(enrollment: [], links: []) : RequestsSnapshot(
            enrollment: [
                EnrollmentRequestItem(id: "r1", studentName: "Alex Fictional", routeLabel: "Route 17 Morning",
                                      requestedStopLabel: "Oak & Pine", status: .pending,
                                      submittedAt: now.addingTimeInterval(-1_800), decisionReason: nil,
                                      relationship: .guardian),
                EnrollmentRequestItem(id: "r2", studentName: "Alex Fictional", routeLabel: "Route 4 Afternoon",
                                      requestedStopLabel: nil, status: .rejected,
                                      submittedAt: now.addingTimeInterval(-90_000),
                                      decisionReason: "Outside the service area")
            ],
            links: [
                LinkRequestItem(id: "l1", status: .approved, submittedAt: now.addingTimeInterval(-200_000),
                                studentDisplayName: "Sam Example", decisionReason: nil),
                LinkRequestItem(id: "l2", status: .pending, submittedAt: now.addingTimeInterval(-600),
                                studentDisplayName: nil, decisionReason: nil)
            ])
        return AsyncThrowingStream { $0.yield(snapshot) }
    }

    func ownAssignments() -> AsyncThrowingStream<[OwnAssignment], Error> {
        let own = variant == .guardian ? [] : [OwnAssignment(id: "demo_assignment_001", routeLabel: "Route 17 Morning")]
        return AsyncThrowingStream { $0.yield(own) }
    }

    func tripCheckIn(assignmentId: String) -> AsyncThrowingStream<TripCheckIn, Error> {
        if variant == .receiptsCollapse { return receiptRestarts.stream(assignmentId: assignmentId) }
        if variant == .receiptsDenied {
            return AsyncThrowingStream { $0.finish(throwing: EnrollmentAccessError.notPermitted) }
        }
        if variant == .receiptsFailure {
            return AsyncThrowingStream { $0.finish(throwing: URLError(.notConnectedToInternet)) }
        }
        if variant == .receipts || variant == .receiptsCorrected || variant == .receiptsPreviousRun {
            if assignmentId == "demo_assignment_002" {
                return AsyncThrowingStream { $0.yield(TripCheckIn(runId: nil, record: nil)) }
            }
            let corrected = variant == .receiptsCorrected
            let runId = variant == .receiptsPreviousRun ? "demo_previous_run" : "demo_run_001"
            return AsyncThrowingStream { $0.yield(TripCheckIn(runId: runId, record: CheckInRecord(
                id: "current_receipt", boarded: !corrected, source: corrected ? .staffCorrection : .studentQrClaim,
                recordedAt: Date().addingTimeInterval(-240), receivedAt: Date().addingTimeInterval(-200)))) }
        }
        let record = variant == .recorded || variant == .corrected
            ? CheckInRecord(id: "c1", boarded: variant != .corrected,
                            source: variant == .corrected ? .staffCorrection : .studentQrClaim,
                            recordedAt: Date().addingTimeInterval(-240))
            : nil
        let trip = TripCheckIn(runId: variant == .noTrip ? nil : "demo_run_001", record: record)
        return AsyncThrowingStream { $0.yield(trip) }
    }

    func receipts(assignmentId: String, cursor: String?) -> AsyncThrowingStream<FamilyReceiptPage, Error> {
        if variant == .receiptsDenied {
            return AsyncThrowingStream { $0.finish(throwing: EnrollmentAccessError.notPermitted) }
        }
        if variant == .receiptsFailure || (variant == .receiptsRetry && receiptRecovery.failFirst()) {
            return AsyncThrowingStream { $0.finish(throwing: URLError(.notConnectedToInternet)) }
        }
        let rows: [FamilyTripReceipt] = variant == .receiptsEmpty ? [] : (0..<12).map { index in
            let received = Date(timeIntervalSince1970: 1_796_092_200 - Double(index) * 86_400)
            let source: CheckInSource = index % 3 == 0
                ? .staffCorrection : index % 3 == 1 ? .studentQrClaim : .staffRecorded
            let record = index % 4 == 3 ? nil : CheckInRecord(id: "record_\(index)", boarded: index % 3 != 0,
                source: source, recordedAt: received.addingTimeInterval(-300), receivedAt: received)
            let secondChild = assignmentId == "demo_assignment_002"
            return FamilyTripReceipt(id: "receipt_\(index)",
                routeLabel: secondChild ? "Route 4 Afternoon" : "Route 17 Morning",
                studentDisplayName: secondChild ? "Riley Example" : "Sam Example",
                stopLabel: index == 0 ? "Former Oak stop" : "Oak & Pine", state: .completed,
                rosterReceivedAt: received,
                startedAt: received.addingTimeInterval(-1800), endedAt: received.addingTimeInterval(1800),
                record: record)
        }
        let page = cursor == nil ? Array(rows.prefix(10)) : Array(rows.dropFirst(10))
        return AsyncThrowingStream { $0.yield(FamilyReceiptPage(assignmentId: assignmentId, receipts: page,
                                                               nextCursor: cursor == nil && rows.count > 10
                                                                ? "fictional_page_2" : nil)) }
    }

    func recordCheckIn(requestId: String, token: String, runId: String) async throws -> CommandOutcome {
        if variant == .offline { throw URLError(.notConnectedToInternet) }
        if token.hasPrefix("EXP") { return .problem(.expired) }
        return .recorded(CheckInRecord(id: "c9", boarded: true, source: .studentQrClaim, recordedAt: Date()),
                         alreadyRecorded: false)
    }
}

/// A fresh source outcome is available only after the previous read actually stops.
private final class PreviewReceiptRestarts: @unchecked Sendable {
    private let lock = NSLock()
    private var stoppedAssignments: Set<String> = []

    func stream(assignmentId: String) -> AsyncThrowingStream<TripCheckIn, Error> {
        let restarted = lock.withLock { stoppedAssignments.contains(assignmentId) }
        return AsyncThrowingStream { continuation in
            continuation.onTermination = { [self] _ in
                _ = lock.withLock { stoppedAssignments.insert(assignmentId) }
            }
            continuation.yield(TripCheckIn(runId: "demo_run_001", record: CheckInRecord(
                id: restarted ? "restarted_record" : "first_record", boarded: !restarted,
                source: restarted ? .staffCorrection : .studentQrClaim,
                recordedAt: Date(timeIntervalSince1970: 1_796_092_200),
                receivedAt: Date(timeIntervalSince1970: 1_796_092_220))))
        }
    }
}

/// A controlled first subscription failure, followed by a real snapshot on explicit retry.
private final class PreviewRequestRecovery: @unchecked Sendable {
    private let lock = NSLock()
    private var first = true
    func failFirst() -> Bool {
        lock.withLock {
            defer { first = false }
            return first
        }
    }
}
#endif

#if DEBUG
import SwiftUI

extension CameraPermission {
    /// The camera turned off in Settings, for the camera-denied screenshot.
    static let previewDenied = CameraPermission(status: { .denied }, hasCamera: { true }, request: { false })
}

/// DEBUG-only screen states for `-ITSSBEnrollmentScreen` screenshots: each
/// builds the real view and drives its real view model with fictional input.
@MainActor
enum PreviewScreens {
    @ViewBuilder
    static func view(_ screen: FamilyScreen, source: any EnrollmentSource,
                     onViewTrips: (() -> Void)? = nil) -> some View {
        switch screen {
        case .joinScan:
            JoinRouteView(model: JoinRouteViewModel(source: source), camera: camera(source),
                          scannerDriver: { scanner(source) })
        case .linkScan:
            LinkStudentView(model: LinkStudentViewModel(source: source), camera: camera(source),
                            scannerDriver: { scanner(source) })
        case .joinForm: JoinRouteView(model: join(source, code: "DEMX-7K2M-9QXR-4TVW-8ZPN"))
        case .joinExpired: JoinRouteView(model: join(source, code: "EXPX-7K2M-9QXR-4TVW-8ZPN"))
        case .joinSent, .joinUnconfirmed:
            DrivenJoin(model: join(source, code: "DEMX-7K2M-9QXR-4TVW-8ZPN"), name: "Alex Fictional",
                       onViewTrips: onViewTrips)
        case .joinRefused: DrivenJoin(model: join(source, code: "DEMX-7K2M-9QXR-4TVW-8ZPN"), name: "Refuse Example")
        case .linkSent, .linkUnconfirmed:
            DrivenLink(model: LinkStudentViewModel(source: source, initialCode: "MMMM-NNNN-PPPP-QQQQ-RRRR"),
                       onViewTrips: onViewTrips)
        case .checkInRoute:
            CheckInView(model: CheckInViewModel(source: source,
                                                assignment: OwnAssignment(id: "demo_assignment_001",
                                                                          routeLabel: "Route 17 Morning")),
                        camera: camera(source), scannerDriver: {
                let variant = (source as? PreviewEnrollmentSource)?.variant ?? .normal
                return variant.usesPreviewCamera ? PreviewScannerDriver(variant: variant) : CameraCapture()
            })
        case .checkInAccepted:
            DrivenCheckIn(model: CheckInViewModel(source: source,
                                                  assignment: OwnAssignment(id: "demo_assignment_001",
                                                                            routeLabel: "Route 17 Morning")))
        default: EmptyView()
        }
    }

    private static func camera(_ source: any EnrollmentSource) -> CameraPermission {
        switch (source as? PreviewEnrollmentSource)?.variant {
        case .cameraDenied: .previewDenied
        case .cameraUnavailable:
            CameraPermission(status: { .authorized }, hasCamera: { false }, request: { false })
        case .cameraReady, .cameraPreparing, .cameraFailed, .cameraTorchFailure,
             .cameraRouteInvitation, .cameraGuardianInvitation, .cameraMalformedInvitation:
            CameraPermission(status: { .authorized }, hasCamera: { true }, request: { true })
        default: .system
        }
    }

    private static func scanner(_ source: any EnrollmentSource) -> any ScannerDriver {
        let variant = (source as? PreviewEnrollmentSource)?.variant ?? .normal
        return variant.usesPreviewCamera ? PreviewScannerDriver(variant: variant) : CameraCapture()
    }

    private static func join(_ source: any EnrollmentSource, code: String) -> JoinRouteViewModel {
        let model = JoinRouteViewModel(source: source, initialCode: code)
        model.relationship = (source as? PreviewEnrollmentSource)?.guardianEnrollment == true ? .guardian : .student
        model.applicantName = model.relationship == .guardian ? "Jordan Guardian" : ""
        return model
    }
}

private struct DrivenJoin: View {
    @State var model: JoinRouteViewModel
    let name: String
    var onViewTrips: (() -> Void)?

    var body: some View {
        JoinRouteView(model: model, onViewTrips: onViewTrips, checksInitialCode: false).task {
            await model.checkCode()
            model.studentName = name
            model.address = "12 Fictional Lane"
            model.stop = .stop("demo_stop_002")
            await model.send()
        }
    }
}

private struct DrivenLink: View {
    @State var model: LinkStudentViewModel
    var onViewTrips: (() -> Void)?

    var body: some View {
        LinkStudentView(model: model, onViewTrips: onViewTrips).task {
            model.guardianName = "Jordan Guardian"
            await model.send()
        }
    }
}

private struct DrivenCheckIn: View {
    @State var model: CheckInViewModel

    var body: some View {
        CheckInView(model: model).task {
            try? await Task.sleep(for: .milliseconds(300))
            await model.submit(scanned: "AAAA-BBBB-CCCC-DDDD-EEEE")
        }
    }
}
#endif
