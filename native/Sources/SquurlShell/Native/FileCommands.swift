import AppKit
import UniformTypeIdentifiers

/// The effects of the card's menu on the Mac: copying, opening and showing originals. The
/// defaults do nothing, so a fake that does not name them (the smoke run's) never reaches the
/// pasteboard, an app or Finder; `SystemHostEffects` does the real thing.
extension HostEffects {
    public func copy(files: [URL]) -> Bool { false }
    public func copy(files: [URL], of originals: [URL]) -> Bool { copy(files: files) }
    public func leaveOriginals() {}
    public func openFile(_ file: URL) -> Bool { false }
    public func defaultApp(for file: URL) -> String? { nil }
    public func reveal(files: [URL]) {}
}

extension SystemHostEffects {
    public func copy(files: [URL]) -> Bool { PictureCopy.write(files, to: pasteboard) }

    public func copy(files: [URL], of originals: [URL]) -> Bool {
        guard copy(files: files) else { return false }
        copied = (originals, pasteboard.changeCount)
        return true
    }

    public func leaveOriginals() {
        guard let copied, pasteboard.changeCount == copied.change else { return }
        _ = copy(files: copied.originals)
        self.copied = nil
    }

    public func openFile(_ file: URL) -> Bool { NSWorkspace.shared.open(file) }

    public func defaultApp(for file: URL) -> String? { PictureCopy.defaultApp(for: file) }

    public func reveal(files: [URL]) { NSWorkspace.shared.activateFileViewerSelecting(files) }
}

/// What a copy of originals puts on a pasteboard, apart from the pasteboard itself so a test
/// writes to a private one.
package enum PictureCopy {
    /// Larger pictures go as their file only: the data would be read on the main thread.
    static let maxPictureBytes = 100 * 1024 * 1024

    /// The files' URLs; for one picture of a kind the system can read, its image data too (what
    /// Preview's New from Clipboard pastes from).
    @MainActor
    package static func write(_ files: [URL], to board: NSPasteboard) -> Bool {
        guard !files.isEmpty else { return false }
        board.clearContents()
        guard board.writeObjects(files.map { $0 as NSURL }) else { return false }
        if files.count == 1, let type = readablePicture(files[0]),
            let data = try? Data(contentsOf: files[0], options: .mappedIfSafe)
        {
            board.setData(data, forType: NSPasteboard.PasteboardType(type.identifier))
        }
        return true
    }

    /// The picture's type when it is an image AppKit can read and not too large; nil otherwise.
    static func readablePicture(_ file: URL) -> UTType? {
        guard let type = UTType(filenameExtension: file.pathExtension), type.conforms(to: .image),
            NSImage.imageTypes.contains(type.identifier),
            let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize,
            size <= maxPictureBytes
        else { return nil }
        return type
    }

    /// The display name of the app the Mac opens `file` with, without ".app"; nil when none.
    static func defaultApp(for file: URL) -> String? {
        guard let app = NSWorkspace.shared.urlForApplication(toOpen: file) else { return nil }
        let name = FileManager.default.displayName(atPath: app.path(percentEncoded: false))
        let trimmed = name.hasSuffix(".app") ? String(name.dropLast(4)) : name
        return trimmed.isEmpty ? nil : trimmed
    }
}

extension HostInput {
    struct Items: Decodable { var itemIds: [String] }
    struct Item: Decodable { var itemId: String }
    /// `shell.reveal` takes one `itemId` or `itemIds`, never both.
    struct RevealAny: Decodable {
        var itemId: String?
        var itemIds: [String]?
    }

    /// 1 to `NativeCommands.maxItems` item ids, each a token.
    @MainActor
    static func itemIDs(_ ids: [String]) throws -> [String] {
        guard (1...NativeCommands.maxItems).contains(ids.count) else {
            throw BridgeError.badRequest("1 to \(NativeCommands.maxItems) item ids")
        }
        return try ids.map(itemID)
    }
}

extension NativeCommands {
    func registerFileCommands(on bridge: ShellBridge) {
        bridge.register("shell.copyPicture") { [weak self] in
            try await self?.copyPicture($0) ?? "null"
        }
        bridge.register("shell.openFile") { [weak self] in try await self?.openFile($0) ?? "null" }
        bridge.register("shell.defaultApp") { [weak self] in
            try await self?.defaultApp($0) ?? "null"
        }
    }

    /// The original of `id`, found as Quick Look finds it, only when it is a regular file inside
    /// the library once links are resolved.
    func original(_ id: String, _ refusal: String) async throws -> URL {
        guard let library = await resolver.libraryFolder(),
            let found = await resolver.stored(MediaRef(id: id, variant: "original")),
            found.isFileURL,
            let file = HostInput.fileInside(found, library: library)
        else { throw BridgeError.unavailable("no file to \(refusal) for \(id)") }
        return file
    }

    // MARK: shell.copyPicture

    /// Puts the originals' files on the general pasteboard (one picture: its data too), under the
    /// names of their items.
    func copyPicture(_ payload: String) async throws -> String {
        let ids = try HostInput.itemIDs(ShellPayload.decode(HostInput.Items.self, payload).itemIds)
        var files: [URL] = []
        for id in ids { files.append(try await original(id, "copy")) }
        let named = await named(ids.map { MediaRef(id: $0, variant: "original") }, files)
        guard effects.copy(files: dragFiles.copies(named), of: files) else {
            throw BridgeError.failed("nothing was copied")
        }
        return ShellPayload.encode(["copied": true])
    }

    // MARK: shell.openFile

    /// Opens the original in the app the Mac opens it with.
    func openFile(_ payload: String) async throws -> String {
        let id = try HostInput.itemID(ShellPayload.decode(HostInput.Item.self, payload).itemId)
        let file = try await original(id, "open")
        guard effects.openFile(file) else { throw BridgeError.failed("the file did not open") }
        return ShellPayload.encode(["opened": true])
    }

    // MARK: shell.defaultApp

    /// `{name}`: the app the Mac would open the original with, or null.
    func defaultApp(_ payload: String) async throws -> String {
        let id = try HostInput.itemID(ShellPayload.decode(HostInput.Item.self, payload).itemId)
        let file = try await original(id, "open")
        let name: Any = effects.defaultApp(for: file) ?? NSNull()
        return ShellPayload.encode(["name": name])
    }
}
