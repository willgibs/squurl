import AppKit
import OSLog
import SquurlIngest
import UniformTypeIdentifiers

/// Files coming in: the page adds them with `items.add` file inputs (the app session may add by
/// path), so nothing large is read into JavaScript. The shell only says which paths the person
/// dropped, chose or pasted; it never adds anything itself.
///
/// - `shell.takeDrop`: what the drop that just reached the page carried, once: its files (or a
///   browser's promised files or picture data, kept in a temporary file), the address beside a
///   picture, or the addresses alone (`DropContent`).
/// - `shell.chooseFiles`: the open panel, as a sheet; the chosen files and folders.
/// - `shell.chooseFolders`: the same for folders alone (Bring In a Folder…).
/// - `shell.chooseLibrary`: one Squurl library, while none is open.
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
    nonisolated static let maxFiles = 10_000
    /// Pasted data larger than this is refused rather than written out.
    static let maxPastedBytes = 512 * 1024 * 1024
    /// How long a drop waits for a browser's promised files before it answers with what came.
    static let promiseWait: Duration = .seconds(15)

    private weak var webView: ShellWebView?
    private let pasted: PastedFiles
    /// Runs as the page takes a drop that it is going to ask about: one with a folder in it, or with
    /// a collection saved as a file, which this Squurl does not open. The app the drag came from is still in front, and the
    /// first click on an answer would only bring Squurl forward. Any other drop ends in a toast,
    /// which leaves the person where they are.
    private let onQuestion: @MainActor () -> Void
    private var panelOpen = false
    /// The last drop on the window, being made ready for `shell.takeDrop`.
    private var pendingDrop: (taken: Task<TakenDrop, Never>, uptime: TimeInterval)?
    /// The system's uptime; tests move it.
    var now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// The general pasteboard; tests use a private one.
    var pasteboard = NSPasteboard.general
    private let log = Logger(subsystem: "com.squurl.app", category: "intake")

    init(
        webView: ShellWebView, temporaryRoot: URL, onQuestion: @escaping @MainActor () -> Void
    ) {
        self.webView = webView
        self.onQuestion = onQuestion
        pasted = PastedFiles.at(temporaryRoot)
        webView.dropped = { [weak self] board in self?.received(board) }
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
        bridge.register("shell.takeDrop") { [weak self] _ in
            await self?.takeDrop() ?? Self.paths([])
        }
        bridge.register("shell.chooseFiles") { [weak self] _ in
            try await self?.chooseFiles() ?? Self.paths([])
        }
        bridge.register("shell.chooseFolders") { [weak self] _ in
            try await self?.chooseFiles(foldersOnly: true) ?? Self.paths([])
        }
        bridge.register("shell.chooseFolder") { [weak self] _ in
            try await self?.chooseFolder() ?? Self.folder(nil)
        }
        bridge.register("shell.chooseLibrary") { [weak self] _ in
            try await self?.chooseFolder(library: true) ?? Self.folder(nil)
        }
        bridge.register("shell.pasteFiles") { [weak self] _ in
            try await self?.pasteFiles() ?? Self.paths([])
        }
        bridge.register("shell.releasePasted") { [weak self] payload in
            try self?.releasePasted(payload)
            return "null"
        }
    }

    static func paths(_ files: [URL], release: String? = nil) -> String {
        ShellPayload.encode(reply(files, release: release))
    }

    /// `kinds`: what each of `files` is; folders, and those that the window does not take, are said
    /// beside them.
    nonisolated static func reply(_ files: [URL], release: String?, kinds: [GivenFile] = [])
        -> [String: Any]
    {
        let paths = files.prefix(maxFiles).map { $0.path(percentEncoded: false) }
        var reply: [String: Any] = ["paths": paths, "release": release ?? NSNull()]
        for (key, kind) in [
            ("collections", GivenFile.collection), ("folders", .folder), ("unsupported", .other),
        ] {
            let those = zip(paths, kinds).filter { $0.1 == kind }.map(\.0)
            if !those.isEmpty { reply[key] = those }
        }
        return reply
    }

    /// `paths`, once each file has been looked at. The page has only names, which can be wrong.
    static func answer(_ files: [URL], release: String? = nil) async -> String {
        let kinds = await GivenFile.look(at: Array(files.prefix(maxFiles)))
        return ShellPayload.encode(reply(files, release: release, kinds: kinds))
    }

    // MARK: shell.takeDrop

    /// A drop made ready: its files, the token that releases what was kept for it, and its
    /// addresses (`DropContent`).
    struct TakenDrop {
        var files: [URL] = []
        var release: String?
        var source: DropLink?
        var links: [DropLink] = []
        /// Promised files that did not arrive; in the answer only when above zero.
        var missing = 0
        /// What each of `files` is.
        var kinds: [GivenFile] = []

        var json: String {
            var reply = FileIntake.reply(files, release: release, kinds: kinds)
            reply["source"] = source?.json ?? NSNull()
            reply["links"] = links.map(\.json)
            if missing > 0 { reply["missing"] = missing }
            return ShellPayload.encode(reply)
        }
    }

    /// The drag pasteboard of a drop on the window, before WebKit hands the drop to the page.
    /// Promised files are asked for at once, while the browser still holds them; an earlier drop
    /// the page never took is released.
    func received(_ board: NSPasteboard) {
        discardPendingDrop()
        let content = DropContent.read(board)
        var ready = Kept()
        var waiting: Task<Kept, Never>?
        switch content.body {
        case .nothing: guard !content.links.isEmpty else { return }
        case .files(let files): ready.files = files
        case .promises(let promises): waiting = receive(promises)
        case .picture(let data, let ext):
            if let kept = try? pasted.keep(data, ext: ext) {
                ready = Kept(files: [kept.file], release: kept.token)
            }
        }
        let (source, links, done) = (content.source, content.links, ready)
        let taken = Task { () -> TakenDrop in
            let kept = await waiting?.value ?? done
            return TakenDrop(
                files: kept.files, release: kept.release, source: source, links: links,
                missing: kept.missing)
        }
        pendingDrop = (taken, now())
    }

    /// Files made ready for a drop, and the token that removes what was kept for them.
    struct Kept: Sendable {
        var files: [URL] = []
        var release: String?
        /// Promised files that did not arrive.
        var missing = 0
    }

    /// Asks each promise for its files, into one private folder kept as a paste is; answers what
    /// arrived within `promiseWait`.
    private func receive(_ promises: [NSFilePromiseReceiver]) -> Task<Kept, Never> {
        guard let (folder, token) = try? pasted.folder() else { return Task { Kept() } }
        let expected = promises.reduce(0) { $0 + max(1, $1.fileNames.count) }
        let arrived = AsyncStream<URL?>.makeStream()
        let queue = OperationQueue()
        for promise in promises {
            promise.receivePromisedFiles(atDestination: folder, operationQueue: queue) {
                file, error in
                arrived.continuation.yield(error == nil ? file : nil)
            }
        }
        let wait = Self.promiseWait
        let timer = Task {
            try? await Task.sleep(for: wait)
            arrived.continuation.finish()
        }
        let log = log
        return Task {
            let (files, missing) = await Self.gather(arrived.stream, expected: expected, in: folder)
            timer.cancel()
            if missing > 0 { log.info("a drop’s promised files did not all arrive") }
            return Kept(files: files, release: token, missing: missing)
        }
    }

    /// What the promises answered (a file, or nil for an error), until `expected` answered or
    /// the stream ends (the wait ran out): the files kept, those inside `folder`, and how many
    /// of the expected did not arrive (unanswered, answered with an error, or outside).
    nonisolated static func gather(_ answers: AsyncStream<URL?>, expected: Int, in folder: URL)
        async -> (files: [URL], missing: Int)
    {
        var files: [URL] = []
        var answered = 0
        for await file in answers {
            if let file, inside(file, folder) { files.append(file) }
            answered += 1
            if answered >= expected { break }
        }
        return (files, max(0, expected - files.count))
    }

    /// Whether a received file lies inside the drop's private folder (a promise's name is the
    /// source app's: one that leads elsewhere is not added).
    nonisolated static func inside(_ file: URL, _ folder: URL) -> Bool {
        let root = folder.standardizedFileURL.resolvingSymlinksInPath().pathComponents
        let path = file.standardizedFileURL.resolvingSymlinksInPath().pathComponents
        return path.count > root.count && Array(path.prefix(root.count)) == root
    }

    private func discardPendingDrop() {
        guard let old = pendingDrop else { return }
        pendingDrop = nil
        Task { if let token = await old.taken.value.release { pasted.release(token) } }
    }

    /// What the last drop carried, once, and only within `dropMaxAge` of the drop.
    func takeDrop() async -> String {
        guard let drop = pendingDrop else { return Self.paths([]) }
        pendingDrop = nil
        // The age is the page's ask, not the end of the wait for promised files (up to
        // `promiseWait`, longer than `dropMaxAge`): a slow promise is still answered.
        let fresh = now() - drop.uptime <= Self.dropMaxAge
        var taken = await drop.taken.value
        guard fresh else {
            if let token = taken.release { pasted.release(token) }
            return Self.paths([])
        }
        taken.kinds = await GivenFile.look(at: Array(taken.files.prefix(Self.maxFiles)))
        if taken.kinds.contains(where: { $0 == .collection || $0 == .folder }) { onQuestion() }
        return taken.json
    }

    // MARK: shell.chooseFiles

    /// What the open panel lets a person choose among what it takes for files; folders are always
    /// there. Where Eagle is installed the Mac shows its libraries as files, also when only folders
    /// are asked for.
    static func choosable(foldersOnly: Bool) -> [UTType] {
        let library = UTType(filenameExtension: "library", conformingTo: .package)
        return (foldersOnly ? [] : GivenFile.types) + [library].compactMap(\.self)
    }

    func chooseFiles(foldersOnly: Bool = false) async throws -> String {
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
        panel.canChooseDirectories = true
        panel.canChooseFiles = true
        panel.allowedContentTypes = Self.choosable(foldersOnly: foldersOnly)
        // Nothing comes in yet when a folder is chosen: it is counted, and then asked about.
        panel.prompt = foldersOnly ? "Choose" : "Add"
        let response = await panel.beginSheetModal(for: window)
        return await Self.answer(response == .OK ? panel.urls : [])
    }

    // MARK: shell.chooseFolder

    /// The open panel for one folder, as a sheet (Settings → Capture's "Add Folder…" and
    /// "Locate…"): `{path}`, null when canceled. The page then asks the core to watch it.
    ///
    /// For a `library`, only folders of that kind can be chosen. The system takes the choice for the
    /// person's word that Squurl may use it, so it does not ask about its disk once more.
    func chooseFolder(library: Bool = false) async throws -> String {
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
        if library, let kind = UTType("com.squurl.library") {
            // A library is a package: to the panel it is a file.
            panel.canChooseFiles = true
            panel.canChooseDirectories = false
            panel.allowedContentTypes = [kind]
            panel.message = "Choose a Squurl library."
            panel.prompt = "Open"
        }
        let response = await panel.beginSheetModal(for: window)
        return Self.folder(response == .OK ? panel.url : nil)
    }

    static func folder(_ url: URL?) -> String {
        let path: Any = url.map { $0.path(percentEncoded: false) } ?? NSNull()
        return ShellPayload.encode(["path": path])
    }

    // MARK: shell.pasteFiles

    func pasteFiles() async throws -> String {
        switch PasteboardContent.read(pasteboard) {
        case .files(let files): return await Self.answer(files)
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
        if let files = fileURLs(board) { return .files(files) }
        if let (data, ext) = picture(board) { return .picture(data, ext: ext) }
        return .nothing
    }

    static func fileURLs(_ board: NSPasteboard) -> [URL]? {
        let files =
            board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])
            as? [URL] ?? []
        return files.isEmpty ? nil : files
    }

    /// PNG, JPEG or TIFF data, in that order, and the extension its file takes.
    static func picture(_ board: NSPasteboard) -> (Data, String)? {
        let candidates: [(NSPasteboard.PasteboardType, String)] = [
            (.png, "png"), (NSPasteboard.PasteboardType(UTType.jpeg.identifier), "jpg"),
            (.tiff, "tiff"),
        ]
        for (type, ext) in candidates {
            if let data = board.data(forType: type) { return (data, ext) }
        }
        return nil
    }
}

