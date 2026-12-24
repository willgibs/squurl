import Foundation
import GRDB
import SquurlModels

/// What stands behind pictures with a clear ground (`ClearGround`), in a library whose pictures an
/// earlier version looked at: it gave every item the average color of its picture (`placeholder`), in
/// which a logo of one color is not seen.
extension LibraryStore {
    /// The row of `settings` that says by which rule the pictures here have their colors.
    private static let tilesKey = "pictures.tiles"

    /// 0 where only averages were given.
    public func tilesRule() async throws -> Int {
        try await pool.read { db in
            try String.fetchOne(
                db, sql: "SELECT value FROM settings WHERE key = ?", arguments: [Self.tilesKey]
            ).flatMap(Int.init) ?? 0
        }
    }

    /// Bookkeeping, not a synced change: written directly with rev 0.
    public func setTilesRule(_ rule: Int) async throws {
        try await systemWrite { db in
            try db.execute(
                sql: "INSERT OR REPLACE INTO settings (key, value, rev) VALUES (?, ?, 0)",
                arguments: [Self.tilesKey, String(rule)])
        }
    }

    /// Items whose picture can be clear in part, the newest first: neither a video nor of a kind of
    /// file that has no such pixels. With the color each has now.
    public func maybeClear(before: ItemID?, limit: Int) async throws -> [(
        id: ItemID, color: UInt32
    )] {
        try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: """
                    SELECT id, placeholder FROM items
                    WHERE placeholder IS NOT NULL AND original_path IS NOT NULL AND kind <> 'video'
                      AND COALESCE(mime, '') NOT IN ('image/jpeg', 'application/pdf')
                      AND (?1 IS NULL OR id < ?1)
                    ORDER BY id DESC LIMIT ?2
                    """, arguments: [before?.rawValue, limit]
            ).map { row in
                (
                    ItemID(unchecked: row["id"]),
                    UInt32(truncatingIfNeeded: row["placeholder"] as Int64)
                )
            }
        }
    }

    /// Gives an item another color, unless it has got one of its own since, and the palette it is
    /// found by if it has none: an icon of hairlines was taken to have no colors. `readAgain`: its
    /// words and what it looks like were read without the tile, and are again. Until then the earlier
    /// ones stand, and a search by color passes it over, as it does whatever is not read yet. Whether
    /// anything changed. A system write (see `systemWrite`).
    @discardableResult
    public func recolor(
        _ id: ItemID, from old: UInt32, to new: UInt32, _ palette: [PaletteColor], readAgain: Bool
    ) async throws -> Bool {
        let bare = try await self.palette(of: id).isEmpty && !palette.isEmpty
        guard bare || old != new else { return false }
        return try await systemWrite { db in
            try db.execute(
                sql: "UPDATE items SET placeholder = ? WHERE id = ? AND placeholder = ?",
                arguments: [Int64(new), id.rawValue, Int64(old)])
            guard db.changesCount > 0 else { return false }
            if bare { try Self.setColors(palette, of: id, db) }
            if readAgain { try Self.forgetReading(db, id.rawValue) }
            return true
        }
    }
}
