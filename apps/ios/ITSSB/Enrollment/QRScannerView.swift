@preconcurrency import AVFoundation
import ITSSBDesignSystem
import Observation
import SwiftUI

@MainActor @Observable
final class ScannerModel {
    enum State: Equatable { case preparing, ready, failed }
    private(set) var state: State = .preparing
    private(set) var torchAvailable = false
    private(set) var torchOn = false
    private(set) var torchFailed = false
    let driver: any ScannerDriver
    private var active = false
    private var attempt = UUID()
    private let onCode: (String) -> Void

    init(driver: any ScannerDriver, onCode: @escaping (String) -> Void) {
        self.driver = driver
        self.onCode = onCode
    }

    deinit { driver.stop() }

    func start() {
        guard !active, state != .failed else { return }
        active = true
        let current = UUID()
        attempt = current
        state = .preparing
        torchAvailable = false
        torchOn = false
        torchFailed = false
        driver.start { [weak self] event in
            Task { @MainActor [weak self] in
                guard let self, self.active, self.attempt == current else { return }
                switch event {
                case let .ready(available): self.state = .ready; self.torchAvailable = available
                case let .code(value):
                    self.stop()
                    self.onCode(value)
                case .failed: self.stop(); self.state = .failed
                case let .torchChanged(enabled): self.torchOn = enabled; self.torchFailed = false
                case .torchFailed: self.torchFailed = true
                }
            }
        }
    }

    func stop() {
        active = false
        attempt = UUID()
        torchOn = false
        driver.stop()
    }

    func toggleTorch() {
        guard active, state == .ready, torchAvailable else { return }
        driver.setTorch(!torchOn)
    }
}

struct QRScannerView: View {
    @State private var model: ScannerModel
    let onCancel: () -> Void
    let onManual: () -> Void
    let purpose: ScopedToken.Purpose
    @Environment(\.scenePhase) private var scenePhase

    init(driver: any ScannerDriver = CameraCapture(), purpose: ScopedToken.Purpose = .tripCheckIn,
         onCancel: @escaping () -> Void,
         onManual: @escaping () -> Void, onCode: @escaping (String) -> Void) {
        _model = State(initialValue: ScannerModel(driver: driver, onCode: onCode))
        self.onCancel = onCancel
        self.onManual = onManual
        self.purpose = purpose
    }

    var body: some View {
        NavigationStack {
            FitOrScroll {
                VStack(spacing: AppSpacing.lg) {
                    if model.state == .failed {
                        EmptyStateView("Camera couldn't start", symbol: AppSymbols.failed,
                                       detail: purpose.cameraRecovery,
                                       tint: AppColors.statusOffline)
                        .fixedSize(horizontal: false, vertical: true)
                    } else {
                        Text(purpose.scanInstruction)
                            .font(AppFonts.body).foregroundStyle(AppColors.textPrimary)
                            .fixedSize(horizontal: false, vertical: true)
                        ZStack {
                            CameraPreview(session: model.driver.previewSession)
                            if model.state == .preparing {
                                ProgressView("Starting camera…")
                            } else {
                                Image(systemName: "viewfinder")
                                    .font(AppFonts.largeTitle).foregroundStyle(AppColors.brandText)
                                    .accessibilityHidden(true)
                            }
                        }
                        .frame(maxWidth: .infinity, minHeight: AppSpacing.scannerPreviewMinimum, maxHeight: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: AppRadius.card))
                        .accessibilityLabel(purpose.cameraLabel)
                        if model.torchAvailable {
                            Button(model.torchOn ? "Turn flashlight off" : "Turn flashlight on") { model.toggleTorch() }
                                .buttonStyle(.secondary)
                        }
                        if model.torchFailed {
                            Text("Flashlight unavailable. Move to a brighter place or enter the code.")
                                .font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    Button("Enter code") { model.stop(); onManual() }.buttonStyle(.primary)
                        .accessibilityIdentifier("scanner.manual-entry")
                }
                .padding(AppSpacing.screen)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(AppColors.background)
            .navigationTitle(purpose.scanTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { model.stop(); onCancel() }
                }
            }
        }
        .onAppear { model.start() }
        .onDisappear { model.stop() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { model.start() } else { model.stop() }
        }
    }
}

/// A backing preview layer follows the view's bounds, including sheet resizing.
private struct CameraPreview: UIViewRepresentable {
    let session: AVCaptureSession?
    func makeUIView(context: Context) -> PreviewView {
        let view = PreviewView()
        view.previewLayer?.session = session
        view.previewLayer?.videoGravity = .resizeAspectFill
        view.backgroundColor = UIColor(AppColors.surfaceMuted)
        return view
    }
    func updateUIView(_ view: PreviewView, context: Context) {}

    final class PreviewView: UIView {
        override static var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer? { layer as? AVCaptureVideoPreviewLayer }
    }
}
