import SwiftUI

extension EnvironmentValues {
    /// Page visibility, separate from mounting. Shared tracking remains owned by the signed-in shell.
    @Entry var tabIsActive = true
    /// Reselecting the current tab can recover failed reads without resetting its navigation stack.
    @Entry var tabRefresh = 0
}
