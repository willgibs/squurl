import Darwin
import Foundation
import GRDB
import SquurlModels

/// What happened when an add matched, by its contents, a save whose original is gone.
public enum PutBack: Sendable, Hashable {
    /// The incoming bytes are the save's original again, at its `original_path`.
    case restored
    /// The copy failed and nothing changed; the line is for the host's log (the store has no
    /// logger). It names the save and the error, never a path.
    case failed(String)
}

extension LibraryStore {
    /// The incoming add's own bytes. They are copied, never moved or changed.
    enum PutBackSource: Sendable {
        case data(Data)
        case file(SourceFile)
    }

    /// When `id` (matched by `digest`) is a save of kind image, gif, video or file whose
    /// `original_path` holds no file, copies the incoming bytes there: to a temporary name in
    /// the destination folder (made if gone), checked against the save's SHA-256, then renamed
    /// into place without replacing anything (`RENAME_EXCL`). Nil when there was nothing to put
    /// back, or when a file appeared there meanwhile (it is left alone).
    func putBack(_ id: ItemID, digest: String, from source: PutBackSource) async -> PutBack? {
        let package = self.package
        let found = try? await pool.read { db -> (String?, String?, String?)? in
            guard
                let row = try Row.fetchOne(
                    db, sql: "SELECT kind, original_path, sha256 FROM items WHERE id = ?",
                    arguments: [id.rawValue])
            else { return nil }
            return (row["kind"], row["original_path"], row["sha256"])
        }
        guard case (let kindName, let path, let sha)? = found ?? nil, sha == digest,
            let kind = kindName.flatMap(ItemKind.init(rawValue:)),
            [ItemKind.image, .gif, .video, .file].contains(kind),
            let destination = Self.insidePackage(path, package)
        else { return nil }
        var info = stat()
        guard lstat(destination.path, &info) != 0, errno == ENOENT else { return nil }
        if let hook = putBackWillRename.withLock({ $0 }) { await hook() }
        do {
            let placed = try await Self.fileWork { () throws -> PutBack? in
                let folder = destination.deletingLastPathComponent()
                try FileManager.default.createDirectory(
                    at: folder, withIntermediateDirectories: true)
                let partial = PartialFiles.begin()
                defer { PartialFiles.finished(partial) }
                let temporary = folder.appending(path: partial)
                defer { unlink(temporary.path) }
                switch source {
                case .data(let data): try data.write(to: temporary, options: .withoutOverwriting)
                case .file(let file): try file.write(to: temporary)
                }
                guard try Self.sha256(of: temporary) == digest else {
                    throw CocoaError(.fileWriteUnknown)
                }
                return try Self.renameExclusively(temporary, to: destination) ? .restored : nil
            }
            guard placed == .restored, let path else { return placed }
            // Delete forever may have committed, and its pass found nothing, between the read
            // and the rename. Under the one writer its commit takes: a row still there means
            // its commit comes after and its own pass removes the file; a row gone means the
            // file placed here is removed now.
            let kept = try await pool.write { db in
                try Bool.fetchOne(
                    db, sql: "SELECT EXISTS (SELECT 1 FROM items WHERE id = ?)",
                    arguments: [id.rawValue]) ?? false
            }
            if kept { return .restored }
            _ = Self.removeInsideLibrary(path, package, accepts: .original(id: id.rawValue))
            return nil
        } catch {
            let error = error as NSError
            return .failed(
                "Putting back the original of \(id.rawValue) failed: \(error.domain) \(error.code)."
            )
        }
    }

    /// Renames `source` to `destination` only when nothing is there (`RENAME_EXCL`): false,
    /// with both left as they were, when something is.
    static func renameExclusively(_ source: URL, to destination: URL) throws -> Bool {
        guard renamex_np(source.path, destination.path, UInt32(RENAME_EXCL)) == 0 else {
            if errno == EEXIST { return false }
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
        return true
    }
}
