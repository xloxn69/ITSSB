@preconcurrency import AVFoundation
import Foundation

/// All callbacks carry facts about this capture attempt, never a boarding record.
enum ScannerEvent: Sendable {
    case ready(torchAvailable: Bool)
    case code(String)
    case failed
    case torchChanged(Bool)
    case torchFailed
}

protocol ScannerDriver: AnyObject, Sendable {
    var previewSession: AVCaptureSession? { get }
    func start(_ receive: @escaping @Sendable (ScannerEvent) -> Void)
    func stop()
    func setTorch(_ enabled: Bool)
}

/// Session configuration, capture, torch changes and stopping share one serial owner.
final class CameraCapture: NSObject, ScannerDriver, AVCaptureMetadataOutputObjectsDelegate, @unchecked Sendable {
    let previewSession: AVCaptureSession? = AVCaptureSession()
    private let queue = DispatchQueue(label: "org.itssb.camera.capture")
    // Accessed only on queue; the preview layer reads the stable session reference.
    private var observers: [NSObjectProtocol] = []
    private var device: AVCaptureDevice?
    private var configured = false
    private var active = false
    private var delivered = false
    private var receive: (@Sendable (ScannerEvent) -> Void)?

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }

    func start(_ receive: @escaping @Sendable (ScannerEvent) -> Void) {
        queue.async {
            self.receive = receive
            self.active = true
            self.delivered = false
            guard let session = self.previewSession, self.configure(session) else {
                self.fail()
                return
            }
            session.startRunning()
            guard session.isRunning else { self.fail(); return }
            receive(.ready(torchAvailable: self.device?.isTorchAvailable == true))
        }
    }

    private func configure(_ session: AVCaptureSession) -> Bool {
        if configured { return true }
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else { return false }
        session.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else { session.removeInput(input); return false }
        session.addOutput(output)
        guard output.availableMetadataObjectTypes.contains(.qr) else {
            session.removeOutput(output)
            session.removeInput(input)
            return false
        }
        output.setMetadataObjectsDelegate(self, queue: queue)
        output.metadataObjectTypes = [.qr]
        self.device = device
        for name in [AVCaptureSession.wasInterruptedNotification, AVCaptureSession.runtimeErrorNotification] {
            let observer = NotificationCenter.default.addObserver(
                forName: name, object: session, queue: nil
            ) { [weak self] _ in
                self?.queue.async { [weak self] in
                    guard let self, self.active else { return }
                    self.fail()
                }
            }
            observers.append(observer)
        }
        configured = true
        return true
    }

    func stop() {
        queue.async { self.stopCapture() }
    }

    private func stopCapture() {
        active = false
        setTorchOff()
        previewSession?.stopRunning()
        receive = nil
    }

    private func fail() {
        let receive = receive
        stopCapture()
        receive?(.failed)
    }

    func setTorch(_ enabled: Bool) {
        queue.async {
            guard self.active, let device = self.device, device.isTorchAvailable else {
                self.receive?(.torchFailed)
                return
            }
            do {
                try device.lockForConfiguration()
                device.torchMode = enabled ? .on : .off
                device.unlockForConfiguration()
                self.receive?(.torchChanged(device.torchMode == .on))
            } catch { self.receive?(.torchFailed) }
        }
    }

    private func setTorchOff() {
        guard let device, device.hasTorch, device.torchMode == .on else { return }
        do {
            try device.lockForConfiguration()
            device.torchMode = .off
            device.unlockForConfiguration()
        } catch { /* Stopping the session below also releases capture. */ }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject],
                        from connection: AVCaptureConnection) {
        guard active, !delivered,
              let value = objects.filter({ $0.type == .qr })
                .compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first
        else { return }
        delivered = true
        let receive = receive
        stopCapture()
        receive?(.code(value))
    }
}
