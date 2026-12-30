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
    public static let minimumContentSize = NSSize(width: 720, height: 500)
}

/// The page's ground (`--sq-ground` in tokens.css), as the window's background under the page.
/// `PageGroundTokenTests` fails when these differ from the tokens.
enum PageGround {
    static let light: UInt32 = 0xF6F6F5  // --sq-ref-grey-50
    static let dark: UInt32 = 0x0F0F10  // --sq-ref-grey-950

    static func srgb(_ hex: UInt32) -> NSColor {
        NSColor(
            srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }

    /// The light ground under a light appearance, the dark under a dark one.
    static func resolved(for appearance: NSAppearance) -> NSColor {
        appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? srgb(dark) : srgb(light)
    }

    /// The same as one dynamic color.
    static let color = NSColor(name: "SquurlPageGround") { resolved(for: $0) }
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
    /// Whether the window has its place (`restorePlacement`). AppKit tells the delegate of every
    /// frame on the way there, and none of them is the person's: nothing is saved before.
    private var isPlaced = false
    private var wasClosed = false
    /// Told as the window starts into full screen, before AppKit's transition (`WindowReveal`).
    var onWillEnterFullScreen: (@MainActor () -> Void)?
    /// Where the page asked the window buttons' centers to sit, from the window's top
    /// (`shell.setWindowButtons`), in its own pixels; nil leaves them where AppKit puts them.
    private(set) var buttonsCenterY: CGFloat?
    /// The page asked for the window buttons to be out of sight (`shell.hideWindowButtons`).
    private(set) var buttonsHidden = false
    /// How long they take to go and to come back, in seconds; 0 for at once. A fade goes by the
    /// display's clock and never ends while the displays sleep, so the tests are without one.
    var buttonsFade: TimeInterval = 0.2
    /// The buttons' tops (from the window's top) and the title bar's height before the page first
    /// moved them, put back when it hands the place back to the system.
    private var systemButtonPlace: (tops: [CGFloat], titlebarHeight: CGFloat?)?

    init(
        configuration: WKWebViewConfiguration, title: String, vibrancy: Bool,
        placement: TrafficLightPlacement = ShellChrome.trafficLights, placementFile: URL? = nil,
        textSize: TextSize = .standard
    ) {
        self.vibrancy = vibrancy
        self.placement = placement
        self.placementFile = placementFile
        window = ShellWindow(
            contentRect: NSRect(origin: .zero, size: ShellChrome.defaultContentSize),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = title
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.isMovableByWindowBackground = false
        window.tabbingMode = .disallowed
        window.isReleasedWhenClosed = false
        // The app keeps its window's place itself (window.json); the system's saved state would
        // write under the person's Library, even in a check, and could bring back full screen.
        window.isRestorable = false

        webView = ShellWebView(frame: .zero, configuration: configuration)
        webView.allowsMagnification = false
        webView.followReducedTransparency()
        webView.followRegion()
        webView.allowsBackForwardNavigationGestures = false
        webView.autoresizingMask = [.width, .height]
        webView.pageZoom = textSize.zoom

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
            // The web view draws nothing of its own, so the window's ground (the page's) shows
            // until the page paints the same color: no system grey, no white before the stylesheet.
            webView.setValue(false, forKey: "drawsBackground")
            window.backgroundColor = PageGround.color
            // Not left to WebKit: over a clear web view it stays the system's grey, not the page's.
            webView.groundsUnderPage = true
            window.contentView = webView
        }
        restorePlacement()
        window.contentMinSize = minimumContentSize(in: window.screen?.visibleFrame.size)
        positionTrafficLights()
    }

    // MARK: Text size

    private func minimumContentSize(in room: CGSize?) -> CGSize {
        Self.minimumContentSize(zoom: webView.pageZoom, in: room)
    }

    /// The smallest the window's content may be: the page needs as many of its own pixels at every
    /// text size, so the window grows with it, as far as a screen of `room` has them. On a small
    /// display, itself set to larger text, the page then has fewer, and folds for them.
    static func minimumContentSize(zoom: CGFloat, in room: CGSize?) -> CGSize {
        let least = ShellChrome.minimumContentSize
        let wanted = CGSize(width: least.width * zoom, height: least.height * zoom)
        guard let room else { return wanted }
        return CGSize(
            width: max(least.width, min(wanted.width, room.width)),
            height: max(least.height, min(wanted.height, room.height)))
    }

    /// Draws the interface at `size`. A window that is now too small grows from its top left, and
    /// stays on its screen if it was.
    func setTextSize(_ size: TextSize) {
        webView.pageZoom = size.zoom
        window.contentMinSize = minimumContentSize(in: window.screen?.visibleFrame.size)
        positionTrafficLights()
        growToMinimum()
    }

    private func growToMinimum() {
        guard !inFullScreen, !window.styleMask.contains(.fullScreen) else { return }
        let screen = window.screen?.visibleFrame
        let was = window.frame
        let least = window.frameRect(
            forContentRect: NSRect(origin: .zero, size: window.contentMinSize)
        ).size
        guard was.width < least.width || was.height < least.height else { return }
        let width = max(was.width, least.width)
        let height = max(was.height, least.height)
        var frame = NSRect(x: was.minX, y: was.maxY - height, width: width, height: height)
        if let screen, screen.contains(was) {
            frame.origin.x = max(screen.minX, min(frame.minX, screen.maxX - width))
            frame.origin.y = max(screen.minY, min(frame.minY, screen.maxY - height))
        }
        window.setFrame(frame, display: true)
    }

    func windowDidChangeScreen(_ notification: Notification) {
        guard isPlaced else { return }
        window.contentMinSize = minimumContentSize(in: window.screen?.visibleFrame.size)
    }

    /// The saved frame, brought onto a screen when it is off every screen or too large, and the
    /// zoomed state; when nothing is saved, the default size, centred, or the screen's where that
    /// is smaller.
    private func restorePlacement() {
        defer { isPlaced = true }
        let screens = NSScreen.screens.map(\.visibleFrame)
        let minimum = window.frameRect(
            forContentRect: NSRect(
                origin: .zero,
                size: minimumContentSize(
                    in: (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame.size))
        ).size
        guard let file = placementFile, let saved = WindowPlacement.load(from: file),
            let primary = screens.first
        else {
            window.center()
            if let screen = (window.screen ?? NSScreen.main)?.visibleFrame {
                let frame = WindowPlacement.first(window.frame, on: screen, minimum: minimum)
                if frame != window.frame { window.setFrame(frame, display: false) }
            }
            normalFrame = window.frame
            return
        }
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
        guard isPlaced, let file = placementFile else { return }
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
        onWillEnterFullScreen?()
        guard !inFullScreen else { return }
        defer { fadeButtons(animated: false) }
        zoomedBeforeFullScreen = window.isZoomed
        if !window.isZoomed { normalFrame = window.frame }
        inFullScreen = true
        savePlacement()
    }

    /// In full screen macOS draws the window's toolbar as a solid strip, and the empty one that
    /// places the window buttons covered the page's header with it. Hidden with the menu bar, it
    /// comes down with it at the top edge, the buttons in it, and goes when the pointer leaves.
    /// The toolbar itself stays on the window, so nothing has to be put back on the way out.
    func window(
        _ window: NSWindow,
        willUseFullScreenPresentationOptions proposedOptions: NSApplication.PresentationOptions
    ) -> NSApplication.PresentationOptions {
        // AppKit takes `autoHideToolbar` only with `autoHideMenuBar`, and that only with a hidden
        // Dock.
        proposedOptions.union([.autoHideToolbar, .autoHideMenuBar, .autoHideDock])
    }

    /// Still a window: the buttons go where the page asked, also what it asked on the way in.
    func windowDidFailToEnterFullScreen(_ window: NSWindow) {
        inFullScreen = false
        positionTrafficLights()
        fadeButtons(animated: false)
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        inFullScreen = false
        // The text may have been made larger meanwhile.
        growToMinimum()
        positionTrafficLights()
        fadeButtons(animated: false)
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
    func windowWillClose(_ notification: Notification) {
        savePlacement()
        showWindowButtons()
        wasClosed = true
    }

    /// Not closed, or shown again since.
    var isOpen: Bool {
        if window.isVisible || window.isMiniaturized { wasClosed = false }
        return !wasClosed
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

    /// The highest center `shell.setWindowButtons` takes, in CSS pixels from the window's top.
    static let maxButtonsCenterY: Double = 120

    /// `centerY` must be present: a number, or null for the system's place.
    struct WindowButtonsPayload: Decodable {
        var centerY: Double?
        enum CodingKeys: String, CodingKey { case centerY }
        init(from decoder: any Decoder) throws {
            let keys = try decoder.container(keyedBy: CodingKeys.self)
            guard keys.contains(.centerY) else {
                throw DecodingError.keyNotFound(
                    CodingKeys.centerY, .init(codingPath: [], debugDescription: "no centerY"))
            }
            centerY = try keys.decode(Double?.self, forKey: .centerY)
        }
    }

    /// `shell.setWindowButtons`: `{centerY}` in CSS pixels from the window's top, or null for the
    /// system's place. A value outside 0 to 120 (or not a number) is refused.
    static func decodeWindowButtons(_ payload: String) throws -> CGFloat? {
        guard let value = try ShellPayload.decode(WindowButtonsPayload.self, payload).centerY
        else { return nil }
        guard value.isFinite, value >= 0, value <= maxButtonsCenterY else {
            throw BridgeError.badRequest("centerY is 0 to \(Int(maxButtonsCenterY)) or null")
        }
        return CGFloat(value)
    }

    /// Moves the window buttons' centers to `centerY` from the window's top, keeping their
    /// horizontal place, or gives them back to the system (nil). Reapplied wherever AppKit lays
    /// the title bar out again; never in full screen.
    func setWindowButtons(centerY: CGFloat?) {
        buttonsCenterY = centerY
        positionTrafficLights()
    }

    /// Not 0: a button that is not drawn at all is off for AppKit, and takes no press.
    private static let outOfSight: CGFloat = 0.001

    struct HideWindowButtonsPayload: Decodable { var hidden: Bool }

    /// `shell.hideWindowButtons`: they fade out with the pointer while a board is presented, and
    /// come back with it. Only out of sight: they are pressed, and read by VoiceOver, as ever.
    func hideWindowButtons(_ hidden: Bool) {
        guard buttonsHidden != hidden else { return }
        buttonsHidden = hidden
        fadeButtons(animated: true)
    }

    /// Whatever ended the page that hid them, or its show: a window is never left without them.
    func showWindowButtons() {
        buttonsHidden = false
        fadeButtons(animated: false)
    }

    /// In full screen they come down with the menu bar, and are seen there whatever the page asked.
    private func fadeButtons(animated: Bool) {
        let alpha: CGFloat = buttonsHidden && !inFullScreen ? Self.outOfSight : 1
        guard animated, buttonsFade > 0 else {
            for button in windowButtons { button.alphaValue = alpha }
            return
        }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = buttonsFade
            for button in windowButtons { button.animator().alphaValue = alpha }
        }
    }

    private func positionTrafficLights() {
        if placement == .standardToolbar {
            positionButtonsVertically()
            return
        }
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

    private var windowButtons: [NSButton] {
        [.closeButton, .miniaturizeButton, .zoomButton].compactMap {
            window.standardWindowButton($0)
        }
    }

    /// The page's center for the buttons (private layout, as the custom inset is): each button's
    /// origin moves so its center is `buttonsCenterY` of the page's pixels from the window's top, the
    /// title bar growing first only if it is too short to hold them there. The system's place is kept
    /// as distances from the window's top, so it is put back right after a resize too.
    private func positionButtonsVertically() {
        let buttons = windowButtons
        guard buttons.count == 3, let container = buttons[0].superview,
            !inFullScreen, !window.styleMask.contains(.fullScreen)
        else { return }
        let titlebar = container.superview
        let height = window.frame.height
        func topOf(_ button: NSButton) -> CGFloat {
            height - container.convert(button.frame, to: nil).maxY
        }
        func place(_ button: NSButton, top: CGFloat) {
            let y = container.convert(NSPoint(x: 0, y: height - top), from: nil).y
            button.setFrameOrigin(
                NSPoint(x: button.frame.minX, y: container.isFlipped ? y : y - button.frame.height))
        }
        guard let centerY = buttonsCenterY.map({ $0 * webView.pageZoom }) else {
            guard let saved = systemButtonPlace else { return }
            if let titlebar, let tall = saved.titlebarHeight, titlebar.frame.height != tall {
                titlebar.frame = NSRect(
                    x: titlebar.frame.minX, y: height - tall, width: titlebar.frame.width,
                    height: tall)
            }
            for (button, top) in zip(buttons, saved.tops) { place(button, top: top) }
            systemButtonPlace = nil
            return
        }
        if systemButtonPlace == nil {
            systemButtonPlace = (buttons.map(topOf), titlebar?.frame.height)
        }
        let buttonHeight = buttons[0].frame.height
        if let titlebar, titlebar.frame.height < centerY + buttonHeight / 2 {
            let tall = centerY + buttonHeight / 2
            titlebar.frame = NSRect(
                x: titlebar.frame.minX, y: height - tall, width: titlebar.frame.width, height: tall)
        }
        for button in buttons { place(button, top: centerY - buttonHeight / 2) }
    }

    // AppKit lays the title bar out again on these (and on a resize and leaving full screen,
    // above), so a custom inset is reapplied each time.
    func windowDidBecomeKey(_ notification: Notification) { positionTrafficLights() }
    func windowDidResignKey(_ notification: Notification) { positionTrafficLights() }
}
