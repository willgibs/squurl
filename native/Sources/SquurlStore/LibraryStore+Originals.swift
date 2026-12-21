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

    /// The SHA-256 of a file, as hex, the way an add records it. Reads the whole file.
    public static func digest(of url: URL) throws -> String { try sha256(of: url) }
}
