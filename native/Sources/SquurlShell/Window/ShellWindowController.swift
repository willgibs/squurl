import AppKit
import WebKit

/// Where the traffic lights sit.
public enum TrafficLightPlacement: Equatable, Sendable {
    /// Apple's standard toolbar position, from an empty unified toolbar. No private layout.
    case standardToolbar
    /// The plain title-bar position (higher and further left than the toolbar one).
    case titleBar
    /// A custom inset from the window's top-left corner. Moves AppKit's own title-bar views,
    /// which is private layout and may break in a future macOS.
    case customInset(x: CGFloat, y: CGFloat)
}

/// Window chrome decisions in one place.
public enum ShellChrome {
    /// Traffic-light position. A custom inset is a pending visual decision for Will; change only
    /// this constant once he has picked one from screenshots.
    public static let trafficLights: TrafficLightPlacement = .standardToolbar
    public static let defaultContentSize = NSSize(width: 1200, height: 780)
    public static let minimumContentSize = NSSize(width: 640, height: 420)
}

/// The main window: full-size content view, transparent title bar, traffic lights per
/// `ShellChrome.trafficLights`, and optional vibrancy behind a transparent web view.
@MainActor
final class ShellWindowController: NSObject, NSWindowDelegate {
    let window: NSWindow
    let webView: ShellWebView
    let vibrancy: Bool
    private let placement: TrafficLightPlacement
    /// Where the frame and zoomed state are kept (`WindowPlacement`); nil keeps none.
    private let placementFile: URL?
    /// The frame the window had before it was zoomed or went full screen: what unzooming returns
    /// to, and what is saved while it is zoomed.
    private var normalFrame: NSRect = .zero
    /// The zoomed state when the window went full screen, saved while it is there.
    private var zoomedBeforeFullScreen = false
    /// From the moment the window starts into full screen until it is fully out again, so the
    /// frames it passes through on the way are never taken for the person's.
    private var inFullScreen = false
    private var lastSaved: WindowPlacement?

