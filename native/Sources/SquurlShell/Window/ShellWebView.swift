import AppKit
import Quartz
import WebKit

/// WKWebView with page-reported window drag regions, the mouse events native drags start from,
/// the Quick Look panel controller and the file-drag source.
@MainActor
public final class ShellWebView: WKWebView {
    var dragRegions = DragRegions()
    private(set) var lastMouseDown: NSEvent?
    private(set) var lastMouseDragged: NSEvent?

    /// Top-left-origin point in view coordinates (CSS px at zoom 1).
    func pagePoint(_ event: NSEvent) -> CGPoint {
        let p = convert(event.locationInWindow, from: nil)
        return isFlipped ? p : CGPoint(x: p.x, y: bounds.height - p.y)
    }

    /// View coordinates for a page point.
    func viewPoint(fromPage point: CGPoint) -> CGPoint {
        isFlipped ? point : CGPoint(x: point.x, y: bounds.height - point.y)
    }

    public override func mouseDown(with event: NSEvent) {
        lastMouseDown = event
        lastMouseDragged = nil
        guard dragRegions.isDraggable(at: pagePoint(event)) else {
            super.mouseDown(with: event)
            return
        }
        if event.clickCount == 2 {
            let value = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick")
            switch TitleBarDoubleClickAction(defaultsValue: value) {
            case .zoom: window?.performZoom(nil)
            case .minimize: window?.performMiniaturize(nil)
            case .none: break
            }
        } else {
            window?.performDrag(with: event)
        }
    }

    public override func mouseDragged(with event: NSEvent) {
        lastMouseDragged = event
        super.mouseDragged(with: event)
    }

    // MARK: Quick Look (the panel finds its controller through the responder chain)

    var quickLookURLs: [URL] = []
    var quickLookIndex = 0

    // These come from an NSObject category with no actor annotation; AppKit calls them on the
    // main thread.
    public override nonisolated func acceptsPreviewPanelControl(_ panel: QLPreviewPanel!) -> Bool {
        MainActor.assumeIsolated { !quickLookURLs.isEmpty }
    }

    public override nonisolated func beginPreviewPanelControl(_ panel: QLPreviewPanel!) {
        MainActor.assumeIsolated {
            panel.dataSource = self
            panel.currentPreviewItemIndex = quickLookIndex
        }
    }

    public override nonisolated func endPreviewPanelControl(_ panel: QLPreviewPanel!) {
        MainActor.assumeIsolated { panel.dataSource = nil }
    }

    // MARK: File drag-out

    var dragEnded: ((NSDragOperation) -> Void)?

    // MARK: File drop-in

    /// File URLs of the last drop on the window, read from the drag pasteboard before WebKit
    /// hands the drop to the page. The page asks for them with `shell.takeDrop`.
    var lastDrop: (files: [URL], uptime: TimeInterval)?

    public override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
        let files =
            sender.draggingPasteboard.readObjects(
                forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        lastDrop = files.isEmpty ? nil : (files, ProcessInfo.processInfo.systemUptime)
        return super.performDragOperation(sender)
    }
}

extension ShellWebView: @preconcurrency QLPreviewPanelDataSource {
    public func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int { quickLookURLs.count }

    public func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> QLPreviewItem! {
        quickLookURLs.indices.contains(index) ? quickLookURLs[index] as NSURL : nil
    }
}

extension ShellWebView: NSDraggingSource {
    public func draggingSession(
        _ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext
    ) -> NSDragOperation {
        context == .outsideApplication ? .copy : [.copy, .generic]
    }

    public func draggingSession(
        _ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation
    ) {
        let done = dragEnded
        dragEnded = nil
        done?(operation)
    }
}
