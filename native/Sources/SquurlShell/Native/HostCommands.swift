import AppKit
import SquurlIPC
import SquurlStore

/// The effects on the Mac the page may ask for. The app uses `SystemHostEffects`; every
/// test and the smoke run hand `NativeCommands` a fake instead, so no gate opens a browser,
/// writes the general pasteboard or opens a Finder window.
@MainActor
public protocol HostEffects: AnyObject {
    /// Opens an http(s) address in the default browser. False when the system refused.
    func open(_ url: URL) -> Bool
    /// Makes `text` the one entry on the pasteboard. False when it was not written.
    func copy(_ text: String) -> Bool
    /// Selects `file` (an original, the library folder or the app) in a Finder window.
    func reveal(_ file: URL)
    /// Makes the files (one picture: its data too) the pasteboard's entries (FileCommands.swift).
    func copy(files: [URL]) -> Bool
    /// The same with copies of the library's `originals`: the copies go when Squurl quits.
    func copy(files: [URL], of originals: [URL]) -> Bool
    /// Squurl quits: copies that a paste would still bring give way to their originals.
    func leaveOriginals()
    /// Opens a file in the app the Mac opens it with. False when the system refused.
    func openFile(_ file: FileToOpen) -> Bool
    /// The display name of the app the Mac opens `file` with; nil when there is none.
    func defaultApp(for file: URL) -> String?
    /// Selects every file in one Finder window.
    func reveal(files: [URL])
}

/// The real effects, through the system's own calls.
@MainActor
public final class SystemHostEffects: HostEffects {
    /// The general pasteboard; tests use a private one.
    var pasteboard = NSPasteboard.general
    /// What the copies on the pasteboard were made of, and its count as they came there.
    var copied: (originals: [URL], change: Int)?

    public init() {}

    public func open(_ url: URL) -> Bool { NSWorkspace.shared.open(url) }

    public func copy(_ text: String) -> Bool {
        pasteboard.clearContents()
        return pasteboard.setString(text, forType: .string)
    }

    public func reveal(_ file: URL) { NSWorkspace.shared.activateFileViewerSelecting([file]) }
}

/// What the page sends to `shell.openExternal`, `shell.copyText` and `shell.reveal`, checked
/// here: the page's own checks are never trusted.
enum HostInput {
    /// The contract's limit on an address (`HttpUrl`), in UTF-16 code units as the page counts.
    static let maxAddress = 4096
    /// The most text one copy may carry, in UTF-16 code units.
    static let maxText = 100_000

    struct Open: Decodable { var url: String }
    struct Copy: Decodable { var text: String }
    struct RevealFolder: Decodable { var id: String }

    /// An http or https address with a host, as the contract's `HttpUrl` has it, and stricter
    /// where a person could be misled: no user name or password, nothing invisible in the host.
    static func address(_ text: String) throws -> URL {
        guard (1...maxAddress).contains(text.utf16.count) else {
            throw BridgeError.badRequest("an address is 1 to \(maxAddress) characters")
        }
        guard text.hasPrefix("http://") || text.hasPrefix("https://") else {
            throw BridgeError.badRequest("only http and https addresses open")
        }
        // Control characters, spaces and line breaks end an address (the contract's pattern).
        if text.unicodeScalars.contains(where: { scalar in
            scalar.value <= 0x20 || (0x7F...0x9F).contains(scalar.value)
                || scalar == "\u{2028}" || scalar == "\u{2029}"
        }) {
            throw BridgeError.badRequest("the address holds a space or a control character")
        }
        let authority = text.drop(while: { $0 != "/" }).dropFirst(2).prefix(while: {
            !"/?#".contains($0)
        })
        guard !authority.contains("\\"), !authority.contains("@") else {
            throw BridgeError.badRequest("the address names a user or holds a backslash")
        }
        guard let url = URL(string: text), let scheme = url.scheme,
            scheme == "http" || scheme == "https",
            let host = url.host(percentEncoded: false), !host.isEmpty,
            (0...65_535).contains(url.port ?? 0)
        else { throw BridgeError.badRequest("the address does not parse") }
        // As written, with its escapes decoded, and as parsed: the parser may drop a character
        // (a zero-width space) that the person would never see either.
        let written = String(authority)
        let forms = [written, written.removingPercentEncoding ?? "\u{0}", host]
        if forms.joined().unicodeScalars.contains(where: { scalar in
            switch scalar.properties.generalCategory {
            case .format, .control, .spaceSeparator, .lineSeparator, .paragraphSeparator,
                .unassigned, .privateUse, .surrogate:
                true
            default: false
            }
        }) {
            throw BridgeError.badRequest("the address’s host holds an invisible character")
        }
        return url
    }

