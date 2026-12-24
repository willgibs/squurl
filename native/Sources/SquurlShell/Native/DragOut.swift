import AppKit
import Darwin
import SquurlStore

extension ShellPayload {
    /// `shell.beginFileDrag`: saves dragged out of the window (BRIDGE.md).
    struct DragOut: Decodable {
        struct Link: Decodable {
            var url: String
            var title: String?
        }
        struct Grab: Decodable {
            var x: Double
            var y: Double
        }
        /// The entry under the pointer: a list (`items`, `links` or `notes`) and an index into it.
        struct Pressed: Decodable {
            var kind: String
            var index: Int
        }
        var items: [MediaRef]
        var links: [Link]?
        var notes: [String]?
        var grab: Grab?
        var pressed: Pressed?
    }
}

/// One entry of a drag out, by its list and its index there.
enum DragOutEntry: Equatable {
    case item(Int)
    case link(Int)
    case note(Int)

    /// The entries the picture shows, bottom to top: at most three, notes under links under
    /// files, the last of each list higher, and the pressed entry, when given, on top.
    static func shown(items: Int, links: Int, notes: Int, pressed: DragOutEntry?) -> [DragOutEntry]
    {
        var all =
            (0..<notes).map(DragOutEntry.note) + (0..<links).map(DragOutEntry.link)
            + (0..<items).map(DragOutEntry.item)
        if let pressed, let at = all.firstIndex(of: pressed) { all.append(all.remove(at: at)) }
        return Array(all.suffix(3))
    }

    /// The pressed entry of a payload; nil without one, `badRequest` when it names no entry.
    static func pressed(_ request: ShellPayload.DragOut) throws -> DragOutEntry? {
        guard let p = request.pressed else { return nil }
        let entry: DragOutEntry?
        let count: Int
        switch p.kind {
        case "items": (entry, count) = (.item(p.index), request.items.count)
        case "links": (entry, count) = (.link(p.index), request.links?.count ?? 0)
        case "notes": (entry, count) = (.note(p.index), request.notes?.count ?? 0)
        default: (entry, count) = (nil, 0)
        }
        guard let entry, (0..<count).contains(p.index) else {
            throw BridgeError.badRequest("pressed names no entry of the drag")
        }
        return entry
    }
}

/// The AppKit side of a drag out: the mouse event it begins from and the session itself. Tests
/// put a stand-in in its place, so no test, story, smoke run or probe ever begins a session.
@MainActor
protocol DragOutSource: AnyObject {
    /// The latest mouse-down or mouse-dragged event of the view, if it is recent enough to begin
    /// a drag from; throws when the view has no window.
    func recentEvent(maxAge: TimeInterval) throws -> NSEvent?
    /// The left mouse button is down.
    var buttonHeld: Bool { get }
    /// The view's appearance now: the drag picture follows it.
    var appearance: NSAppearance { get }
    /// The event's point in the view's coordinates, and whether they run downward.
    func viewPoint(_ event: NSEvent) -> CGPoint
    var isFlipped: Bool { get }
    /// Begins the session; resolves with its operation once it ends.
    func begin(_ items: [NSDraggingItem], event: NSEvent) async -> NSDragOperation
}

/// The web view as the drag's source.
@MainActor
final class WebViewDragSource: DragOutSource {
    private weak var webView: ShellWebView?

    init(_ webView: ShellWebView) { self.webView = webView }

    private func view() throws -> ShellWebView {
        guard let webView, webView.window != nil else {
            throw BridgeError.unavailable("the interface has no window")
        }
        return webView
    }

    func recentEvent(maxAge: TimeInterval) throws -> NSEvent? {
        let webView = try view()
        guard let event = webView.lastMouseDragged ?? webView.lastMouseDown,
            ProcessInfo.processInfo.systemUptime - event.timestamp < maxAge
        else { return nil }
        return event
    }

    var buttonHeld: Bool { NSEvent.pressedMouseButtons & 1 == 1 }
    var appearance: NSAppearance { webView?.effectiveAppearance ?? NSAppearance.currentDrawing() }
    var isFlipped: Bool { webView?.isFlipped ?? false }

    func viewPoint(_ event: NSEvent) -> CGPoint {
        webView?.convert(event.locationInWindow, from: nil) ?? .zero
    }

    func begin(_ items: [NSDraggingItem], event: NSEvent) async -> NSDragOperation {
        guard let webView else { return [] }
        return await withCheckedContinuation { continuation in
            webView.dragEnded = { continuation.resume(returning: $0) }
            let session = webView.beginDraggingSession(with: items, event: event, source: webView)
            session.animatesToStartingPositionsOnCancelOrFail = true
            // Each item keeps the frame it was given: the first carries the whole stack's picture.
            session.draggingFormation = .none
        }
    }
}

/// The files Squurl hands to other apps, by a drag, a copy or the share sheet: each original cloned
/// (APFS `clonefile`, no space used) into a private folder of this process, under the name its item
/// has in Squurl. Nothing in the library is renamed for it. Removed at quit with the pasted files,
/// since they live inside that folder.
@MainActor
final class DragOutFiles {
    let root: URL

    init(root: URL) { self.root = root }

    /// Inside this process's pasted-files folder, which is removed at quit and swept at launch.
    static func defaultRoot() -> URL {
        FileIntake.defaultTemporaryRoot().appending(
            path: "dragged-out", directoryHint: .isDirectory)
    }

    /// Each file under its item's name, in one new folder; a file that cannot be cloned (a library
    /// not on APFS) goes as it is stored, never as a slow whole copy.
    func copies(_ files: [(stored: URL, item: OriginalNames?)]) -> [URL] {
        let folder = root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        let made =
            (try? FileManager.default.createDirectory(
                at: folder, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])) != nil
        guard made else { return files.map(\.stored) }
        var taken = OutgoingName.Taken()
        return files.map { file in
            let name = OutgoingName(file.item, stored: file.stored)
            while true {
                let copy = folder.appending(path: taken.next(name), directoryHint: .notDirectory)
                let result = clonefile(
                    file.stored.path(percentEncoded: false), copy.path(percentEncoded: false), 0)
                let error = errno
                if result == 0 { return copy }
                // The file system can take for one name what are two here ("ß" and "ss").
                guard error == EEXIST else { return file.stored }
            }
        }
    }

    /// Removes every copy (quit).
    func removeAll() { try? FileManager.default.removeItem(at: root) }
}

/// What the pasteboard carries for each save: a file as its URL, a link as its address with its
/// title (`public.url-name`, as browsers write a dragged link), a note as its text.
enum DragOutWriter {
    static let urlName = NSPasteboard.PasteboardType("public.url-name")

    static func link(_ url: URL, title: String?) -> NSPasteboardWriting {
        let item = NSPasteboardItem()
        item.setString(url.absoluteString, forType: .URL)
        if let title, !title.isEmpty { item.setString(title, forType: urlName) }
        return item
    }
}