    init(
        configuration: WKWebViewConfiguration, title: String, vibrancy: Bool,
        placement: TrafficLightPlacement = ShellChrome.trafficLights, placementFile: URL? = nil
    ) {
        self.vibrancy = vibrancy
        self.placement = placement
        self.placementFile = placementFile
        window = NSWindow(
            contentRect: NSRect(origin: .zero, size: ShellChrome.defaultContentSize),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = title
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.isMovableByWindowBackground = false
        window.tabbingMode = .disallowed
        window.contentMinSize = ShellChrome.minimumContentSize
        window.isReleasedWhenClosed = false
        // The app keeps its window's place itself (window.json); the system's saved state would
        // write under the person's Library, even in a check, and could bring back full screen.
        window.isRestorable = false

        webView = ShellWebView(frame: .zero, configuration: configuration)
        webView.allowsMagnification = false
        webView.allowsBackForwardNavigationGestures = false
        webView.autoresizingMask = [.width, .height]

        super.init()
        window.delegate = self

        if placement == .standardToolbar {
            let toolbar = NSToolbar(identifier: "SquurlMainToolbar")
            toolbar.displayMode = .iconOnly
            toolbar.allowsUserCustomization = false
            window.toolbar = toolbar
            window.toolbarStyle = .unified
        }

        if vibrancy {
            // A transparent page over a behind-window material. There is no public API for a
            // transparent WKWebView on macOS; `drawsBackground` has been stable for years.
            let effect = NSVisualEffectView()
            effect.material = .sidebar
            effect.blendingMode = .behindWindow
            effect.state = .followsWindowActiveState
            webView.setValue(false, forKey: "drawsBackground")
            webView.underPageBackgroundColor = .clear
            window.contentView = effect
            webView.frame = effect.bounds
            effect.addSubview(webView)
        } else {
            window.contentView = webView
        }
        restorePlacement()
        positionTrafficLights()
    }

    /// The saved frame, brought onto a screen when it is off every screen or too large, and the
    /// zoomed state; the default size, centred, when nothing is saved.
    private func restorePlacement() {
        let screens = NSScreen.screens.map(\.visibleFrame)
        guard let file = placementFile, let saved = WindowPlacement.load(from: file),
            let primary = screens.first
        else {
            window.center()
            normalFrame = window.frame
            return
        }
        let minimum = window.frameRect(
            forContentRect: NSRect(origin: .zero, size: ShellChrome.minimumContentSize)
        ).size
        let frame = WindowPlacement.restore(
            saved.frame, screens: screens, primary: primary, minimum: minimum)
        window.setFrame(frame, display: false)
        normalFrame = window.frame
        if saved.zoomed, !window.isZoomed { window.zoom(nil) }
        lastSaved = saved
    }

    /// The placement now: the unzoomed frame and whether the window is zoomed. Full screen keeps
    /// what it had before, so a window that quits in full screen comes back as a window.
    var currentPlacement: WindowPlacement {
        if inFullScreen || window.styleMask.contains(.fullScreen) {
            return WindowPlacement(frame: normalFrame, zoomed: zoomedBeforeFullScreen)
        }
        if window.isZoomed { return WindowPlacement(frame: normalFrame, zoomed: true) }
        normalFrame = window.frame
        return WindowPlacement(frame: normalFrame, zoomed: false)
    }

    /// Writes the placement when it changed: at quit, on Close Window, and after a move or resize.
    func savePlacement() {
        guard let file = placementFile else { return }
        let now = currentPlacement
        guard now != lastSaved else { return }
        now.save(to: file)
        lastSaved = now
    }

    func windowShouldZoom(_ window: NSWindow, toFrame newFrame: NSRect) -> Bool {
        if !window.isZoomed { normalFrame = window.frame }
        return true
    }

    func windowWillEnterFullScreen(_ notification: Notification) {
        guard !inFullScreen else { return }
        zoomedBeforeFullScreen = window.isZoomed
        if !window.isZoomed { normalFrame = window.frame }
        inFullScreen = true
        savePlacement()
    }

    func windowDidFailToEnterFullScreen(_ window: NSWindow) { inFullScreen = false }

    func windowDidExitFullScreen(_ notification: Notification) {
        positionTrafficLights()
        inFullScreen = false
        savePlacement()
    }

    func windowDidEndLiveResize(_ notification: Notification) { savePlacement() }
    func windowDidMove(_ notification: Notification) {
        if !window.inLiveResize { savePlacement() }
    }
    /// A zoom, or a resize by a script: written as it happens, so a crash loses at most the last.
    /// AppKit lays the title bar out again on a resize, so the traffic lights are placed again.
    func windowDidResize(_ notification: Notification) {
        positionTrafficLights()
        if !window.inLiveResize { savePlacement() }
    }
    func windowWillClose(_ notification: Notification) { savePlacement() }

    /// Traffic-light frames in page coordinates (origin top-left), so the page can keep clear.
    func trafficLightFrames() -> [CGRect] {
        let types: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]
        return types.compactMap { type in
            guard let button = window.standardWindowButton(type), let parent = button.superview
            else { return nil }
            let r = parent.convert(button.frame, to: nil)
            let height = window.frame.height
            return CGRect(x: r.minX, y: height - r.maxY, width: r.width, height: r.height)
        }
    }

    /// Height of the title-bar area the page should treat as chrome.
    var titlebarHeight: CGFloat {
        window.frame.height - window.contentLayoutRect.height
    }

    // MARK: Custom inset (only used when `ShellChrome.trafficLights` is `.customInset`)

    private func positionTrafficLights() {
        guard case .customInset(let x, let y) = placement,
            let close = window.standardWindowButton(.closeButton),
            let mini = window.standardWindowButton(.miniaturizeButton),
            let zoom = window.standardWindowButton(.zoomButton),
            let container = close.superview
        else { return }
        let spacing = mini.frame.minX - close.frame.minX
        let buttonHeight = close.frame.height
        if let titlebar = container.superview {
            let needed = y * 2 + buttonHeight
            var frame = titlebar.frame
            if frame.height != needed {
                frame.size.height = needed
                frame.origin.y = window.frame.height - needed
                titlebar.frame = frame
            }
        }
        for (index, button) in [close, mini, zoom].enumerated() {
            button.setFrameOrigin(
                NSPoint(
                    x: x + CGFloat(index) * spacing,
                    y: container.frame.height - y - buttonHeight))
        }
    }

    // AppKit lays the title bar out again on these (and on a resize and leaving full screen,
    // above), so a custom inset is reapplied each time.
    func windowDidBecomeKey(_ notification: Notification) { positionTrafficLights() }
    func windowDidResignKey(_ notification: Notification) { positionTrafficLights() }
}
