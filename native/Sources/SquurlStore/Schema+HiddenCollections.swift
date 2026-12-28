import Foundation
import GRDB

extension Schema {
    /// When a collection was hidden (API 1.1.0), null for one in sight. That the items only hidden
    /// collections hold are out of sight with them is written nowhere: it is worked out where it is
    /// asked (`OutOfSight`), so no move, deletion or undo can leave it wrong.
    ///
    /// The column is added empty, so the migration is quick for every library, and the index answers at
    /// once that nothing is hidden, which is all that a library without one is ever asked.
    ///
    /// `went_unseen`: the ids of what was deleted while it was out of sight. Nothing else could tell
    /// afterwards that it was, and agents hear nothing of its end.
    static func v25HiddenCollections(_ db: Database) throws {
        try db.execute(
            sql: """
                ALTER TABLE collections ADD COLUMN hidden_at INTEGER;
                CREATE INDEX collections_hidden ON collections(hidden_at) WHERE hidden_at IS NOT NULL;
                CREATE TABLE went_unseen (id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID;
                """)
    }
}
