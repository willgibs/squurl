import AppKit
import OSLog
import Quartz
import SquurlModels
import SquurlStore
import UniformTypeIdentifiers
import WebKit

/// Payload shapes for the `shell.*` commands. BRIDGE.md documents them for the page.
enum ShellPayload {
    struct MenuItem: Decodable {
        var id: String?
        var title: String?
        var enabled: Bool?
        var checked: Bool?
        var separator: Bool?
        var items: [MenuItem]?
    }
    struct ContextMenu: Decodable {
        var x: Double
        var y: Double
        var items: [MenuItem]
    }
    struct Items: Decodable {
        var items: [MediaRef]
        var index: Int?
    }
    struct Share: Decodable {
        var items: [MediaRef]?
        var urls: [String]?
        var text: String?
        var x: Double
        var y: Double
    }

    static func decode<T: Decodable>(_ type: T.Type, _ payload: String) throws -> T {
        if let refusal = JSONGuard.check(payload) {
            throw BridgeError.badRequest("the payload \(refusal)")
        }
        do {
            return try JSONDecoder().decode(type, from: Data(payload.utf8))
        } catch {
            throw BridgeError.badRequest("payload does not match \(type): \(error)")
        }
    }

    static func encode(_ object: Any) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: object) else { return "null" }
        return String(decoding: data, as: UTF8.self)
    }
}

/// The native pieces the page drives: context menu, file drag-out, Quick Look, colour sampler
/// and share sheet. Each guards against the failure modes the spike found.
@MainActor
final class NativeCommands {
    static let maxMenuItems = 200
    /// Most items one drag, Quick Look or share may name; each one is a resolver lookup.
    static let maxItems = 500
    /// A file drag must start from a mouse event this recent, with the button still down.
    static let dragEventMaxAge: TimeInterval = 2

    private weak var webView: ShellWebView?
    let resolver: any MediaResolver
    /// Opening an address, copying and showing a file in Finder; a fake in every test and the
    /// smoke run.
    var effects: any HostEffects
    /// The core, asked for its own list of watched folders by `shell.revealFolder`; nil (tests,
    /// the sample library's host) leaves that command unavailable.
    var core: BridgeCommandHandler?
    /// The app `shell.revealApp` shows; a made-up one in tests.
    var appBundle = Bundle.main.bundleURL
    /// What `shell.setAppearance` does: the whole app's appearance; a stand-in in tests.
    var applyAppearance: @MainActor (AppAppearance) -> Void = { $0.applyToApp() }
    /// Where `shell.setAppearance` keeps the value it last accepted for the next launch
    /// (`AppearanceMemory`); nil keeps none.
    var appearanceFile: URL?
    /// The notices file `shell.licenses` reads: the app's own Resources; a temporary folder's in
    /// tests.
    var licensesFile: URL? = Bundle.main.url(
        forResource: "THIRD-PARTY-NOTICES", withExtension: "json")
    private let log = Logger(subsystem: "com.squurl.app", category: "native")

    private var menuOpen = false
    private var dragActive = false
    /// Where a drag out begins; a stand-in in every test, so none begins a session.
    var dragSource: (any DragOutSource)?
    /// The named copies that a drag, a copy or the share sheet hands over.
    var dragFiles = DragOutFiles(root: DragOutFiles.defaultRoot())
    /// The picture of a board that is on its way out.
    var boardPictures = BoardPictureDesk(root: DragOutFiles.defaultRoot())
    var boardPDFs = BoardPDFDesk(root: DragOutFiles.defaultRoot())
    var boardMovies = BoardMovieDesk(root: DragOutFiles.defaultRoot())
    /// What is lifted out of the picture that is open.
    var lifted = LiftedDesk(root: DragOutFiles.defaultRoot())
    /// The picture the page drew itself and gave.
    var keptPictures = KeptPictureDesk(root: DragOutFiles.defaultRoot())
    /// The file of a collection that is dragged or shared.
    var collectionFiles = CollectionFileDesk(root: DragOutFiles.defaultRoot())
    /// Asks where a picture is to be saved; a stand-in in every test.
    var askWhere: @MainActor (String, NSWindow?) async throws -> URL? = BoardPictureSheet.ask
    var boardPictureWindow: NSWindow? { webView?.window }
    /// Shows the share picker beside a place in the view; a stand-in in every test.
    var showShareSheet: @MainActor ([Any], NSRect, NSView) -> Void = { items, place, view in
        NSSharingServicePicker(items: items).show(
            relativeTo: place, of: view, preferredEdge: .minY)
    }
    private(set) var isSampling = false
    /// Called once the colour sampler has closed, so a deferred quit can go ahead.
    var onSamplingEnded: (() -> Void)?

