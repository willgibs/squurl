import Foundation

/// When the main window first appears. `ShellHost.start` orders it in at alpha 0, because the web
/// view's display link runs at alpha 0 but not in a window that is ordered out: the page lays out
/// and draws while nobody can see it. The window becomes opaque once, at the first of
/// - the page saying it has drawn its first real screen (`shell.firstFrame`, two frames after the
///   library, the welcome or an error first showed),
/// - the first load failing (nothing will draw),
/// - full screen being asked for (`windowWillEnterFullScreen`),
/// - `limit`, so a page that never draws, or never says so, still gets its window.
/// A copy whose window stays off screen (`--off-screen`) runs the same steps and changes nothing.
public enum WindowReveal {
    public enum Reason: Equatable, Sendable {
        /// The page drew this screen (one of `screens`).
        case drawn(String)
        case limit
        case loadFailed
        /// Full screen was asked for first: the window appears before AppKit's transition starts,
        /// so the transition never runs on a transparent window (what AppKit keeps of the window's
        /// alpha across it is not documented).
        case fullScreen
    }

    public struct Shown: Equatable, Sendable {
        public let reason: Reason
        /// From the window being made to its appearing.
        public let after: Duration
        /// The window was ordered in but transparent until this moment (false off screen).
        public let wasHidden: Bool

        /// One line for the off-screen copies' log and the app's own log.
        public var line: String {
            let parts = after.components
            let seconds = String(
                format: "%.2f", Double(parts.seconds) + Double(parts.attoseconds) / 1e18)
            switch reason {
            case .drawn(let screen): return "window shown: the page drew \(screen), \(seconds) s"
            case .limit: return "window shown: the limit, \(seconds) s"
            case .loadFailed: return "window shown: the page did not load, \(seconds) s"
            case .fullScreen: return "window shown: full screen was asked for, \(seconds) s"
            }
        }
    }

    /// Two seconds. The page draws its first screen in well under a second on a cold launch
    /// (about 0.3 to 0.6 s in `just smoke`, which also opens a new library), so the limit is
    /// only reached when something is wrong; a Mac app that shows no window for longer than
    /// about two seconds after its icon stops bouncing reads as one that failed to open.
    public static let limit: Duration = .seconds(2)

    /// The screens a page names in `shell.firstFrame`.
    static let screens: Set<String> = [
        "library", "welcome", "error", "collections", "boards",
    ]

    struct Payload: Decodable { var screen: String }

    /// `shell.firstFrame`: `{screen}`, one of `screens`.
    static func decodeScreen(_ payload: String) throws -> String {
        let screen = try ShellPayload.decode(Payload.self, payload).screen
        guard screens.contains(screen) else {
            throw BridgeError.badRequest(
                "screen is one of \(screens.sorted().joined(separator: ", "))")
        }
        return screen
    }
}
