import Foundation
import GRDB
import SquurlModels

/// An item's original as it was saved: where it lies, and its size and SHA-256 then.
public struct StoredOriginal: Sendable, Hashable {
    /// Inside the package; the file itself may be gone.
    public var url: URL
    public var byteSize: Int64?
    public var sha256: String?
}

/// What an item's original is on the disk, read just now.
public enum OriginalNow: Sendable, Hashable {
    /// A file with this SHA-256 (hex).
    case holds(String)
    /// It was written to while it was read.
    case changing
    /// Nothing is at its path.
    case missing
    /// Something is there that cannot be read as the item's file (a folder, a link, no
    /// permission, a failing disk): what it holds cannot be told.
    case unreadable
}

/// What the core needs to notice an original removed, put back or replaced outside Squurl
/// while it runs (`OriginalsWatcher` in SquurlCore).
extension LibraryStore {
    /// The original an item was saved with; nil for an item without a file or no longer there.
    public func storedOriginal(_ id: ItemID) async throws -> StoredOriginal? {
        let package = self.package
        return try await pool.read { db in
            guard
                let row = try Row.fetchOne(
                    db, sql: "SELECT original_path, byte_size, sha256 FROM items WHERE id = ?",
                    arguments: [id.rawValue]),
                let url = Self.insidePackage(row["original_path"], package)
            else { return nil }
            return StoredOriginal(url: url, byteSize: row["byte_size"], sha256: row["sha256"])
        }
    }

    /// Items whose original lies below `folder`, a package-relative folder such as
    /// `originals/2026/12` (a folder moved away takes its files with it in one event).
    public func itemIDs(withOriginalsBelow folder: String) async throws -> [ItemID] {
        let prefix = folder.hasSuffix("/") ? folder : folder + "/"
        return try await pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items
                    WHERE original_path IS NOT NULL AND substr(original_path, 1, length(?1)) = ?1
                    ORDER BY id
                    """, arguments: [prefix]
            ).map(ItemID.init(unchecked:))
        }
    }

    /// The item a package-relative path names when it is an original's own name
    /// (`originals/NNNN/NN/<name>--<item id>.<ext>`), else nil.
    public static func itemID(ofOriginal relative: String) -> ItemID? {
        guard case .original(let id) = ownFile(relative) else { return nil }
        return ItemID(id)
    }

    // MARK: What an original holds now

    /// Reads an item's original, the whole file, also one that has to come back from iCloud for it.
    /// When it no longer holds what the library knows of it (it was edited or replaced outside
    /// Squurl), the row takes the SHA-256 it has now, so the item is matched by what it holds and not
    /// by what it was saved with, and what was read from the earlier one goes (`settle`). Nil for an
    /// item without a file or no longer there. A system write (see `systemWrite`).
    @discardableResult
    public func readOriginal(_ id: ItemID) async throws -> OriginalNow? {
        let (package, isAway) = (self.package, self.isAway)
        guard let known = try await pool.read({ try KnownOriginal.of(id, $0) }) else { return nil }
        let held = try await Self.fileWork {
            Self.held(at: known.path, package, downloads: true, isAway: isAway)
        }
        let check = try await settle(id, known, held, .whileOpen)
        return switch held {
        case .holds(let digest, _): check == .changing ? .changing : .holds(digest)
        case .missing: .missing
        case .changing: .changing
        case .away, .unreadable: .unreadable
        }
    }

    /// Whether an original that iCloud has taken off the Mac holds what has this SHA-256, as far as
    /// can be told without bringing it back: its size and date are those it had when it held that.
    func holdsUnread(_ id: ItemID, _ digest: String) async throws -> Bool {
        let package = self.package
        guard let known = try await pool.read({ try KnownOriginal.of(id, $0) }),
            let read = known.read, known.held == digest,
            let url = Self.insidePackage(known.path, package),
            let look = withoutDownloading({ FileLook.at(url.path) }).map({ isAway(url.path, $0) })
        else { return false }
        return look.isAway && read.mark.isStill(look.mark)
    }

    /// Reads what lies at an item's `original_path`: never through a link, never outside the
    /// package.
    static func original(at path: String, _ package: LibraryPackage) -> OriginalNow {
        guard let url = insidePackage(path, package) else { return .unreadable }
        switch SourceFile.openInPlace(url.path) {
        case .success(let file):
            return (try? file.sha256()).map(OriginalNow.holds) ?? .unreadable
        case .failure(let error):
            return error.code == .ENOENT ? .missing : .unreadable
        }
    }

    /// Whether an item already holds this SHA-256.
    static func isTaken(_ db: Database, _ digest: String) throws -> Bool {
        try Bool.fetchOne(
            db, sql: "SELECT EXISTS (SELECT 1 FROM items WHERE sha256 = ?)", arguments: [digest])
            ?? false
    }

    // MARK: Before a person's own file goes

    /// Whether the library holds what the file at `path` holds, safely: the item is not in
    /// Squurl's Trash, and its original is a file of its own with the same bytes, both read now.
    /// Asked before a person's file is moved to the Mac's Trash, so whatever cannot be told is
    /// a no.
    public func safelyHolds(_ id: ItemID, fileAt path: String) async -> Bool {
        guard let original = (try? await storedOriginal(id))?.url,
            let same = try? await Self.fileWork({
                let theirs = try SourceFile.openInPlace(path).get()
                let ours = try SourceFile.openInPlace(original.path).get()
                return try theirs.size == ours.size && !theirs.isSameFile(as: ours)
                    && theirs.sha256() == ours.sha256()
            }), same
        else { return false }
        // After the files: reading a long video takes seconds, and the item may have gone to
        // the Trash meanwhile.
        return await isOutOfTheTrash(id)
    }

    /// The same for a file that holds one address: a link has no original, and its item keeps
    /// the address itself.
    public func safelyHolds(_ id: ItemID, link: String) async -> Bool {
        await isOutOfTheTrash(id, contentKey: "url:" + link)
    }

    /// Whether the item is there and not in Squurl's Trash (and has this key, when one is given).
    private func isOutOfTheTrash(_ id: ItemID, contentKey: String? = nil) async -> Bool {
        let found = try? await pool.read { db in
            try Bool.fetchOne(
                db,
                sql: """
                    SELECT EXISTS (SELECT 1 FROM items WHERE id = ?1 AND trashed_at IS NULL
                                   AND (?2 IS NULL OR content_key = ?2))
                    """, arguments: [id.rawValue, contentKey])
        }
        return (found ?? nil) == true
    }
}
