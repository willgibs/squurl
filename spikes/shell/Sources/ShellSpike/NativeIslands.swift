import AppKit
import Quartz
import WebKit

/// Native pieces the page drives through the bridge: context menu, file drag-out,
/// colour sampler and Quick Look.
final class NativeIslands: NSObject {
    static let shared = NativeIslands()
    var events: [String] = []
    var dragEnded: ((NSDragOperation) -> Void)?
    /// When set, the menu picks this item index itself (for unattended tests).
    var autoPickMenuIndex: Int?

    /// Shows a real NSMenu at a page point and returns the chosen item id (or nil if dismissed).
    /// `popUp` runs a nested event-tracking loop on the main thread until the menu closes.
    func showMenu(in webView: ShellWebView, at pagePoint: CGPoint, items: [[String: Any]]) -> [String: Any] {
        let menu = NSMenu()
        menu.autoenablesItems = false
        var chosen: String?
        final class Target: NSObject { var onPick: ((String) -> Void)?; @objc func pick(_ s: NSMenuItem) { onPick?(s.representedObject as? String ?? "") } }
        let target = Target()
        target.onPick = { chosen = $0 }
        for it in items {
            if (it["separator"] as? Bool) == true { menu.addItem(.separator()); continue }
            let mi = NSMenuItem(title: it["title"] as? String ?? "?", action: #selector(Target.pick(_:)), keyEquivalent: "")
            mi.target = target
            mi.representedObject = it["id"] as? String
            mi.isEnabled = (it["enabled"] as? Bool) ?? true
            menu.addItem(mi)
        }
        let viewPoint = webView.isFlipped ? pagePoint : CGPoint(x: pagePoint.x, y: webView.bounds.height - pagePoint.y)
        var autoPicked = false
        if let idx = autoPickMenuIndex {
            // Fires inside the menu's tracking run loop, standing in for a human click.
            let t = Timer(timeInterval: 0.4, repeats: false) { _ in
                autoPicked = true
                menu.performActionForItem(at: idx)
                menu.cancelTracking()
            }
            RunLoop.main.add(t, forMode: .eventTracking)
            RunLoop.main.add(t, forMode: .common)
        }
        let t0 = CACurrentMediaTime()
        menu.popUp(positioning: nil, at: viewPoint, in: webView)
        let held = (CACurrentMediaTime() - t0) * 1000
        _ = target
        return ["chosen": chosen ?? NSNull(), "autoPicked": autoPicked, "mainThreadHeldMs": held]
    }

    /// Starts an AppKit file drag using the mouse event the web view last saw.
    func startFileDrag(in webView: ShellWebView, files: [URL], completion: @escaping ([String: Any]) -> Void) {
        guard let event = webView.lastMouseDragged ?? webView.lastMouseDown ?? NSApp.currentEvent else {
            completion(["ok": false, "error": "no mouse event"]); return
        }
        let files = files.map(\.absoluteURL).filter { FileManager.default.fileExists(atPath: $0.path) }
        guard !files.isEmpty else { completion(["ok": false, "error": "no files"]); return }
        let start = webView.convert(event.locationInWindow, from: nil)
        let items: [NSDraggingItem] = files.enumerated().map { i, url in
            let item = NSDraggingItem(pasteboardWriter: url as NSURL)
            let icon = NSWorkspace.shared.icon(forFile: url.path)
            icon.size = NSSize(width: 64, height: 64)
            item.setDraggingFrame(NSRect(x: start.x - 32 + CGFloat(i * 6), y: start.y - 32 - CGFloat(i * 6), width: 64, height: 64), contents: icon)
            return item
        }
        events.removeAll()
        dragEnded = { op in completion(["ok": true, "operation": op.rawValue, "events": NativeIslands.shared.events]) }
        let session = webView.beginDraggingSession(with: items, event: event, source: webView)
        session.animatesToStartingPositionsOnCancelOrFail = true
        session.draggingFormation = .pile
        events.append("sessionStarted(eventType=\(event.type.rawValue))")
    }

    func sampleColor(completion: @escaping ([String: Any]) -> Void) {
        NSColorSampler().show { color in
            guard let c = color?.usingColorSpace(.sRGB) else { completion(["cancelled": true]); return }
            completion(["cancelled": false, "r": c.redComponent, "g": c.greenComponent, "b": c.blueComponent, "a": c.alphaComponent])
        }
    }

    func quickLook(in webView: ShellWebView, files: [URL]) -> [String: Any] {
        webView.quickLookURLs = files
        webView.window?.makeFirstResponder(webView)
        guard let panel = QLPreviewPanel.shared() else { return ["ok": false] }
        panel.updateController()
        panel.reloadData()
        panel.makeKeyAndOrderFront(nil)
        return ["ok": true]
    }
}