    init(webView: ShellWebView, resolver: any MediaResolver, effects: any HostEffects) {
        self.webView = webView
        self.resolver = resolver
        self.effects = effects
        dragSource = WebViewDragSource(webView)
    }

    func register(on bridge: ShellBridge) {
        bridge.register("shell.contextMenu") { [weak self] in try self?.contextMenu($0) ?? "null" }
        bridge.register("shell.beginFileDrag") { [weak self] in
            try await self?.beginFileDrag($0) ?? "null"
        }
        bridge.register("shell.quickLook") { [weak self] in try await self?.quickLook($0) ?? "null"
        }
        bridge.register("shell.sampleColor") { [weak self] _ in
            try await self?.sampleColor() ?? "null"
        }
        bridge.register("shell.share") { [weak self] in try await self?.share($0) ?? "null" }
        registerHostCommands(on: bridge)
        registerBoardPicture(on: bridge)
        registerLifted(on: bridge)
        registerKeptPicture(on: bridge)
        registerCollectionFile(on: bridge)
    }

    func requireWebView() throws -> ShellWebView {
        guard let webView, webView.window != nil else {
            throw BridgeError.unavailable("the interface has no window")
        }
        return webView
    }

    // MARK: shell.contextMenu

    /// Pops a real NSMenu at a page point and replies with the chosen id, or null if dismissed.
    /// `popUp` runs a nested tracking loop, so only one menu can be open at a time.
    func contextMenu(_ payload: String) throws -> String {
        let request = try ShellPayload.decode(ShellPayload.ContextMenu.self, payload)
        let webView = try requireWebView()
        guard !menuOpen else { throw BridgeError.busy("a menu is already open") }
        guard request.x.isFinite, request.y.isFinite else {
            throw BridgeError.badRequest("x and y must be finite")
        }
        var count = 0
        final class Picker: NSObject {
            var chosen: String?
            @objc func pick(_ sender: NSMenuItem) { chosen = sender.representedObject as? String }
        }
        let picker = Picker()
        func build(_ items: [ShellPayload.MenuItem], depth: Int) throws -> NSMenu {
            guard depth <= 4 else { throw BridgeError.badRequest("menus nest at most 4 deep") }
            let menu = NSMenu()
            menu.autoenablesItems = false
            for item in items {
                count += 1
                guard count <= Self.maxMenuItems else {
                    throw BridgeError.badRequest("at most \(Self.maxMenuItems) menu items")
                }
                if item.separator == true {
                    menu.addItem(.separator())
                    continue
                }
                let entry = NSMenuItem(
                    title: item.title ?? "", action: #selector(Picker.pick(_:)), keyEquivalent: "")
                entry.target = picker
                entry.representedObject = item.id
                entry.isEnabled = item.enabled ?? true
                entry.state = item.checked == true ? .on : .off
                if let children = item.items, !children.isEmpty {
                    entry.action = nil
                    entry.submenu = try build(children, depth: depth + 1)
                }
                menu.addItem(entry)
            }
            return menu
        }
        let menu = try build(request.items, depth: 0)
        let point = webView.viewPoint(fromPage: CGPoint(x: request.x, y: request.y))
        menuOpen = true
        defer { menuOpen = false }
        menu.popUp(positioning: nil, at: point, in: webView)
        return ShellPayload.encode(["id": picker.chosen.map { $0 as Any } ?? NSNull()])
    }

    // MARK: shell.beginFileDrag

    /// Hands saves dragged out of the window to the system (BRIDGE.md): files as clones of their
    /// originals under the saves' titles, links as addresses, notes as text, under a picture drawn
    /// as the page's stack. Begins from the mouse event the web view last saw, with the button
    /// still down; replies when the session ends with the operation, `copy` or `none`.
    func beginFileDrag(_ payload: String) async throws -> String {
        let request = try ShellPayload.decode(ShellPayload.DragOut.self, payload)
        let links = request.links ?? []
        let notes = request.notes ?? []
        let count = request.items.count + links.count + notes.count
        guard (1...Self.maxItems).contains(count) else {
            throw BridgeError.badRequest("drag 1 to \(Self.maxItems) items")
        }
        let addresses = try links.map { try HostInput.address($0.url) }
        guard notes.allSatisfy({ $0.utf16.count <= HostInput.maxText }) else {
            throw BridgeError.badRequest("a note is at most \(HostInput.maxText) characters")
        }
        let shown = DragOutEntry.shown(
            items: request.items.count, links: links.count, notes: notes.count,
            pressed: try DragOutEntry.pressed(request))
        return try await dragOut {
            let stored = try await resolveFiles(request.items)
            let files = await named(request.items, stored)
            // A link or a note shows the system's icon for its type; a file its thumbnail, else its icon.
            var pieces: [DragPicture.Piece] = []
            for entry in shown {
                switch entry {
                case .note:
                    pieces.append(DragPicture.Piece(icon: NSWorkspace.shared.icon(for: .plainText)))
                case .link:
                    pieces.append(
                        DragPicture.Piece(icon: NSWorkspace.shared.icon(for: .internetLocation)))
                case .item(let i):
                    let thumb = await resolver.resolve(
                        MediaRef(id: request.items[i].id, variant: "thumb768"))
                    let picture = thumb.flatMap { $0.isFileURL ? NSImage(contentsOf: $0) : nil }
                    pieces.append(
                        DragPicture.Piece(
                            thumbnail: picture,
                            icon: picture == nil
                                ? NSWorkspace.shared.icon(
                                    forFile: stored[i].path(percentEncoded: false))
                                : nil))
                }
            }
            return Dragged(
                writers: {
                    self.dragFiles.copies(files).map { $0 as NSURL }
                        + zip(addresses, links).map { DragOutWriter.link($0, title: $1.title) }
                        + notes.map { $0 as NSString }
                },
                pieces: pieces, count: count, grab: request.grab)
        }
    }

    /// What a drag out hands over, and what is held of it.
    struct Dragged {
        /// Asked for once the drag is sure to begin: this is where files are copied.
        var writers: () -> [any NSPasteboardWriting]
        var pieces: [DragPicture.Piece]
        var count: Int
        var grab: ShellPayload.DragOut.Grab?
    }

    /// Begins the system's drag with what `ready` makes ready, and answers once it has ended.
    func dragOut(_ ready: () async throws -> Dragged) async throws -> String {
        guard let source = dragSource else {
            throw BridgeError.unavailable("the interface has no window")
        }
        guard !dragActive else { throw BridgeError.busy("a drag is already in progress") }
        guard var event = try source.recentEvent(maxAge: Self.dragEventMaxAge), source.buttonHeld
        else { throw BridgeError.unavailable("a drag needs the mouse button held down") }
        // Claim the drag before the first await: a second request arriving while files resolve
        // would otherwise pass the busy check too and leave the first request's promise unsettled.
        dragActive = true
        defer { dragActive = false }
        let held = try await ready()
        // The button came up meanwhile: there is nothing to begin from.
        guard source.buttonHeld else { return ShellPayload.encode(["operation": "none"]) }
        // From where the pointer is now, if it went on while the files were made ready.
        event = try source.recentEvent(maxAge: Self.dragEventMaxAge) ?? event

        let dark = source.appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let grab = CGPoint(x: held.grab?.x ?? 0.5, y: held.grab?.y ?? 0.5)
        let drawn = DragPicture.draw(
            held.pieces, count: held.count, grab: grab, dark: dark, zoom: source.zoom)
        let at = source.viewPoint(event)
        let size = drawn.image.size
        let frame = NSRect(
            x: at.x + drawn.origin.x,
            y: source.isFlipped ? at.y + drawn.origin.y : at.y - drawn.origin.y - size.height,
            width: size.width, height: size.height)
        let items = held.writers().enumerated().map { index, writer -> NSDraggingItem in
            let item = NSDraggingItem(pasteboardWriter: writer)
            // The first item carries the whole stack; the others draw nothing of their own.
            if index == 0 {
                item.setDraggingFrame(frame, contents: drawn.image)
            } else {
                item.setDraggingFrame(NSRect(x: at.x, y: at.y, width: 1, height: 1), contents: nil)
            }
            return item
        }
        let operation = await source.begin(items, event: event)
        return ShellPayload.encode(["operation": operation.isEmpty ? "none" : "copy"])
    }

    // MARK: shell.quickLook

    /// Shows the Quick Look panel for items; an empty list closes it.
    func quickLook(_ payload: String) async throws -> String {
        let request = try ShellPayload.decode(ShellPayload.Items.self, payload)
        guard let panel = QLPreviewPanel.shared() else {
            throw BridgeError.unavailable("Quick Look is not available")
        }
        if request.items.isEmpty {
            if QLPreviewPanel.sharedPreviewPanelExists(), panel.isVisible { panel.orderOut(nil) }
            return ShellPayload.encode(["shown": false])
        }
        let (files, index) = await Self.forQuickLook(
            try await resolveFiles(request.items), index: request.index ?? 0)
        guard !files.isEmpty else {
            if QLPreviewPanel.sharedPreviewPanelExists(), panel.isVisible { panel.orderOut(nil) }
            return ShellPayload.encode(["shown": false])
        }
        let webView = try requireWebView()
        webView.quickLookURLs = files
        webView.quickLookIndex = index
        webView.window?.makeFirstResponder(webView)
        panel.updateController()
        panel.reloadData()
        panel.currentPreviewItemIndex = webView.quickLookIndex
        panel.makeKeyAndOrderFront(nil)
        return ShellPayload.encode(["shown": true])
    }

    /// The files that Quick Look is given: its panel has a button that opens the file it shows, so
    /// one that is not opened from here (`FileToOpen`), or could not be looked at, is left out. With
    /// the place the one at `index` has then, or the one after it.
    static func forQuickLook(_ files: [URL], index: Int) async -> (files: [URL], index: Int) {
        var kept: [URL] = []
        var place = 0
        for (at, file) in files.enumerated() {
            if at == index { place = kept.count }
            if await FileToOpen.wouldOpen(file) == true { kept.append(file) }
        }
        return (kept, max(0, min(place, kept.count - 1)))
    }

    /// The page reloaded or navigated: the old page's Quick Look items are no longer its own.
    func pageDidReload() {
        guard let webView else { return }
        if QLPreviewPanel.sharedPreviewPanelExists(), let panel = QLPreviewPanel.shared(),
            panel.isVisible, (panel.dataSource as AnyObject?) === webView
        {
            panel.orderOut(nil)
        }
        webView.quickLookURLs = []
        webView.quickLookIndex = 0
    }

    // MARK: shell.sampleColor

    /// Runs the system colour sampler. Its loupe lives in a system XPC service that stays on
    /// screen if the app quits mid-sample, so the host defers quitting while `isSampling`.
    func sampleColor() async throws -> String {
        guard !isSampling else { throw BridgeError.busy("the colour sampler is already open") }
        isSampling = true
        let color: NSColor? = await withCheckedContinuation { continuation in
            NSColorSampler().show { continuation.resume(returning: $0) }
        }
        isSampling = false
        onSamplingEnded?()
        guard let srgb = color?.usingColorSpace(.sRGB) else {
            return ShellPayload.encode(["cancelled": true])
        }
        let r = srgb.redComponent
        let g = srgb.greenComponent
        let b = srgb.blueComponent
        let byte = { (v: CGFloat) in Int((min(max(v, 0), 1) * 255).rounded()) }
        return ShellPayload.encode([
            "cancelled": false, "r": r, "g": g, "b": b, "a": srgb.alphaComponent,
            "hex": String(format: "#%02x%02x%02x", byte(r), byte(g), byte(b)),
        ])
    }

    // MARK: shell.share

    /// Shows the share picker next to a page point. Replies once it is on screen.
    func share(_ payload: String) async throws -> String {
        let request = try ShellPayload.decode(ShellPayload.Share.self, payload)
        var objects: [Any] = []
        if let items = request.items, !items.isEmpty {
            let files = await named(items, try await resolveFiles(items))
            objects += dragFiles.copies(files).map { $0 as NSURL }
        }
        for string in request.urls ?? [] {
            guard let url = URL(string: string), ["http", "https"].contains(url.scheme ?? "") else {
                throw BridgeError.badRequest("only http and https links can be shared")
            }
            objects.append(url as NSURL)
        }
        if let text = request.text, !text.isEmpty { objects.append(text as NSString) }
        guard !objects.isEmpty else { throw BridgeError.badRequest("nothing to share") }
        try showShare(objects, x: request.x, y: request.y)
        return ShellPayload.encode(["shown": true])
    }

    /// The share picker for `objects`, beside a point of the page.
    func showShare(_ objects: [Any], x: Double, y: Double) throws {
        guard x.isFinite, y.isFinite else {
            throw BridgeError.badRequest("x and y must be finite")
        }
        let webView = try requireWebView()
        let point = webView.viewPoint(fromPage: CGPoint(x: x, y: y))
        showShareSheet(objects, NSRect(x: point.x, y: point.y, width: 1, height: 1), webView)
    }

    // MARK: Helpers

    /// The files `refs` were found at, each with what its item is called.
    func named(_ refs: [MediaRef], _ stored: [URL]) async -> [(stored: URL, item: OriginalNames?)] {
        let names = await resolver.names(of: refs.map(\.id))
        return zip(refs, stored).map { ref, file in
            var item = names[ref.id]
            // What the original is, a preview of it is not.
            if ref.variant != "original" { item?.mime = nil }
            return (file, item)
        }
    }

    private func resolveFiles(_ refs: [MediaRef]) async throws -> [URL] {
        guard refs.count <= Self.maxItems else {
            throw BridgeError.badRequest("at most \(Self.maxItems) items")
        }
        var files: [URL] = []
        for ref in refs {
            guard ref.isValid, let url = await resolver.stored(ref), url.isFileURL,
                FileManager.default.fileExists(atPath: url.path(percentEncoded: false))
            else { throw BridgeError.badRequest("no file for \(ref.id)/\(ref.variant)") }
            files.append(url.absoluteURL)
        }
        return files
    }
}
