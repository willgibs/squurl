import Foundation
import GRDB
import SquurlModels

/// An image whose file's name holds a date, as the name of every screenshot does.
public struct DatedPicture: Sendable {
    public var row: LayoutRow
    public var fileName: String
    /// The name of its source, where the source is that name alone and no page.
    public var source: String?
    /// Milliseconds since 1970.
    public var addedAt: Int64
}

extension LibraryStore {
    /// The images `filter` admits whose file's name holds a date like 2026-12-22, in no order. Which
    /// of them are screenshots is not for SQLite to say (`Runs`).
    public func datedPictures(_ filter: ItemFilter) async throws -> [DatedPicture] {
        try await pool.read { db in
            let matching = try Self.matching(db, filter)
            let only = try Self.colorMatchingIDs(db, filter)
            let day = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]"
            let rows = try Row.fetchCursor(
                db,
                sql: """
                    SELECT items.id, \(Self.layoutSize), \(Self.isPage), items.placeholder,
                           items.original_name, items.source_title, items.source_url, items.added_at
                    FROM \(matching.source)
                    WHERE \(matching.clause)
                      AND items.kind = 'image' AND items.original_name GLOB '*\(day)*'
                    """, arguments: matching.arguments)
            var found: [DatedPicture] = []
            while let row = try rows.next() {
                let id: String = row["id"]
                if let only, !only.contains(id) { continue }
                let url: String? = row["source_url"]
                found.append(
                    DatedPicture(
                        row: LayoutRow(
                            id: ItemID(unchecked: id), width: row["width"], height: row["height"],
                            placeholder: (row["placeholder"] as Int64?).map {
                                UInt32(truncatingIfNeeded: $0)
                            }, isPage: row["is_page"]),
                        fileName: row["original_name"],
                        source: url == nil ? row["source_title"] : nil, addedAt: row["added_at"]))
            }
            return found
        }
    }
}
