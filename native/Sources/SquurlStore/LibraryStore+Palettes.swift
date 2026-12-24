import Foundation
import GRDB
import SquurlModels

/// The palettes of a library whose pictures an earlier version read: it kept what covers most of a
/// picture and lost the one vivid color in it (`SquurlIngest.VividSpot`). They are gone through once,
/// a few at a time, and how far that came is kept, so that the next start goes on from there.
extension LibraryStore {
    /// The row of `settings` that says by which rule the palettes here were made: the rule's number,
    /// and, while some are still to be looked at, the last picture that was.
    private static let palettesKey = "pictures.palettes"

    /// How far the palettes have been gone through.
    public struct PalettesRenewed: Sendable, Hashable {
        /// 0 where no rule is noted.
        public var rule: Int
        /// The last picture looked at, the newest being the first; nil once all were.
        public var last: ItemID?

        public init(rule: Int, last: ItemID?) {
            self.rule = rule
            self.last = last
        }
    }

    /// A picture's palette as it is stored, and with what content it was read.
    public struct StoredPalette: Sendable, Hashable {
        public var id: ItemID
        public var turn: Int
        public var colors: [PaletteColor]
    }

    public func palettesRenewed() async throws -> PalettesRenewed {
        try await pool.read { db in
            let value =
                try String.fetchOne(
                    db, sql: "SELECT value FROM settings WHERE key = ?",
                    arguments: [Self.palettesKey]) ?? ""
            let parts = value.split(separator: " ")
            return PalettesRenewed(
                rule: parts.first.flatMap { Int($0) } ?? 0,
                last: parts.count > 1 ? ItemID(String(parts[1])) : nil)
        }
    }

    /// The newest pictures that have a palette, or the newest of those older than `before`.
    public func storedPalettes(before: ItemID?, limit: Int) async throws -> [StoredPalette] {
        try await pool.read { db in
            var found: [StoredPalette] = []
            for row in try Row.fetchAll(
                db,
                sql: """
                    SELECT i.id, i.turn, c.hex, c.l, c.a, c.b, c.weight
                    FROM (SELECT id, \(Self.turn) AS turn FROM items
                          WHERE original_path IS NOT NULL AND (?1 IS NULL OR id < ?1)
                            AND EXISTS (SELECT 1 FROM item_colors k WHERE k.item_id = items.id)
                          ORDER BY id DESC LIMIT ?2) i
                    JOIN item_colors c ON c.item_id = i.id
                    ORDER BY i.id DESC, c.idx
                    """, arguments: [before?.rawValue, limit])
            {
                let id = ItemID(unchecked: row["id"])
                if found.last?.id != id {
                    found.append(StoredPalette(id: id, turn: row["turn"], colors: []))
                }
                found[found.count - 1].colors.append(
                    PaletteColor(
                        hex: row["hex"], l: row["l"], a: row["a"], b: row["b"],
                        weight: row["weight"]))
            }
            return found
        }
    }

    /// Notes how far the palettes have been gone through, and gives some pictures another one: each
    /// only while it still has the palette it was made from, and the same content. Answers which got
    /// one. A system write (see `systemWrite`).
    @discardableResult
    public func renewPalettes(
        _ made: [(from: StoredPalette, to: [PaletteColor])], _ now: PalettesRenewed
    ) async throws -> [ItemID] {
        try await systemWrite { db in
            var renewed: [ItemID] = []
            for (old, colors) in made {
                let hexes = try String.fetchAll(
                    db,
                    sql: """
                        SELECT c.hex FROM item_colors c JOIN items ON items.id = c.item_id
                        WHERE c.item_id = ? AND \(Self.turn) = ? ORDER BY c.idx
                        """, arguments: [old.id.rawValue, old.turn])
                guard !hexes.isEmpty, hexes == old.colors.map(\.hex) else { continue }
                try Self.setColors(colors, of: old.id, db)
                renewed.append(old.id)
            }
            let value = [String(now.rule)] + (now.last.map { [$0.rawValue] } ?? [])
            try db.execute(
                sql: "INSERT OR REPLACE INTO settings (key, value, rev) VALUES (?, ?, 0)",
                arguments: [Self.palettesKey, value.joined(separator: " ")])
            return renewed
        }
    }
}
