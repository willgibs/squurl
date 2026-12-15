import AppKit
import Testing
import WebKit

@testable import SquurlShell

/// Full screen, without entering it: the windows here are never shown, and the delegate's calls
/// are made as AppKit makes them. What macOS draws there is looked at by hand.
@MainActor @Suite struct FullScreenTests {
    let controller = ShellWindowController(
        configuration: WKWebViewConfiguration(), title: "t", vibrancy: false)
    var window: NSWindow { controller.window }

    func willEnter() {
        window.delegate?.windowWillEnterFullScreen?(
            Notification(name: NSWindow.willEnterFullScreenNotification, object: window))
    }

    func didExit() {
        window.delegate?.windowDidExitFullScreen?(
            Notification(name: NSWindow.didExitFullScreenNotification, object: window))
    }

    /// AppKit lays the title bar out again on the way in and out, the buttons in its own place.
    func appKitPlacesTheButtons(at frames: [CGRect]) throws {
        let types: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]
        for (type, frame) in zip(types, frames) {
            let button = try #require(window.standardWindowButton(type))
            let bar = try #require(button.superview)
            let corner = NSPoint(x: frame.minX, y: window.frame.height - frame.maxY)
            button.setFrameOrigin(bar.convert(corner, from: nil))
        }
    }

    /// The window's empty toolbar would be a solid strip over the page's header, so it hides with
    /// the menu bar. Asked through the delegate, as AppKit asks.
    @Test func theToolbarHidesWithTheMenuBar() throws {
        #expect(window.toolbar != nil, "the strip this is about")
        let proposed: NSApplication.PresentationOptions = [.fullScreen, .disableProcessSwitching]
        let options = try #require(
            window.delegate?.window?(window, willUseFullScreenPresentationOptions: proposed))
        #expect(options.contains(.autoHideToolbar))
        // AppKit refuses the first without the other two.
        #expect(options.contains([.autoHideMenuBar, .autoHideDock]))
        #expect(options.contains(proposed), "what AppKit proposed is kept")
    }

    /// In and out again and again, with the buttons at the line the page asks for with the rail
    /// hidden or the focused view open (32), at another, or at the system's.
    @Test(arguments: [32, 22, nil] as [CGFloat?])
    func theButtonsComeBackWhereThePageAsked(_ centerY: CGFloat?) throws {
        let system = controller.trafficLightFrames()
        try #require(system.count == 3)
        controller.setWindowButtons(centerY: centerY)
        let asked = controller.trafficLightFrames()
        let toolbar = window.toolbar
        for _ in 1...3 {
            willEnter()
            try appKitPlacesTheButtons(at: system)
            didExit()
            #expect(controller.trafficLightFrames() == asked)
            #expect(window.toolbar === toolbar)
        }
        controller.setWindowButtons(centerY: nil)
        #expect(controller.trafficLightFrames() == system)
    }

    /// The focused view opened or closed in full screen: nothing moves there, and the window
    /// comes back with the buttons at the last place asked.
    @Test func whatThePageAsksInFullScreenIsDoneOnTheWayOut() throws {
        let system = controller.trafficLightFrames()
        willEnter()
        controller.setWindowButtons(centerY: 32)
        #expect(controller.trafficLightFrames() == system)
        didExit()
        for frame in controller.trafficLightFrames() { #expect(abs(frame.midY - 32) < 0.5) }
        willEnter()
        controller.setWindowButtons(centerY: nil)
        didExit()
        #expect(controller.trafficLightFrames() == system)
    }

    /// macOS gave up on the way in: the window is a window again, its buttons placed and its
    /// frame the person's.
    @Test func aFailedEntryLeavesTheWindowAsItWas() throws {
        let system = controller.trafficLightFrames()
        controller.setWindowButtons(centerY: 32)
        willEnter()
        try appKitPlacesTheButtons(at: system)
        window.delegate?.windowDidFailToEnterFullScreen?(window)
        for frame in controller.trafficLightFrames() { #expect(abs(frame.midY - 32) < 0.5) }
        let moved = window.frame.offsetBy(dx: 30, dy: 0)
        window.setFrame(moved, display: false)
        #expect(controller.currentPlacement.frame == moved)
    }

    /// A window that can say it is in full screen, and counts what a press on it does.
    final class Window: NSWindow {
        var saysFullScreen = false
        var done: [String] = []
        override var styleMask: NSWindow.StyleMask {
            get { saysFullScreen ? super.styleMask.union(.fullScreen) : super.styleMask }
            set { super.styleMask = newValue }
        }
        override func performDrag(with event: NSEvent) { done.append("drag") }
        override func performZoom(_ sender: Any?) { done.append("double-click") }
        override func performMiniaturize(_ sender: Any?) { done.append("double-click") }
    }

    /// The page's header can be reached in full screen, so a press on its empty parts must not
    /// move the window or zoom it out of there.
    @Test func aPressOnTheHeaderDoesNothingToAFullScreenWindow() throws {
        let window = Window(
            contentRect: NSRect(x: 0, y: 0, width: 800, height: 600), styleMask: [.titled],
            backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        let web = ShellWebView(frame: .zero, configuration: WKWebViewConfiguration())
        window.contentView = web
        web.dragRegions = DragRegions(drag: [CGRect(x: 0, y: 0, width: 800, height: 52)])
        func press(_ clicks: Int) throws {
            web.mouseDown(
                with: try #require(
                    NSEvent.mouseEvent(
                        with: .leftMouseDown, location: NSPoint(x: 300, y: 580), modifierFlags: [],
                        timestamp: 0, windowNumber: window.windowNumber, context: nil,
                        eventNumber: 0, clickCount: clicks, pressure: 1)))
        }
        window.saysFullScreen = true
        try press(1)
        try press(2)
        window.saysFullScreen = false
        #expect(window.done.isEmpty)
        try press(1)
        #expect(window.done == ["drag"])
    }
}
