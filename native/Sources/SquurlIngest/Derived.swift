import Darwin
import Foundation
import SquurlModels
import SquurlStore

/// Where derived files live: `derived/<last two id characters>/<item id>/<variant>.<ext>`.
/// Sharded so no folder grows past a few hundred entries. Every path it hands out is checked
/// to lie under `derived/` (ids are validated, symlinks resolved), whatever the database holds.
/// Temporaries go to `derived/.tmp/` and are renamed into place; that folder is emptied when
/// the worker starts, so a kill mid-write leaves nothing behind for long.
struct DerivedLayout: Sendable {
    let package: LibraryPackage

    /// Extensions a derived file may have, preferred first.
    static let extensions = ["heic", "png", "jpg"]

    var root: URL { package.derivedURL }
    var temporaryFolder: URL { root.appending(path: ".tmp", directoryHint: .isDirectory) }

    /// The item's folder, or nil for an id that is not a well-formed item id (a tampered row).
    func folder(for id: ItemID) -> URL? {
        guard ItemID(id.rawValue) != nil else { return nil }
        let shard = String(id.rawValue.suffix(2))
        return root.appending(path: shard, directoryHint: .isDirectory)
            .appending(path: id.rawValue, directoryHint: .isDirectory)
    }

    func file(_ id: ItemID, _ variant: MediaVariant, ext: String) -> URL? {
        guard variant != .original, Self.extensions.contains(ext) else { return nil }
        return folder(for: id)?.appending(path: "\(variant.rawValue).\(ext)")
    }

    /// The existing file for a variant, if it is a regular file inside `derived/`.
    func existing(_ id: ItemID, _ variant: MediaVariant) -> URL? {
        for ext in Self.extensions {
            guard let url = file(id, variant, ext: ext) else { continue }
            if let inside = Self.resolvedInside(url, root: root) { return inside }
        }
        return nil
    }

    /// Creates the item's folder and returns it, refusing one that resolves outside `derived/`
    /// (a symlinked shard, say).
    func prepareFolder(for id: ItemID) throws -> URL {
        guard let folder = folder(for: id) else {
            throw IngestError.unreadable("malformed item id")
        }
        try make(folder)
        guard Self.isBelow(folder, root: root) else {
            throw IngestError.unreadable("derived folder leads outside the library")
        }
        return folder
    }

    /// What keeps a folder from being made says nothing of the picture it is for, and is told as that:
    /// one that failed too often is called unreadable for good.
    private func make(_ folder: URL) throws {
        do { try package.makeFolder(folder) } catch StoreError.unsafeFolder {
            throw IngestError.unreadable("derived folder leads outside the library")
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            // Its disk went, or its folder was moved while it is open.
            throw IngestError.notNow("the library is not where it was")
        }
    }

    func prepareTemporaryFolder() throws -> URL {
        try make(temporaryFolder)
        guard Self.isBelow(temporaryFolder, root: root) else {
            throw IngestError.unreadable("derived folder leads outside the library")
        }
        return temporaryFolder
    }

    /// Removes other extensions of a variant after a new one was written.
    func removeStale(_ id: ItemID, _ variant: MediaVariant, keeping ext: String) {
        for other in Self.extensions where other != ext {
            if let url = file(id, variant, ext: other) {
                try? FileManager.default.removeItem(at: url)
            }
        }
    }

    /// Removes one variant of an item, whatever its extension.
    func remove(_ id: ItemID, _ variant: MediaVariant) {
        removeStale(id, variant, keeping: "")
    }

    /// Removes every derived file of an item (the folder itself, never following a link).
    func remove(_ id: ItemID) {
        guard let folder = folder(for: id), Self.isBelow(folder, root: root) else { return }
        try? FileManager.default.removeItem(at: folder)
    }

    /// Leftover temporaries of a session that was killed mid-write.
    func clearTemporaries() {
        try? FileManager.default.removeItem(at: temporaryFolder)
    }

    /// There from the worker's start until it is stopped: found at a start, it says that Squurl was
    /// ended in the middle of its work. To take a file away needs no room, which a row does.
    private var atWork: URL { temporaryFolder.appending(path: "at-work") }
    var wasEnded: Bool {
        FileManager.default.fileExists(atPath: atWork.path(percentEncoded: false))
    }
    func beginsWork() {
        guard (try? prepareTemporaryFolder()) != nil else { return }
        try? Data().write(to: atWork)
    }
    func endsWork() { try? FileManager.default.removeItem(at: atWork) }

    /// `url` with symlinks resolved, if that is a regular file strictly below `root`.
    static func resolvedInside(_ url: URL, root: URL) -> URL? {
        let resolved = url.resolvingSymlinksInPath().standardizedFileURL
        guard isBelow(resolved, root: root) else { return nil }
        // Opening a pipe, for one, waits for whoever writes to it.
        var info = stat()
        guard stat(resolved.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG else { return nil }
        return resolved
    }

    /// Whether `url`, symlinks resolved, lies strictly below `root` (also resolved).
    static func isBelow(_ url: URL, root: URL) -> Bool {
        let base = root.resolvingSymlinksInPath().standardizedFileURL.path + "/"
        let resolved = url.resolvingSymlinksInPath().standardizedFileURL.path
        return resolved.hasPrefix(base)
    }
}
