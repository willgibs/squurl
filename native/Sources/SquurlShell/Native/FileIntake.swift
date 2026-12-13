import AppKit
import OSLog
import UniformTypeIdentifiers

/// Files coming in: the page adds them with `items.add` file inputs (the app session may add by
/// path), so nothing large is read into JavaScript. The shell only says which paths the person
/// dropped, chose or pasted; it never adds anything itself.
///
/// - `shell.takeDrop`: the files of the drop that just reached the page, once.
/// - `shell.chooseFiles`: the open panel, as a sheet; the chosen files.
/// - `shell.pasteFiles`: the files on the general pasteboard, or pasted image data written to a
///   temporary file, which `shell.releasePasted` removes once the add is done.
///
/// Files the system gives the app (the Dock icon, Open With, the Services item) take the same
/// path through `OpenedFiles` and `shell.takeOpened`.
@MainActor
final class FileIntake {
    /// A drop older than this is not the one the page is asking about.
    static let dropMaxAge: TimeInterval = 10
    /// Most paths one call returns (the page splits adds into requests of 200 inputs).
    static let maxFiles = 10_000
    /// Pasted data larger than this is refused rather than written out.
    static let maxPastedBytes = 512 * 1024 * 1024

    private weak var webView: ShellWebView?
    private let pasted: PastedFiles
    private var panelOpen = false
    /// The general pasteboard; tests use a private one.
    var pasteboard = NSPasteboard.general
    private let log = Logger(subsystem: "com.squurl.app", category: "intake")

    init(webView: ShellWebView, temporaryRoot: URL) {
        self.webView = webView
        pasted = PastedFiles.at(temporaryRoot)
    }

    /// Where every running copy keeps its pasted data, one folder per process, inside the user's
    /// private temporary folder.
    nonisolated static func pastedParent() -> URL {
        FileManager.default.temporaryDirectory.appending(
            path: "com.squurl.app.pasted", directoryHint: .isDirectory)
    }

    /// This process's folder for pasted data; removed at quit. Per process, so a second copy of
    /// the app (or the smoke check) never removes a file another copy is still adding.
    static func defaultTemporaryRoot(
        parent: URL = pastedParent(), pid: Int32 = ProcessInfo.processInfo.processIdentifier
    ) -> URL {
        parent.appending(path: "\(pid)", directoryHint: .isDirectory)
    }

    /// Removes the folders of copies that are no longer running (a crash, a forced quit), and
    /// anything else in `parent` that is not a running process's folder. Run at launch.
    static func removeStale(
        in parent: URL = pastedParent(), isRunning: (Int32) -> Bool = FileIntake.isRunning
    ) {
        let names =
            (try? FileManager.default.contentsOfDirectory(
                atPath: parent.path(percentEncoded: false)))
            ?? []
        for name in names {
            if let pid = Int32(name), pid > 0, isRunning(pid) { continue }
            try? FileManager.default.removeItem(at: parent.appending(path: name))
        }
    }

    nonisolated static func isRunning(_ pid: Int32) -> Bool {
        kill(pid, 0) == 0 || errno == EPERM
    }

    func register(on bridge: ShellBridge) {
        bridge.register("shell.takeDrop") { [weak self] _ in self?.takeDrop() ?? Self.paths([]) }
        bridge.register("shell.chooseFiles") { [weak self] _ in
            try await self?.chooseFiles() ?? Self.paths([])
        }
        bridge.register("shell.chooseFolder") { [weak self] _ in
            try await self?.chooseFolder() ?? Self.folder(nil)
        }
        bridge.register("shell.pasteFiles") { [weak self] _ in
            try self?.pasteFiles() ?? Self.paths([])
        }
        bridge.register("shell.releasePasted") { [weak self] payload in
            try self?.releasePasted(payload)
            return "null"
        }
    }

    static func paths(_ files: [URL], release: String? = nil) -> String {
        var reply: [String: Any] = [
            "paths": files.prefix(maxFiles).map { $0.path(percentEncoded: false) }
        ]
        reply["release"] = release ?? NSNull()
        return ShellPayload.encode(reply)
    }

    // MARK: shell.takeDrop

    func takeDrop() -> String {
        guard let webView, let drop = webView.lastDrop else { return Self.paths([]) }
        webView.lastDrop = nil
        let age = ProcessInfo.processInfo.systemUptime - drop.uptime
        return Self.paths(age <= Self.dropMaxAge ? drop.files : [])
    }

    // MARK: shell.chooseFiles

