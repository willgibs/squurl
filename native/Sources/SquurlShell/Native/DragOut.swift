import AppKit
import Darwin
import UniformTypeIdentifiers

extension ShellPayload {
    /// `shell.beginFileDrag`: saves dragged out of the window (BRIDGE.md).
    struct DragOut: Decodable {
        struct Item: Decodable {
            var id: String
            var variant: String
            var fileName: String?
            var title: String?
            var ref: MediaRef { MediaRef(id: id, variant: variant) }
        }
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
        var items: [Item]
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

/// The copies a drag out hands to other apps: each original cloned (APFS `clonefile`, no space
/// used) into a private folder of this process, under the save's own name. Removed at quit with
/// the pasted files, since they live inside that folder.
@MainActor
final class DragOutFiles {
    let root: URL

    init(root: URL) { self.root = root }

    /// Inside this process's pasted-files folder, which is removed at quit and swept at launch.
    static func defaultRoot() -> URL {
        FileIntake.defaultTemporaryRoot().appending(
            path: "dragged-out", directoryHint: .isDirectory)
    }

    /// Each file under its name, in one new folder for this drag; a file that cannot be cloned
    /// (a library not on APFS) goes as it is stored, never as a slow whole copy.
    func copies(_ files: [(stored: URL, fileName: String?, title: String?)]) -> [URL] {
        let folder = root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        let made =
            (try? FileManager.default.createDirectory(
                at: folder, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])) != nil
        var taken = Set<String>()
        return files.map { file in
            let name = Self.unique(
                Self.name(fileName: file.fileName, title: file.title, stored: file.stored), &taken)
            let copy = folder.appending(path: name, directoryHint: .notDirectory)
            guard made,
                clonefile(
                    file.stored.path(percentEncoded: false), copy.path(percentEncoded: false), 0)
                    == 0
            else { return file.stored }
            return copy
        }
    }

    /// Removes every copy (quit).
    func removeAll() { try? FileManager.default.removeItem(at: root) }

    /// The save's file name without its own extension, else its title, then the stored file's
    /// extension (never the page's); else the stored name. Both names are the page's text, so
    /// neither is trusted: `clean` leaves a single component that cannot leave the drag's folder.
    static func name(fileName: String?, title: String?, stored: URL) -> String {
        let ext = stored.pathExtension
        if let name = clean(fileName ?? "") {
            let stem = (name as NSString).deletingPathExtension
                .trimmingCharacters(in: .whitespacesAndNewlines)
            return named(stem.isEmpty ? name : stem, ext)
        }
        if let base = clean(title ?? "") { return named(base, ext) }
        return stored.lastPathComponent
    }

    /// The base cut so that it and the extension fit in 255 bytes.
    private static func named(_ base: String, _ ext: String) -> String {
        guard !ext.isEmpty else { return cut(base) }
        var base = base
        while base.utf8.count + ext.utf8.count + 1 > 255, !base.isEmpty { base.removeLast() }
        return "\(base).\(ext)"
    }

    /// Without path separators (`/`, `:`), control characters and leading dots, trimmed, cut to
    /// 255 bytes; nil when nothing is left.
    static func clean(_ text: String) -> String? {
        var kept = String(
            String.UnicodeScalarView(
                text.unicodeScalars.filter { scalar in
                    scalar != "/" && scalar != ":"
                        && !CharacterSet.controlCharacters.contains(scalar)
                })
        ).trimmingCharacters(in: .whitespacesAndNewlines)
        while kept.first == "." {
            kept = String(kept.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return kept.isEmpty ? nil : cut(kept)
    }

    /// At most 255 UTF-8 bytes, whole characters, keeping a short extension.
    static func cut(_ name: String, limit: Int = 255) -> String {
        guard name.utf8.count > limit else { return name }
        let ext = (name as NSString).pathExtension
        let tail = ext.isEmpty || ext.utf8.count > 16 ? "" : ".\(ext)"
        var base = tail.isEmpty ? name : String(name.dropLast(tail.count))
        while base.utf8.count + tail.utf8.count > limit { base.removeLast() }
        return base + tail
    }

    /// " 2", " 3" before the extension for a name already taken in this drag (case folded, as
    /// the file system compares names).
    static func unique(_ name: String, _ taken: inout Set<String>) -> String {
        let ext = (name as NSString).pathExtension
        let base = ext.isEmpty ? name : String(name.dropLast(ext.count + 1))
        var candidate = name
        var n = 1
        while taken.contains(candidate.lowercased()) {
            n += 1
            candidate = cut(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
        }
        taken.insert(candidate.lowercased())
        return candidate
    }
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
