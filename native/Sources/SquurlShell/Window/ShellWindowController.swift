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

    init(
        configuration: WKWebViewConfiguration, title: String, vibrancy: Bool,
        placement: TrafficLightPlacement = ShellChrome.trafficLights
    ) {
        self.vibrancy = vibrancy
        self.placement = placement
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
        window.setFrameAutosaveName("SquurlMainWindow")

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
        if !window.setFrameUsingName("SquurlMainWindow") { window.center() }
        positionTrafficLights()
    }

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

    // AppKit lays the title bar out again on these, so a custom inset is reapplied each time.
    func windowDidResize(_ notification: Notification) { positionTrafficLights() }
    func windowDidBecomeKey(_ notification: Notification) { positionTrafficLights() }
    func windowDidResignKey(_ notification: Notification) { positionTrafficLights() }
    func windowDidExitFullScreen(_ notification: Notification) { positionTrafficLights() }
}