/// An http or https address a drag carried, with its name (`public.url-name`) when it had one.
struct DropLink: Equatable {
    /// The contract's limit on `title` and `sourceTitle`, in UTF-16 code units.
    static let maxTitle = 500

    var url: String
    var title: String?

    var json: [String: Any] {
        var out: [String: Any] = ["url": url]
        if let title { out["title"] = title }
        return out
    }
}

/// What a drop on the window carried (round 17, R17-2), in this order: file URLs, else a
/// browser's promised files, else PNG, JPEG or TIFF data. The http or https address beside a
/// picture is its `source`; with no picture, every address is a link to save. Each address is
/// checked as an address the page asks the shell to open is (`HostInput.address`).
struct DropContent {
    enum Body {
        case files([URL])
        case promises([NSFilePromiseReceiver])
        case picture(Data, ext: String)
        case nothing
    }

    var body: Body
    var source: DropLink?
    var links: [DropLink]

    static func read(_ board: NSPasteboard) -> DropContent {
        let addresses = addresses(board)
        let body: Body
        if let files = PasteboardContent.fileURLs(board) {
            body = .files(files)
        } else if let promises = board.readObjects(forClasses: [NSFilePromiseReceiver.self])
            as? [NSFilePromiseReceiver], !promises.isEmpty
        {
            body = .promises(promises)
        } else if let (data, ext) = PasteboardContent.picture(board) {
            body = .picture(data, ext: ext)
        } else {
            return DropContent(body: .nothing, source: nil, links: addresses)
        }
        return DropContent(body: body, source: addresses.first, links: [])
    }

