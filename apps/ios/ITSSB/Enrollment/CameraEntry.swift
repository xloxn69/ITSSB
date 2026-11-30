@preconcurrency import AVFoundation
import Observation

/// A denied or missing camera always keeps manual check-in available.
enum CameraAccess: Equatable {
    case ready, needsRequest, denied, unavailable

    static func from(_ status: AVAuthorizationStatus, hasCamera: Bool) -> CameraAccess {
        switch status {
        case .denied, .restricted: return .denied
        case _ where !hasCamera: return .unavailable
        case .authorized: return .ready
        case .notDetermined: return .needsRequest
        @unknown default: return .denied
        }
    }
}

struct CameraPermission: Sendable {
    var status: @Sendable () -> AVAuthorizationStatus
    var hasCamera: @Sendable () -> Bool
    var request: @Sendable () async -> Bool

    static let system = CameraPermission(
        status: { AVCaptureDevice.authorizationStatus(for: .video) },
        hasCamera: { AVCaptureDevice.default(for: .video) != nil },
        request: { await AVCaptureDevice.requestAccess(for: .video) })

    var access: CameraAccess { CameraAccess.from(status(), hasCamera: hasCamera()) }
}

/// Permission may finish after navigation, backgrounding or a manual submission.
@MainActor @Observable
final class CameraEntry {
    private(set) var access: CameraAccess?
    var isPresented = false
    private let camera: CameraPermission
    private var visible = false
    private var attempt = UUID()
    private var requesting = false

    init(camera: CameraPermission) { self.camera = camera }

    func appear() { visible = true; refresh() }
    func refresh() { access = camera.access }
    func disappear() { visible = false; cancel() }

    func cancel() {
        attempt = UUID()
        requesting = false
        isPresented = false
    }

    func open(canScan: () -> Bool) async {
        guard visible, !requesting, canScan() else { return }
        let current = UUID()
        attempt = current
        requesting = true
        if access == .needsRequest { _ = await camera.request() }
        guard attempt == current, visible, !Task.isCancelled else { return }
        requesting = false
        refresh()
        if access == .ready, canScan() { isPresented = true }
    }
}
