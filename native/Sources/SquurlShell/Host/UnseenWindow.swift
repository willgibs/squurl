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
enum UnseenWindow {
    /// The least that is above an opaque menu bar, whose own level is not (measured on macOS 26).
    static let uncovered = NSWindow.Level.statusBar

    /// Hides the window and orders it in, and keeps it from being covered for as long as it lives.
    static func orderIn(_ window: NSWindow, size: NSSize? = nil) {
        hide(window, size: size)
        window.orderBack(nil)
        Task { @MainActor [weak window] in
            // Just ordered in, a window counts as covered for a moment: two looks in a row.
            var looks = 0
            while looks < 2 {
                try? await Task.sleep(for: .milliseconds(100))
                guard let window else { return }
                looks = window.isVisible && isCovered(window) ? looks + 1 : 0
            }
            window?.level = uncovered
        }
    }

    /// The same past the edge of the fastest screen, for a run that times frames: a window gets the
    /// rate of the screen it touches. Says which screen that is.
    static func orderInOnFastest(_ window: NSWindow, size: NSSize) -> String {
        orderIn(window, size: size)
        let screens = NSScreen.screens
        for screen in screens.sorted(by: { $0.maximumFramesPerSecond > $1.maximumFramesPerSecond })
        {
            guard
                let frame = place(size, past: screen.frame, among: screens.map(\.frame))
            else { continue }
            window.setFrame(frame, display: false)
            return "\(screen.maximumFramesPerSecond) Hz"
        }
        return "\(window.screen?.maximumFramesPerSecond ?? 0) Hz"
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
    static let unseen =
        "the window was not on the screen (a locked screen, another Space or a full-screen app)"

    static func isCovered(_ window: NSWindow) -> Bool { !window.occlusionState.contains(.visible) }

    /// Before the window is ordered in.
    static func hide(_ window: NSWindow, size: NSSize? = nil) {
        (window as? ShellWindow)?.staysWherePut = true
        window.alphaValue = 0
        window.ignoresMouseEvents = true
        window.hasShadow = false
        window.collectionBehavior = [.transient, .ignoresCycle]
        window.setFrame(
            NSRect(
                origin: corner(of: NSScreen.screens.map(\.frame)),
                size: size ?? window.frame.size), display: false)
    }

    /// Where a window's bottom left goes to be past every screen but for one point: the top right
    /// of the screen furthest up and to the right, past which no other can reach. The window may
    /// then grow and shrink and still touch it.
    static func corner(of screens: [CGRect]) -> CGPoint {
        let outermost = screens.max { $0.maxX + $0.maxY < $1.maxX + $1.maxY } ?? .zero
        return CGPoint(x: outermost.maxX - 1, y: outermost.maxY - 1)
    }

    /// Why a person could notice the app now, or nil: it is or was in the Dock, it is active, or a
    /// window of its own is not clear, would take a click, or has more than its corner on a screen.
    static func noticed(_ app: NSApplication = .shared) -> String? {
        if QuietLaunch.recorded == .regular { return "the app started as one with a Dock icon" }
        if app.activationPolicy() == .regular { return "the app has a Dock icon" }
        if app.isActive { return "the app is active" }
        for window in app.windows where window.isVisible {
            if window.alphaValue > 0 { return "a window is at alpha \(window.alphaValue)" }
            if !window.ignoresMouseEvents { return "a window takes the mouse" }
            for screen in NSScreen.screens {
                let on = screen.frame.intersection(window.frame)
                if on.width > 1 || on.height > 1 { return "a window is on a screen: \(on)" }
            }
        }
        return nil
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