    static func text(_ text: String) throws -> String {
        guard (1...maxText).contains(text.utf16.count) else {
            throw BridgeError.badRequest("copy 1 to \(maxText) characters")
        }
        return text
    }

    /// An item id is a token, never a path.
    static func itemID(_ id: String) throws -> String {
        guard MediaRef.isValidToken(id) else {
            throw BridgeError.badRequest("an item id is a short token, not a path")
        }
        return id
    }

    /// A watched folder's id is a token, never a path.
    static func folderID(_ id: String) throws -> String {
        guard MediaRef.isValidToken(id) else {
            throw BridgeError.badRequest("a folder id is a short token, not a path")
        }
        return id
    }

    /// The path of the watched folder `id` in an `inbox.folders` response envelope; nil when the
    /// response is not a list or does not hold that id.
    static func watchedPath(_ response: String, id: String) -> String? {
        guard
            let object = try? JSONSerialization.jsonObject(with: Data(response.utf8)),
            let envelope = object as? [String: Any], envelope["status"] as? String == "ok",
            let result = envelope["result"] as? [String: Any],
            let folders = result["folders"] as? [[String: Any]],
            let folder = folders.first(where: { $0["id"] as? String == id }),
            let path = folder["path"] as? String, path.hasPrefix("/")
        else { return nil }
        return path
    }

    /// The file only when it is a regular file inside `library` once links are resolved.
    static func fileInside(_ file: URL, library: URL) -> URL? {
        let resolved = file.standardizedFileURL.resolvingSymlinksInPath()
        let root = library.standardizedFileURL.resolvingSymlinksInPath()
        guard AppPath.contains(resolved, in: root),
            let values = try? resolved.resourceValues(forKeys: [.isRegularFileKey]),
            values.isRegularFile == true
        else { return nil }
        return resolved
    }
}

extension NativeCommands {
    func registerHostCommands(on bridge: ShellBridge) {
        bridge.register("shell.openExternal") { [weak self] in try self?.openExternal($0) ?? "null"
        }
        bridge.register("shell.copyText") { [weak self] in try self?.copyText($0) ?? "null" }
        bridge.register("shell.reveal") { [weak self] in try await self?.reveal($0) ?? "null" }
        // Neither reads its payload: the page cannot name what is shown.
        bridge.register("shell.revealLibrary") { [weak self] _ in
            try await self?.revealLibrary() ?? "null"
        }
        bridge.register("shell.revealApp") { [weak self] _ in try self?.revealApp() ?? "null" }
        bridge.register("shell.revealFolder") { [weak self] in
            try await self?.revealFolder($0) ?? "null"
        }
        registerAppearanceCommand(on: bridge)
        registerLicensesCommand(on: bridge)
        registerFileCommands(on: bridge)
    }

    // MARK: shell.openExternal

    /// Opens an http(s) address in the person's default browser.
    func openExternal(_ payload: String) throws -> String {
        let url = try HostInput.address(ShellPayload.decode(HostInput.Open.self, payload).url)
        guard effects.open(url) else { throw BridgeError.failed("the address did not open") }
        return ShellPayload.encode(["opened": true])
    }

    // MARK: shell.copyText

    /// Makes plain text the one entry on the general pasteboard.
    func copyText(_ payload: String) throws -> String {
        let text = try HostInput.text(ShellPayload.decode(HostInput.Copy.self, payload).text)
        guard effects.copy(text) else { throw BridgeError.failed("the text was not copied") }
        return ShellPayload.encode(["copied": true])
    }

    // MARK: shell.reveal