    func chooseFiles() async throws -> String {
        guard let window = webView?.window else {
            throw BridgeError.unavailable("the interface has no window")
        }
        guard !panelOpen, window.attachedSheet == nil else {
            throw BridgeError.busy("a panel is already open")
        }
        panelOpen = true
        defer { panelOpen = false }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowedContentTypes = [.image, .movie]
        panel.prompt = "Add"
        let response = await panel.beginSheetModal(for: window)
        return Self.paths(response == .OK ? panel.urls : [])
    }

    // MARK: shell.chooseFolder

    /// The open panel for one folder, as a sheet (Settings → Capture's "Add Folder…" and
    /// "Locate…"): `{path}`, null when canceled. The page then asks the core to watch it.
    func chooseFolder() async throws -> String {
        guard let window = webView?.window else {
            throw BridgeError.unavailable("the interface has no window")
        }
        guard !panelOpen, window.attachedSheet == nil else {
            throw BridgeError.busy("a panel is already open")
        }
        panelOpen = true
        defer { panelOpen = false }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        let response = await panel.beginSheetModal(for: window)
        return Self.folder(response == .OK ? panel.url : nil)
    }

    static func folder(_ url: URL?) -> String {
        let path: Any = url.map { $0.path(percentEncoded: false) } ?? NSNull()
        return ShellPayload.encode(["path": path])
    }

    // MARK: shell.pasteFiles

    func pasteFiles() throws -> String {
        switch PasteboardContent.read(pasteboard) {
        case .files(let files): return Self.paths(files)
        case .picture(let data, let ext):
            let (file, token) = try pasted.keep(data, ext: ext)
            return Self.paths([file], release: token)
        case .nothing: return Self.paths([])
        }
    }

    // MARK: shell.releasePasted

    struct Release: Decodable { var release: String }

    /// Removes a pasted file by its token. Unknown tokens are ignored; a path is never accepted.
    func releasePasted(_ payload: String) throws {
        pasted.release(try ShellPayload.decode(Release.self, payload).release)
    }

    /// Removes every pasted file of this process, released or not (launch and quit).
    func removeAllPasted() { pasted.removeAll() }
}

/// What a pasteboard holds for the intake: its files, or else picture data with no file (a
/// screenshot copied to the clipboard, an image copied from a browser). Text gives nothing.
enum PasteboardContent {
    case files([URL])
    case picture(Data, ext: String)
    case nothing

    static func read(_ board: NSPasteboard) -> Self {
        if let files = board.readObjects(
            forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
            !files.isEmpty
        {
            return .files(files)
        }
        let candidates: [(NSPasteboard.PasteboardType, String)] = [
            (.png, "png"), (NSPasteboard.PasteboardType(UTType.jpeg.identifier), "jpg"),
            (.tiff, "tiff"),
        ]
        for (type, ext) in candidates {
            if let data = board.data(forType: type) { return .picture(data, ext: ext) }
        }
        return .nothing
    }
}

/// Picture data kept in a temporary file the core copies from, until `shell.releasePasted` says
/// the add is done. One store per folder, so a file is released whichever way it came in (a
/// paste or the Services item).
@MainActor
final class PastedFiles {
    private static var stores: [URL: PastedFiles] = [:]

    static func at(_ root: URL) -> PastedFiles {
        if let store = stores[root] { return store }
        let store = PastedFiles(root: root)
        stores[root] = store
        return store
    }

    let root: URL
    private var files: [String: URL] = [:]

    private init(root: URL) { self.root = root }

    /// Writes `data` to a new private folder; answers the file and the token that releases it.
    func keep(_ data: Data, ext: String) throws -> (file: URL, token: String) {
        guard data.count <= FileIntake.maxPastedBytes else {
            throw BridgeError.failed("the pasted image is too large")
        }
        let token = UUID().uuidString
        let folder = root.appending(path: token, directoryHint: .isDirectory)
        do {
            try FileManager.default.createDirectory(
                at: folder, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
            let file = folder.appending(path: "Pasted image.\(ext)")
            try data.write(to: file, options: [.withoutOverwriting])
            files[token] = file
            return (file, token)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw BridgeError.failed(
                "could not keep the pasted image: \(error.localizedDescription)")
        }
    }

    /// Removes a kept file by its token. Unknown tokens are ignored; a path is never accepted.
    func release(_ token: String) {
        guard let file = files.removeValue(forKey: token) else { return }
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }

    /// Removes every kept file, released or not (launch and quit).
    func removeAll() {
        files.removeAll()
        try? FileManager.default.removeItem(at: root)
    }
}