    /// The http or https addresses on the pasteboard, each once, with their names.
    static func addresses(_ board: NSPasteboard) -> [DropLink] {
        let name = NSPasteboard.PasteboardType("public.url-name")
        var out: [DropLink] = []
        for item in board.pasteboardItems ?? [] {
            guard let text = item.string(forType: .URL),
                let url = try? HostInput.address(text).absoluteString,
                !out.contains(where: { $0.url == url })
            else { continue }
            let title = item.string(forType: name).map(cutTitle).flatMap { $0.isEmpty ? nil : $0 }
            out.append(DropLink(url: url, title: title))
            if out.count >= FileIntake.maxFiles { break }
        }
        return out
    }

    /// A name trimmed and cut to the contract's 500 UTF-16 code units, on a character boundary.
    static func cutTitle(_ text: String) -> String {
        // One pass, whole characters only: a name of any length costs its length once.
        var title = ""
        var units = 0
        for character in text.trimmingCharacters(in: .whitespacesAndNewlines) {
            units += character.utf16.count
            if units > DropLink.maxTitle { break }
            title.append(character)
        }
        return title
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
    private var folders: [String: URL] = [:]

    private init(root: URL) { self.root = root }

    /// Writes `data` to a new private folder; answers the file and the token that releases it.
    func keep(_ data: Data, ext: String) throws -> (file: URL, token: String) {
        guard data.count <= FileIntake.maxPastedBytes else {
            throw BridgeError.failed("the pasted image is too large")
        }
        let (folder, token) = try self.folder()
        do {
            let file = folder.appending(path: "Pasted image.\(ext)")
            try data.write(to: file, options: [.withoutOverwriting])
            return (file, token)
        } catch {
            release(token)
            throw BridgeError.failed(
                "could not keep the pasted image: \(error.localizedDescription)")
        }
    }

    /// A new private (0700) folder for kept files, and the token that removes it.
    func folder() throws -> (folder: URL, token: String) {
        let token = UUID().uuidString
        let folder = root.appending(path: token, directoryHint: .isDirectory)
        do {
            try FileManager.default.createDirectory(
                at: folder, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
        } catch {
            throw BridgeError.failed("could not make a folder: \(error.localizedDescription)")
        }
        folders[token] = folder
        return (folder, token)
    }

    /// Removes a kept folder by its token. Unknown tokens are ignored; a path is never accepted.
    func release(_ token: String) {
        guard let folder = folders.removeValue(forKey: token) else { return }
        try? FileManager.default.removeItem(at: folder)
    }

    /// Removes every kept file, released or not (launch and quit).
    func removeAll() {
        folders.removeAll()
        try? FileManager.default.removeItem(at: root)
    }
}
