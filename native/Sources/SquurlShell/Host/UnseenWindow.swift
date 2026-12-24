import AppKit

/// A window for the runs that must not disturb the person at the Mac (`--smoke`, `--pictures`):
/// ordered in, so its page draws and hears events as a person's does, and never seen. It is clear,
/// takes no mouse, stays out of Mission Control, and touches the outermost screen by one point of
/// its corner. It must touch one: AppKit gives a view on no screen no frames, and WebKit stops a
/// page whose window is on none, or is covered. The window is behind every other, on the Space the
/// run starts on, and goes above the menu bar only when the system says it is covered: an opaque
/// menu bar (Reduce Transparency, as on GitHub's Macs) covers that point.
///
/// The app is an accessory (main.swift), which becomes active only when it asks, and it must not
/// ask: every menu action calls `ShellHost.showWindow` first, which does nothing here. Until it
/// did, the smoke check's first menu action took the keyboard from the person for the whole run.
@MainActor
package enum UnseenWindow {
    /// The least that is above an opaque menu bar, whose own level is not (measured on macOS 26).
    package static let uncovered = NSWindow.Level.statusBar

    /// Hides the window and orders it in, and keeps it from being covered for as long as it lives.
    package static func orderIn(_ window: NSWindow, size: NSSize? = nil) {
        hide(window, size: size)
        window.orderBack(nil)
    }

    /// The same past the edge of the fastest screen, for a run that times frames: a window gets the
    /// rate of the screen it touches. Says which screen that is.
    package static func orderInOnFastest(_ window: NSWindow, size: NSSize) -> String {
        hide(window, size: size, at: .fastest)
        window.orderBack(nil)
        let rate = fastest(size, among: Screen.all)?.rate ?? window.screen?.maximumFramesPerSecond
        return "\(rate ?? 0) Hz"
    }

    /// A screen, as far as a place past it goes.
    package struct Screen: Equatable, Sendable {
        var frame: CGRect
        var rate = 60

        @MainActor static var all: [Screen] {
            NSScreen.screens.map { Screen(frame: $0.frame, rate: $0.maximumFramesPerSecond) }
        }
    }

    /// The one point an unseen window touches.
    package enum Spot {
        /// `corner(of:)`: past all of them.
        case outermost
        /// A corner of the fastest screen that has a free one, or else the outermost.
        case fastest
    }

    /// Where a window of `size` goes, with the screens as they are.
    nonisolated static func origin(_ size: CGSize, at spot: Spot, among screens: [Screen])
        -> CGPoint
    {
        if spot == .fastest, let found = fastest(size, among: screens) { return found.origin }
        return corner(of: screens.map(\.frame))
    }

    nonisolated private static func fastest(_ size: CGSize, among screens: [Screen])
        -> (origin: CGPoint, rate: Int)?
    {
        for screen in screens.sorted(by: { $0.rate > $1.rate }) {
            if let frame = place(size, past: screen.frame, among: screens.map(\.frame)) {
                return (frame.origin, screen.rate)
            }
        }
        return nil
    }

    /// Where a window touches only a corner of `screen`, by one point, and no other screen.
    nonisolated static func place(_ size: CGSize, past screen: CGRect, among screens: [CGRect])
        -> CGRect?
    {
        for (x, y) in [
            (screen.maxX - 1, screen.maxY - 1), (screen.maxX - 1, screen.minY + 1 - size.height),
            (screen.minX + 1 - size.width, screen.minY + 1 - size.height),
            (screen.minX + 1 - size.width, screen.maxY - 1),
        ] {
            let frame = CGRect(origin: CGPoint(x: x, y: y), size: size)
            if screens.allSatisfy({ $0 == screen || $0.intersection(frame).isEmpty }) {
                return frame
            }
        }
        return nil
    }

    /// What is so when it stays covered though it is past every screen and above the menu bar.
    package static let unseen =
        "the window was not on the screen (a locked screen, another Space or a full-screen app)"

    package static func isCovered(_ window: NSWindow) -> Bool {
        !window.occlusionState.contains(.visible)
    }

    /// Before the window is ordered in. From here on it stays where it is put (`UnseenKeeper`).
    package static func hide(
        _ window: NSWindow, size: NSSize? = nil, at spot: Spot = .outermost,
        screens: @escaping @MainActor () -> [Screen] = { Screen.all }
    ) {
        (window as? ShellWindow)?.staysWherePut = true
        window.alphaValue = 0
        window.ignoresMouseEvents = true
        window.hasShadow = false
        window.collectionBehavior = [.transient, .ignoresCycle]
        let keeper = keepers.object(forKey: window) ?? UnseenKeeper(window)
        keepers.setObject(keeper, forKey: window)
        keeper.put(size ?? window.frame.size, at: spot, screens: screens)
    }

    private static let keepers = NSMapTable<NSWindow, UnseenKeeper>.weakToStrongObjects()

    /// Each time a window was found out of its place and put back, for the run to say.
    package fileprivate(set) static var moves: [Move] = []

    package struct Move {
        var window: ObjectIdentifier
        /// Where the window was found.
        var frame: CGRect
        /// More of it than its corner was on a screen.
        package var onScreen: Bool
        /// The window lay still and the screens did not.
        var byScreens: Bool

        package var line: String {
            let at =
                "(\(Int(frame.minX)), \(Int(frame.minY)), \(Int(frame.width)) x \(Int(frame.height)))"
            return
                (byScreens
                ? "the screens changed round the window at \(at)"
                : "macOS moved the window to \(at)")
                + (onScreen ? ", on a screen" : "") + "; it was put back"
        }
    }

    /// Where a window's bottom left goes to be past every screen but for one point: the top right
    /// of the screen furthest up and to the right, past which no other can reach. The window may
    /// then grow and shrink and still touch it.
    nonisolated static func corner(of screens: [CGRect]) -> CGPoint {
        let outermost = screens.max { $0.maxX + $0.maxY < $1.maxX + $1.maxY } ?? .zero
        return CGPoint(x: outermost.maxX - 1, y: outermost.maxY - 1)
    }

    /// Why a person could notice the app now, or nil: it is or was in the Dock, it is active, or a
    /// window of its own is not clear, would take a click, or has more than its corner on a screen.
    package static func noticed(_ app: NSApplication = .shared) -> String? {
        if QuietLaunch.recorded == .regular { return "the app started as one with a Dock icon" }
        if app.activationPolicy() == .regular { return "the app has a Dock icon" }
        if app.isActive { return "the app is active" }
        for window in app.windows where window.isVisible {
            if window.alphaValue > 0 { return "a window is at alpha \(window.alphaValue)" }
            if !window.ignoresMouseEvents { return "a window takes the mouse" }
            if let on = onScreen(window.frame, among: Screen.all) {
                return "a window is on a screen: \(on)"
            }
        }
        return nil
    }

    /// The part of `frame` that is on a screen, if that is more than its corner.
    nonisolated static func onScreen(_ frame: CGRect, among screens: [Screen]) -> CGRect? {
        screens.lazy.map { $0.frame.intersection(frame) }.first { $0.width > 1 || $0.height > 1 }
    }
}

