import Darwin
import Foundation
import GRDB
import SquurlModels

/// What happened when an add matched, by its contents, a save whose original no longer holds
/// them.
public enum PutBack: Sendable, Hashable {
    /// It was gone: the incoming bytes are the save's original again, at its `original_path`.
    case restored
    /// It was edited or replaced outside Squurl. It is left as it is, its row says what it holds
    /// now, and the incoming bytes are a save of their own. Its previews may still show the
    /// earlier bytes, so the host makes them again.
    case replaced
    /// It could not be read, or was gone and could not be put back, and nothing changed: the add
    /// failed. The line is for the host's log (the store has no logger). It names the save and
    /// the error, never a path.
    case failed(String)
}

extension LibraryStore {
    /// The incoming add's own bytes. They are copied, never moved or changed.
    enum PutBackSource: Sendable {
        case data(Data)
        case file(SourceFile)
    }

    /// The save that already holds an add's bytes, and what became of an original that no longer
    /// did.
    struct ContentMatch: Sendable {
        var save: AddItemResult?
        var putBack: (id: ItemID, result: PutBack)?
    }

    /// What an add fails with when a save names its bytes but does not hold them (`failed`).
    static let notHeld = StoreError.invalid(
        "the library’s own copy cannot be read or put back")

    /// Looks for an add's bytes in the library. A row's SHA-256 says what its original held when
    /// Squurl last read it, and the file is the person's to edit, so it is read again before an
    /// add is told that it is already here: one that is gone is put back, and one that holds
    /// other bytes is no match.
    func match(
        _ digest: String, from source: PutBackSource, isFromElsewhere: Bool = false
    ) async throws -> ContentMatch {
        var last: AddItemResult?
        // Again when the original or its item came or went in between; not for ever.
        for _ in 0..<3 {
            guard let save = try await duplicate(ofSHA256: digest) else { return ContentMatch() }
            let id = save.itemID
            // Of one in iCloud its size and date answer: reading it would bring all of it back.
            if try await holdsUnread(id, digest) { return ContentMatch(save: save) }
            switch try await readOriginal(id) {
            case .holds(digest): return ContentMatch(save: save)
            case .holds: return ContentMatch(putBack: (id, .replaced))
            case .missing:
                if let result = await putBack(
                    id, digest: digest, from: source, isFromElsewhere: isFromElsewhere)
                {
                    return ContentMatch(save: save, putBack: (id, result))
                }
                last = save
            case .unreadable:
                let line = "The original of \(id.rawValue) cannot be read."
                return ContentMatch(save: save, putBack: (id, .failed(line)))
            case .changing, nil: last = save
            }
        }
        return ContentMatch(
            save: last,
            putBack: last.map {
                ($0.itemID, .failed("The original of \($0.itemID.rawValue) kept changing."))
            })
    }

    /// When `id` (matched by `digest`) is a save of kind image, gif, video or file whose
    /// `original_path` holds no file, copies the incoming bytes there: to a temporary name in
    /// the destination folder (made if gone), checked against the save's SHA-256, then renamed
    /// into place without replacing anything (`RENAME_EXCL`). Nil when there was nothing to put
    /// back, or when a file appeared there meanwhile (it is left alone).
    func putBack(
        _ id: ItemID, digest: String, from source: PutBackSource, isFromElsewhere: Bool = false
    ) async -> PutBack? {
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
            let placed = try await Self.fileWork { () throws -> FileMark? in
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
                if isFromElsewhere { FromElsewhere.note(temporary.path) }
                guard try Self.sha256(of: temporary) == digest else {
                    throw CocoaError(.fileWriteUnknown)
                }
                let mark = FileLook.at(temporary.path)?.mark
                return try Self.renameExclusively(temporary, to: destination) ? mark : nil
            }
            guard let mark = placed, let path else { return nil }
            // Delete forever may have committed, and its pass found nothing, between the read
            // and the rename. Under the one writer its commit takes: a row still there means
            // its commit comes after and its own pass removes the file; a row gone means the
            // file placed here is removed now.
            let kept = try await pool.write { db in
                guard let known = try KnownOriginal.of(id, db) else { return false }
                // It holds what it was last known to, under a new date.
                if known.path == path, var read = known.read, known.held == digest {
                    read.mark = mark
                    try Self.keep(db, id, read)
                }
                return true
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
