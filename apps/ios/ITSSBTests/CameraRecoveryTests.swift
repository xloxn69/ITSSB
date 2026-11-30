@preconcurrency import AVFoundation
import XCTest
@testable import ITSSB

private final class PermissionReply: @unchecked Sendable {
    private let lock = NSLock()
    private var reply: CheckedContinuation<Bool, Never>?
    private var granted = false
    var waiting: Bool { lock.withLock { reply != nil } }
    var permission: CameraPermission {
        CameraPermission(status: { self.lock.withLock { self.granted ? .authorized : .notDetermined } },
                         hasCamera: { true }, request: {
            await withCheckedContinuation { reply in self.lock.withLock { self.reply = reply } }
        })
    }
    func finish(granted: Bool) {
        let reply = lock.withLock {
            self.granted = granted
            let pending = self.reply
            self.reply = nil
            return pending
        }
        reply?.resume(returning: granted)
    }
}

private final class CaptureProbe: ScannerDriver, @unchecked Sendable {
    var previewSession: AVCaptureSession? { nil }
    private let lock = NSLock()
    private var callbacks: [@Sendable (ScannerEvent) -> Void] = []
    private var torch: [Bool] = []
    var starts: Int { lock.withLock { callbacks.count } }
    var torchRequests: [Bool] { lock.withLock { torch } }
    func start(_ receive: @escaping @Sendable (ScannerEvent) -> Void) { lock.withLock { callbacks.append(receive) } }
    func stop() {}
    func setTorch(_ enabled: Bool) { lock.withLock { torch.append(enabled) } }
    func emit(_ event: ScannerEvent, attempt: Int = 0) { lock.withLock { callbacks[attempt] }(event) }
}

@MainActor
final class CameraRecoveryTests: XCTestCase {
    private func waitUntil(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<10_000 {
            if condition() { return }
            await Task.yield()
        }
        XCTFail("Camera event was not consumed", file: file, line: line)
    }

    func testLatePermissionCannotPresentAfterCancelNavigationOrBackground() async {
        for navigatedAway in [false, true] {
            let reply = PermissionReply()
            let entry = CameraEntry(camera: reply.permission)
            entry.appear()
            let task = Task { await entry.open { true } }
            await waitUntil { reply.waiting }
            if navigatedAway { entry.disappear() } else { entry.cancel() }
            reply.finish(granted: true)
            await task.value
            XCTAssertFalse(entry.isPresented)
        }
    }

    func testPermissionGrantedAfterManualSubmissionCannotPresent() async {
        let reply = PermissionReply()
        let entry = CameraEntry(camera: reply.permission)
        entry.appear()
        var canSubmit = true
        let task = Task { await entry.open { canSubmit } }
        await waitUntil { reply.waiting }
        canSubmit = false
        reply.finish(granted: true)
        await task.value
        XCTAssertFalse(entry.isPresented)
    }

    func testPermissionDenialAndMissingCameraKeepScannerClosed() async {
        let reply = PermissionReply()
        let entry = CameraEntry(camera: reply.permission)
        entry.appear()
        let task = Task { await entry.open { true } }
        await waitUntil { reply.waiting }
        reply.finish(granted: false)
        await task.value
        XCTAssertFalse(entry.isPresented)
        let missing = CameraEntry(camera: CameraPermission(status: { .authorized }, hasCamera: { false },
                                                          request: {
                                                              XCTFail("No permission request expected")
                                                              return false
                                                          }))
        missing.appear()
        await missing.open { true }
        XCTAssertEqual(missing.access, .unavailable)
        XCTAssertFalse(missing.isPresented)
    }

    func testReturningFromSettingsRefreshesPermissionWithoutOpeningCamera() async {
        let reply = PermissionReply()
        let entry = CameraEntry(camera: reply.permission)
        entry.appear()
        XCTAssertEqual(entry.access, .needsRequest)
        reply.finish(granted: true)
        entry.refresh()
        XCTAssertEqual(entry.access, .ready)
        XCTAssertFalse(entry.isPresented)
        await entry.open { true }
        XCTAssertTrue(entry.isPresented)
    }

    func testDuplicateScanFramesSubmitOnlyOnceEvenBeforeReadyCallbackIsConsumed() async {
        let driver = CaptureProbe()
        var codes: [String] = []
        let model = ScannerModel(driver: driver) { codes.append($0) }
        model.start()
        driver.emit(.code("itssb:checkin:fictional-code"))
        driver.emit(.code("itssb:checkin:fictional-code"))
        driver.emit(.ready(torchAvailable: true))
        await waitUntil { !codes.isEmpty }
        // A second queued frame cannot survive the first frame's generation fence.
        XCTAssertEqual(codes, ["itssb:checkin:fictional-code"])
        XCTAssertFalse(model.torchAvailable)
    }

    func testOldCaptureCannotSubmitAfterStopAndRestart() async {
        let driver = CaptureProbe()
        var codes: [String] = []
        let model = ScannerModel(driver: driver) { codes.append($0) }
        model.start()
        model.stop()
        model.start()
        XCTAssertEqual(driver.starts, 2)
        driver.emit(.code("old"))
        driver.emit(.failed)
        driver.emit(.ready(torchAvailable: true), attempt: 1)
        await waitUntil { model.state == .ready }
        XCTAssertTrue(codes.isEmpty)
        driver.emit(.code("new"), attempt: 1)
        await waitUntil { !codes.isEmpty }
        XCTAssertEqual(codes, ["new"])
    }

    func testSetupAndRuntimeFailuresStayFailedUntilSheetIsReopened() async {
        for running in [false, true] {
            let driver = CaptureProbe()
            let model = ScannerModel(driver: driver) { _ in XCTFail("Failure cannot submit a code") }
            model.start()
            if running {
                driver.emit(.ready(torchAvailable: false))
                await waitUntil { model.state == .ready }
            }
            driver.emit(.failed)
            await waitUntil { model.state == .failed }
            model.start()
            XCTAssertEqual(driver.starts, 1)
            XCTAssertEqual(model.state, .failed)
        }
    }

    func testTorchOnlyConfirmsHardwareReplyAndStopsWithCapture() async {
        let driver = CaptureProbe()
        let model = ScannerModel(driver: driver) { _ in }
        model.start()
        driver.emit(.ready(torchAvailable: true))
        await waitUntil { model.torchAvailable }
        model.toggleTorch()
        XCTAssertEqual(driver.torchRequests, [true])
        XCTAssertFalse(model.torchOn)
        driver.emit(.torchChanged(true))
        await waitUntil { model.torchOn }
        driver.emit(.torchFailed)
        await waitUntil { model.torchFailed }
        model.stop()
        XCTAssertFalse(model.torchOn)
        model.toggleTorch()
        XCTAssertEqual(driver.torchRequests, [true])
    }
}
