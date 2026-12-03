import ITSSBDesignSystem
import SwiftUI

/// Route and guardian invitations share camera recovery, while keeping their purpose explicit.
struct InvitationCodeInput: View {
    let purpose: ScopedToken.Purpose
    @Binding var codeText: String
    let locked: Bool
    let scannerDriver: () -> any ScannerDriver
    let accept: (String) -> Bool
    @State private var cameraEntry: CameraEntry
    @State private var problem = false
    @State private var wantsManualEntry = false
    @FocusState private var manualFocused: Bool
    @Environment(\.tabPageActivity) private var tabPageActivity
    private var tabIsActive: Bool { tabPageActivity?.isActive ?? true }
    @Environment(\.scenePhase) private var scenePhase

    init(purpose: ScopedToken.Purpose, codeText: Binding<String>, locked: Bool,
         camera: CameraPermission = .system,
         scannerDriver: @escaping () -> any ScannerDriver = { CameraCapture() },
         accept: @escaping (String) -> Bool) {
        self.purpose = purpose
        _codeText = codeText
        self.locked = locked
        self.scannerDriver = scannerDriver
        self.accept = accept
        _cameraEntry = State(initialValue: CameraEntry(camera: camera))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: AppSpacing.md) {
            switch cameraEntry.access {
            case .ready, .needsRequest:
                Button {
                    if manualFocused { manualFocused = false }
                    Task { await cameraEntry.open { !locked } }
                } label: {
                    Label(purpose.scanTitle, systemImage: AppSymbols.checkIn)
                }
                .buttonStyle(.borderless)
            case .denied:
                Text("Camera access is off. Enter the school code below, or enable the camera in Settings.")
                    .font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
            case .unavailable:
                Text("Camera unavailable. Enter the school code below.")
                    .font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
            case nil: EmptyView()
            }
            TextField("Enter school code", text: $codeText)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .font(AppFonts.numeric)
                .focused($manualFocused)
                .accessibilityLabel(purpose == .routeEnrollment ? "Route invitation code" : "Guardian invitation code")
                .accessibilityIdentifier(purpose == .routeEnrollment
                                         ? "invitation.manual.route" : "invitation.manual.guardian")
                .accessibilityHidden(!tabIsActive)
                .tabInputVisibility()
            if problem {
                Text("That isn't a supported \(purpose == .routeEnrollment ? "route" : "guardian") invitation. "
                     + "Enter the matching code from your school. Your previous code hasn't changed.")
                    .font(AppFonts.callout).foregroundStyle(AppColors.textSecondary)
                    .accessibilityIdentifier("invitation.scan.rejection")
            }
        }
        .disabled(locked || !tabIsActive)
        .onChange(of: tabIsActive, initial: true) { _, active in
            if active { cameraEntry.appear() } else {
                manualFocused = false
                wantsManualEntry = false
                cameraEntry.disappear()
            }
        }
        .task {
            #if DEBUG
            if DebugLaunch.opens == "invitationCamera" { await cameraEntry.open { !locked } }
            #endif
        }
        .onDisappear {
            manualFocused = false
            cameraEntry.disappear()
        }
        .onChange(of: locked) { _, value in if value { cameraEntry.cancel() } }
        .onChange(of: codeText) { problem = false }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { cameraEntry.cancel() }
            if tabIsActive, phase == .active { cameraEntry.refresh() }
        }
        .sheet(isPresented: $cameraEntry.isPresented, onDismiss: {
            if wantsManualEntry, tabIsActive { manualFocused = true }
            wantsManualEntry = false
        }) {
            QRScannerView(driver: scannerDriver(), purpose: purpose,
                          onCancel: { cameraEntry.cancel() }, onManual: {
                wantsManualEntry = true
                cameraEntry.cancel()
            }) { text in
                cameraEntry.cancel()
                guard !locked else { return }
                problem = !accept(text)
            }
        }
    }
}

extension ScopedToken.Purpose {
    var scanTitle: String {
        switch self {
        case .routeEnrollment: "Scan route invitation"
        case .guardianLink: "Scan guardian invitation"
        case .tripCheckIn: "Scan check-in code"
        }
    }
    var scanInstruction: String {
        switch self {
        case .routeEnrollment: "Scan your school's route invitation. You'll review the route before sending a request."
        case .guardianLink: "Scan the school-issued guardian invitation for one student. This requests a guardian link."
        case .tripCheckIn: "Scan the check-in code displayed on this bus."
        }
    }
    var cameraRecovery: String {
        switch self {
        case .routeEnrollment, .guardianLink: "Enter the school invitation code instead. Nothing has been sent."
        case .tripCheckIn: "Enter the check-in code instead, or ask the driver to record you."
        }
    }
    var cameraLabel: String {
        switch self {
        case .routeEnrollment: "Route invitation camera preview"
        case .guardianLink: "Guardian invitation camera preview"
        case .tripCheckIn: "Check-in camera preview"
        }
    }
}