    /// Shows an item's original file in Finder. The page names the item, never a path.
    /// `itemIds` (1 to 500) selects every original in one Finder window.
    func reveal(_ payload: String) async throws -> String {
        let request = try ShellPayload.decode(HostInput.RevealAny.self, payload)
        switch (request.itemId, request.itemIds) {
        case (let id?, nil):
            effects.reveal(try await original(try HostInput.itemID(id), "show"))
        case (nil, let ids?):
            var files: [URL] = []
            for id in try HostInput.itemIDs(ids) { files.append(try await original(id, "show")) }
            effects.reveal(files: files)
        default:
            throw BridgeError.badRequest("name one itemId or itemIds")
        }
        return ShellPayload.encode(["shown": true])
    }

    // MARK: shell.revealLibrary, shell.revealApp

    /// Shows the library's package in Finder: the open one, or, when the open failed, whatever
    /// is at the place it was tried.
    func revealLibrary() async throws -> String {
        guard let folder = await resolver.libraryFolder(),
            FileManager.default.fileExists(atPath: folder.path(percentEncoded: false))
        else { throw BridgeError.unavailable("no library folder to show") }
        effects.reveal(folder)
        return ShellPayload.encode(["shown": true])
    }

    // MARK: shell.revealFolder

    /// Shows a watched folder in Finder. The page names the folder's id, never a path: the path
    /// is the one the core's own list (`inbox.folders`) gives for it.
    func revealFolder(_ payload: String) async throws -> String {
        let id = try HostInput.folderID(
            ShellPayload.decode(HostInput.RevealFolder.self, payload).id)
        guard let core else { throw BridgeError.unavailable("no core to ask for its folders") }
        let request = ShellPayload.encode([
            "v": 1, "id": "shell-reveal-folder", "command": "inbox.folders",
            "params": [String: Any](),
        ])
        guard
            let path = HostInput.watchedPath(
                try await core(CoreConnection.requestCommand, request), id: id)
        else { throw BridgeError.unavailable("Squurl does not watch a folder \(id)") }
        var isFolder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: path, isDirectory: &isFolder),
            isFolder.boolValue
        else { throw BridgeError.unavailable("the folder \(id) is not there") }
        effects.reveal(URL(filePath: path, directoryHint: .isDirectory))
        return ShellPayload.encode(["shown": true])
    }

    /// Shows the app itself in Finder.
    func revealApp() throws -> String {
        guard appBundle.pathExtension == "app" else {
            throw BridgeError.unavailable("the app does not run from an app bundle")
        }
        effects.reveal(appBundle)
        return ShellPayload.encode(["shown": true])
    }
}

/// `shell.libraryCopies` and `shell.openLibraryCopy`: the failure screen of a damaged library
/// offers the newest copy that passes the check, and so does the page where a person chose one of
/// theirs that turned out to be damaged. The core does not serve that library, so these are the
/// shell's. Registered only when the app opens a library (never for the sample library).
@MainActor
public final class LibraryCopyCommands {
    let copies: LibraryCopies
    /// Starts Squurl again once the copy is in place of the library that did not open.
    let relaunch: @MainActor () -> Void
    private var opening = false

    public init(copies: LibraryCopies, relaunch: @escaping @MainActor () -> Void) {
        self.copies = copies
        self.relaunch = relaunch
    }

    public func register(on bridge: ShellBridge) {
        bridge.register("shell.libraryCopies") { [self] in try await list($0) }
        bridge.register("shell.openLibraryCopy") { [self] in try await open($0) }
    }

    /// `chosen`: of the library that a person chose last, and not of the app's own.
    struct List: Decodable { var chosen: Bool? }
    struct Open: Decodable {
        var date: String
        var chosen: Bool?
    }

    static func iso(_ date: Date) -> String { date.formatted(.iso8601) }

    /// `{chosen?}` → `{copies: [{date, reason, since?}]}`, newest first, only copies that pass the check; empty
    /// unless the open failed with `integrityCheckFailed`: that of the library, or with `chosen` that
    /// of the one a person chose last.
    func list(_ payload: String) async throws -> String {
        let chosen = try ShellPayload.decode(List.self, payload).chosen ?? false
        let offered = await copies.offered(chosen: chosen)
        return ShellPayload.encode(["copies": offered.map(Self.words)])
    }

    private static func words(_ copy: Snapshot) -> [String: Any] {
        var words: [String: Any] = ["date": iso(copy.date), "reason": copy.reason.rawValue]
        if let known = LibraryStore.added(since: copy) {
            var since: [String: Any] = ["added": known.added, "files": known.files]
            if let folder = known.folder { since["folder"] = folder }
            words["since"] = since
        }
        return words
    }

