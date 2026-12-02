import XCTest

extension XCUIApplication {
    /// The app under test, with system log mirroring off.
    ///
    /// When `OS_ACTIVITY_DT_MODE` is on, every system log line is also written to the
    /// app's standard error. Element queries log for each element they
    /// read inside the app. On CI that pipe drains slowly, the app's main thread blocks in
    /// `writev`, and one existence check could exceed the one-minute test allowance.
    /// Logs still reach the unified log; only the duplicate standard-error copy stops.
    static func itssb() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["OS_ACTIVITY_DT_MODE"] = "NO"
        return app
    }
}

/// Installed-app tests share one time allowance that includes the simulator launch.
///
/// On the 3-CPU CI runner, these tests take a median of 21 s and up to 37 s. One launch alone took about
/// 45 s while the freshly booted simulator was busy, pushing a passing test past the
/// one-minute default. Unit tests keep the default; a hung UI test still fails by name.
class ITSSBUITestCase: XCTestCase {
    override func setUp() {
        super.setUp()
        executionTimeAllowance = 120
    }
}
