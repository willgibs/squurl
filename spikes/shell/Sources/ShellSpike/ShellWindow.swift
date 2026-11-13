import AppKit
import Quartz
import WebKit

/// WKWebView subclass that adds page-reported window drag regions and remembers the
/// last mouse events so native drags can be started from a page `mousedown`/`dragstart`.
final class ShellWebView: WKWebView {
    /// Rectangles in web-view (CSS px == view points at zoom 1) coordinates, origin top-left.
    var dragRects: [CGRect] = []
    var noDragRects: [CGRect] = []
    var lastMouseDown: NSEvent?
    var lastMouseDragged: NSEvent?
    var dragDecisions: [[String: Any]] = []

    /// Top-left-origin point in view coordinates.
    func pagePoint(_ event: NSEvent) -> CGPoint {
        let p = convert(event.locationInWindow, from: nil)
        return isFlipped ? p : CGPoint(x: p.x, y: bounds.height - p.y)
    }

    func isDragRegion(_ p: CGPoint) -> Bool {
        dragRects.contains { $0.contains(p) } && !noDragRects.contains { $0.contains(p) }
    }

    override func mouseDown(with event: NSEvent) {
        lastMouseDown = event
        let p = pagePoint(event)
        if isDragRegion(p) {
            dragDecisions.append(["x": p.x, "y": p.y, "drag": true, "clicks": event.clickCount])
            if event.clickCount == 2 {
                // Honour the system "double-click a window's title bar to" setting.
                let action = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize"
                if action == "Minimize" { window?.performMiniaturize(nil) } else if action != "None" { window?.performZoom(nil) }
            } else {
                window?.performDrag(with: event)
            }
            return
        }
        super.mouseDown(with: event)
    }

    override func mouseDragged(with event: NSEvent) {
        lastMouseDragged = event
        super.mouseDragged(with: event)
    }

    // Quick Look: the panel walks the responder chain looking for a controller.
    var quickLookURLs: [URL] = []
    override func acceptsPreviewPanelControl(_ panel: QLPreviewPanel!) -> Bool { !quickLookURLs.isEmpty }
    override func beginPreviewPanelControl(_ panel: QLPreviewPanel!) {
        panel.dataSource = self; panel.delegate = self
    }
    override func endPreviewPanelControl(_ panel: QLPreviewPanel!) {
        panel.dataSource = nil; panel.delegate = nil
    }
}

extension ShellWebView: QLPreviewPanelDataSource, QLPreviewPanelDelegate {
    func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int { quickLookURLs.count }
    func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> QLPreviewItem! { quickLookURLs[index] as NSURL }
}

extension ShellWebView: NSDraggingSource {
    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        NativeIslands.shared.events.append("sourceOperationMask(\(context == .outsideApplication ? "outside" : "within"))")
        return context == .outsideApplication ? [.copy] : [.copy, .generic]
    }
    func draggingSession(_ session: NSDraggingSession, willBeginAt screenPoint: NSPoint) {
        NativeIslands.shared.events.append("willBegin")
    }
    func draggingSession(_ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation) {
        NativeIslands.shared.events.append("ended(op=\(operation.rawValue))")
        NativeIslands.shared.dragEnded?(operation)
    }
}

/// Builds the window: full-size content view, transparent title bar, inset traffic lights,
/// NSVisualEffectView behind a transparent WKWebView.
final class ShellWindowController: NSObject, NSWindowDelegate {
    let window: NSWindow
    let webView: ShellWebView
    let effect: NSVisualEffectView
    /// Traffic-light origin measured from the window's top-left corner.
    var trafficLightInset = CGPoint(x: 16, y: 18)

    init(configuration: WKWebViewConfiguration, transparent: Bool) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 720),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.title = "Squurl shell spike"
        window.isMovableByWindowBackground = false
        window.tabbingMode = .disallowed
        window.minSize = NSSize(width: 480, height: 320)

        effect = NSVisualEffectView()
        effect.material = .sidebar
        effect.blendingMode = .behindWindow
        effect.state = .followsWindowActiveState

        webView = ShellWebView(frame: .zero, configuration: configuration)
        webView.translatesAutoresizingMaskIntoConstraints = false
        if transparent {
            // No public API on macOS; this KVC key has been stable for years.
            webView.setValue(false, forKey: "drawsBackground")
            webView.underPageBackgroundColor = .clear
        }
        webView.allowsMagnification = false
        webView.allowsBackForwardNavigationGestures = false
        if #available(macOS 13.3, *) { webView.isInspectable = true }

        super.init()
        window.delegate = self
        window.contentView = effect
        effect.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: effect.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: effect.trailingAnchor),
            webView.topAnchor.constraint(equalTo: effect.topAnchor),
            webView.bottomAnchor.constraint(equalTo: effect.bottomAnchor),
        ])
    }

    /// AppKit re-lays-out the title bar on resize, key changes and full screen, so reapply each time.
    func positionTrafficLights() {
        guard let close = window.standardWindowButton(.closeButton),
              let mini = window.standardWindowButton(.miniaturizeButton),
              let zoom = window.standardWindowButton(.zoomButton),
              let container = close.superview else { return }
        let spacing = mini.frame.minX - close.frame.minX
        let buttonH = close.frame.height
        // Container is the title-bar view; make it tall enough for the inset.
        if let titlebar = container.superview {
            let needed = trafficLightInset.y * 2 + buttonH
            var f = titlebar.frame
            if f.height != needed { f.size.height = needed; f.origin.y = window.frame.height - needed; titlebar.frame = f }
        }
        for (i, b) in [close, mini, zoom].enumerated() {
            b.setFrameOrigin(NSPoint(x: trafficLightInset.x + CGFloat(i) * spacing,
                                     y: container.frame.height - trafficLightInset.y - buttonH))
        }
    }

    func trafficLightFrames() -> [[String: CGFloat]] {
        [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap { t in
            guard let b = window.standardWindowButton(t), let sv = b.superview else { return nil }
            let r = sv.convert(b.frame, to: nil)
            return ["x": r.minX, "yFromTop": window.frame.height - r.maxY, "w": r.width, "h": r.height]
        }
    }

    func windowDidResize(_ n: Notification) { positionTrafficLights() }
    func windowDidBecomeKey(_ n: Notification) { positionTrafficLights() }
    func windowDidResignKey(_ n: Notification) { positionTrafficLights() }
    func windowDidExitFullScreen(_ n: Notification) { positionTrafficLights() }

    /// Places the window on the first screen reporting `maximumFramesPerSecond == 120`.
    @discardableResult
    func placeOnHighRefreshScreen() -> NSScreen? {
        let target = NSScreen.screens.first { $0.maximumFramesPerSecond >= 120 } ?? NSScreen.main
        if let s = target {
            let vf = s.visibleFrame
            let size = window.frame.size
            window.setFrameOrigin(NSPoint(x: vf.midX - size.width / 2, y: vf.midY - size.height / 2))
        }
        return target
    }
}