    /// `{date, chosen?}` → `{opened: true}` once the copy is in place and the library opens again; then the app
    /// starts again, unless the library was a chosen one, which is open by then. One at a time: a
    /// second request while one runs is refused.
    func open(_ payload: String) async throws -> String {
        let asked = try ShellPayload.decode(Open.self, payload)
        guard let date = try? Date(asked.date, strategy: .iso8601) else {
            throw BridgeError.badRequest("date is not an ISO 8601 date")
        }
        guard !opening else { throw BridgeError.busy("a copy is already being opened") }
        opening = true
        let startsAgain: Bool
        do {
            startsAgain = try await copies.open(date: date, chosen: asked.chosen ?? false)
        } catch {
            opening = false
            throw BridgeError.failed("the copy did not open: \(error)")
        }
        if startsAgain {
            // After the answer has gone back to the page.
            Task { @MainActor [relaunch] in relaunch() }
        } else {
            opening = false
        }
        return ShellPayload.encode(["opened": true])
    }
}

/// `shell.libraryFailure` and `shell.relaunch`: the failure screen learns why the library did
/// not open, and "Try again" starts Squurl again (the library is opened once per launch).
/// Registered only when the app opens a library.
@MainActor
public final class LibraryFailureCommands {
    let library: AppLibrary
    /// Quits and starts Squurl again (`AppDelegate.relaunch`); tests count the calls.
    let relaunch: @MainActor () -> Void
    private var relaunching = false

    public init(library: AppLibrary, relaunch: @escaping @MainActor () -> Void) {
        self.library = library
        self.relaunch = relaunch
    }

    public func register(on bridge: ShellBridge) {
        bridge.register("shell.libraryFailure") { [self] _ in await failure() }
        bridge.register("shell.relaunch") { [self] _ in again() }
    }

    /// `{}` → `{reason, folder?}` when the library did not open or was found damaged, `{}` when it is
    /// open, and when it is missing, of which `place.get` tells.
    func failure() async -> String {
        do {
            _ = try await library.library()
            return "{}"
        } catch is LibraryMissing {
            return "{}"
        } catch {
            let failure = LibraryOpenFailure(error)
            var answer: [String: Any] = ["reason": failure.reason.rawValue]
            if let folder = failure.folder { answer["folder"] = folder }
            return ShellPayload.encode(answer)
        }
    }

    /// `{}` → `{relaunching: true}`, answered before the app quits; a second request while it
    /// quits is answered the same and starts nothing more.
    func again() -> String {
        if !relaunching {
            relaunching = true
            // After the answer has gone back to the page.
            Task { @MainActor [relaunch] in relaunch() }
        }
        return ShellPayload.encode(["relaunching": true])
    }
}

/// `shell.libraryMended` and `shell.libraryMendedTold`: values that could not be read were left out as
/// the library opened, and the window says so once. Registered only when the app opens a library.
@MainActor
public final class LibraryMendedCommands {
    let library: AppLibrary
    let effects: any HostEffects

    public init(library: AppLibrary, effects: any HostEffects = SystemHostEffects()) {
        self.library = library
        self.effects = effects
    }

    public func register(on bridge: ShellBridge) {
        bridge.register("shell.libraryMended") { [self] _ in await mended() }
        bridge.register("shell.libraryMendedTold") { [self] in try await told($0) }
    }

    struct Told: Decodable { var show: Bool }

    /// `{}` → `{leftOut}`: whether anything was, and the person was not told of it yet.
    func mended() async -> String {
        let mended = try? await library.library().store.mended()
        return ShellPayload.encode(["leftOut": (mended?.lost ?? 0) > 0])
    }

    /// `{show}` → `{told: true}`: it is not said again, and with `show` the database as it was is
    /// selected in Finder.
    func told(_ payload: String) async throws -> String {
        let show = try ShellPayload.decode(Told.self, payload).show
        guard let store = try? await library.library().store else {
            throw BridgeError.unavailable("the library is not open")
        }
        if show { effects.reveal(try await store.keptBeforeMending()) }
        try await store.forgetMended()
        return ShellPayload.encode(["told": true])
    }
}