/// Keeps one unseen window in its place. macOS places windows anew when the screens change, and what
/// was past every screen then lies whole on one: a move the run did not make is undone in the same
/// turn of the main thread it is told in. A new size at the same place is the run's own.
@MainActor
private final class UnseenKeeper: NSObject {
    private weak var window: NSWindow?
    private var spot = UnseenWindow.Spot.outermost
    private var screens: @MainActor () -> [UnseenWindow.Screen] = { [] }
    /// The window as the run last had it.
    private var kept = CGRect.zero
    private var isPutting = false

    init(_ window: NSWindow) {
        self.window = window
        super.init()
        for (name, object) in [
            (NSWindow.didMoveNotification, window), (NSWindow.didResizeNotification, window),
            (NSWindow.didChangeScreenNotification, window),
            (NSApplication.didChangeScreenParametersNotification, nil),
        ] {
            NotificationCenter.default.addObserver(
                self, selector: #selector(look), name: name, object: object)
        }
        Task { [weak self] in
            // Just ordered in, a window counts as covered for a moment: two looks in a row.
            var covered = 0
            while true {
                try? await Task.sleep(for: .milliseconds(100))
                guard let self, let window = self.window else { return }
                // Also for a move nobody told of.
                self.look()
                guard window.level != UnseenWindow.uncovered else { continue }
                covered = window.isVisible && UnseenWindow.isCovered(window) ? covered + 1 : 0
                if covered == 2 { window.level = UnseenWindow.uncovered }
            }
        }
    }

    func put(
        _ size: NSSize, at spot: UnseenWindow.Spot,
        screens: @escaping @MainActor () -> [UnseenWindow.Screen]
    ) {
        self.spot = spot
        self.screens = screens
        put(CGRect(origin: UnseenWindow.origin(size, at: spot, among: screens()), size: size))
    }

    private func put(_ frame: CGRect) {
        isPutting = true
        defer { isPutting = false }
        window?.setFrame(frame, display: false)
        kept = frame
    }

    @objc private func look() {
        let screens = screens()
        // With no screen at all there is no place past one.
        guard let window, !isPutting, !screens.isEmpty else { return }
        let found = window.frame
        let isMoved = found.origin != kept.origin
        // macOS may have made it smaller along the way, to fit the screen it brought it to.
        let size = isMoved ? kept.size : found.size
        let origin = UnseenWindow.origin(size, at: spot, among: screens)
        guard isMoved || origin != found.origin else {
            kept = found
            return
        }
        // Enough to tell a window macOS will not leave alone.
        if UnseenWindow.moves.count < 100 {
            UnseenWindow.moves.append(
                UnseenWindow.Move(
                    window: ObjectIdentifier(window), frame: found,
                    onScreen: UnseenWindow.onScreen(found, among: screens) != nil,
                    byScreens: !isMoved))
        }
        put(CGRect(origin: origin, size: size))
    }
}

/// The main window. AppKit brings a titled window onto a screen each time it is ordered in, which
/// is right for a person's and not for an unseen run's.
final class ShellWindow: NSWindow {
    var staysWherePut = false

    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        staysWherePut ? frameRect : super.constrainFrameRect(frameRect, to: screen)
    }
}
