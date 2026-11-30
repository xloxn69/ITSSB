#if DEBUG
@preconcurrency import AVFoundation
import Foundation

extension PreviewEnrollmentSource.Variant {
    var usesPreviewCamera: Bool {
        [.cameraReady, .cameraPreparing, .cameraFailed, .cameraTorchFailure,
         .cameraRouteInvitation, .cameraGuardianInvitation, .cameraMalformedInvitation].contains(self)
    }
}

/// Fictional capture states exercise the real sheet and controls without camera hardware.
final class PreviewScannerDriver: ScannerDriver, @unchecked Sendable {
    let previewSession: AVCaptureSession? = nil
    private let variant: PreviewEnrollmentSource.Variant
    private let lock = NSLock()
    private var receive: (@Sendable (ScannerEvent) -> Void)?

    init(variant: PreviewEnrollmentSource.Variant) { self.variant = variant }
    func start(_ receive: @escaping @Sendable (ScannerEvent) -> Void) {
        lock.withLock { self.receive = receive }
        switch variant {
        case .cameraPreparing: break
        case .cameraFailed: receive(.failed)
        case .cameraRouteInvitation:
            receive(.code("https://example.invalid/join?token=ABCDEFGHJKMNPQRSTVWX"))
        case .cameraGuardianInvitation:
            receive(.code("https://example.invalid/link?token=ABCDEFGHJKMNPQRSTVWX"))
        case .cameraMalformedInvitation: receive(.code("not-an-invitation"))
        default: receive(.ready(torchAvailable: true))
        }
    }
    func stop() { lock.withLock { receive = nil } }
    func setTorch(_ enabled: Bool) {
        let callback = lock.withLock { receive }
        callback?(variant == .cameraTorchFailure ? .torchFailed : .torchChanged(enabled))
    }
}
#endif
