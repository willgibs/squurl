import Foundation
import GRDB
import SquurlModels

extension LibraryStore {
    // MARK: Collections

    /// All collections, parents before their children, in position order.
    public func collections() async throws -> [CollectionRecord] {
        try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: """
                    SELECT c.*, (SELECT COUNT(*) FROM collection_items ci
                                 WHERE ci.collection_id = c.id) AS item_count
                    FROM collections c
                    ORDER BY coalesce((SELECT position FROM collections p WHERE p.id = c.parent_id),
                                      c.position),
                             c.parent_id IS NOT NULL, c.position
                    """
            ).map { row in
                CollectionRecord(
                    id: CollectionID(unchecked: row["id"]), name: row["name"],
                    parentID: (row["parent_id"] as String?).map(CollectionID.init(unchecked:)),
                    position: row["position"], itemCount: row["item_count"], rev: row["rev"])
            }
        }
    }

    // MARK: Tags

    /// The key tag names are unique on: case-folded, then NFC-normalised.
    static func tagKey(_ name: String) -> String {
        name.folding(options: [.caseInsensitive, .widthInsensitive], locale: nil)
            .precomposedStringWithCanonicalMapping
    }

}
