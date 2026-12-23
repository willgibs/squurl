import Foundation

/// What a double-click on the top of the window does, following System Settings (Desktop & Dock,
/// "Double-click a window's title bar to").
public enum TitleBarDoubleClickAction: Equatable, Sendable {
    case zoom, minimize, none

    /// `AppleActionOnDoubleClick` values: `Maximize` (zoom), `Fill` (newer name, also zoom),
    /// `Minimize`, `None`. Missing means the system default, zoom.
    public init(defaultsValue: String?) {
        switch defaultsValue {
        case "Minimize": self = .minimize
        case "None": self = .none
        default: self = .zoom
        }
    }
}
