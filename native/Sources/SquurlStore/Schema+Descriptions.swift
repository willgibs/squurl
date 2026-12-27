import Foundation
import GRDB

extension Schema {
    /// What an item's picture shows, in a sentence or two (API 1.1.0).
    ///
    /// An item has at most two rows: `written`, by an agent or by whoever sent the item in a collection
    /// file, and `own`, the person's, which lies over it. The person's without words says that there is
    /// to be none. `picture` is what the item's picture was then (`LibraryStore.pictureMark`), so that
    /// one written for an earlier picture is known. A description is somebody's work: it is written
    /// through the write path, is in the change feed and in undo, and goes with its item.
    ///
    /// `description_search` holds the words that stand, under the item's own `rid`, so a search
    /// reads its rows as it reads those of `item_search`, without the table between. It keeps no
    /// words, only where they are. Every change of a row's words writes the item's line again.
    ///
    /// Both begin empty and no row that is there changes, so the migration is quick for every
    /// library. The format version stays: an older Squurl refuses a library with a migration it does
    /// not know.
    static func v23Descriptions(_ db: Database) throws {
        try db.execute(
            sql: """
                CREATE TABLE item_descriptions (
                    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    layer TEXT NOT NULL CHECK (layer IN ('own', 'written')),
                    words TEXT CHECK (words <> '' AND (words IS NOT NULL OR layer = 'own')),
                    language TEXT,
                    picture TEXT,
                    origin TEXT NOT NULL CHECK (origin IN ('user', 'agent', 'auto', 'sender')),
                    made_by TEXT NOT NULL,
                    made_by_name TEXT,
                    made_by_kind TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL,
                    PRIMARY KEY (item_id, layer)
                ) WITHOUT ROWID;

                CREATE VIRTUAL TABLE description_search USING fts5(
                    words, content = '', contentless_delete = 1, tokenize = '\(searchTokenizer)'
                );
                """)
        for (event, row) in [("INSERT", "NEW"), ("UPDATE OF words", "NEW"), ("DELETE", "OLD")] {
            let name = event.prefix { $0 != " " }.lowercased()
            // 'own' comes before 'written', so the first is the one that stands.
            try db.execute(
                sql: """
                    CREATE TRIGGER item_descriptions_\(name) AFTER \(event) ON item_descriptions BEGIN
                        DELETE FROM description_search
                        WHERE rowid = (SELECT rid FROM items WHERE id = \(row).item_id);
                        INSERT INTO description_search (rowid, words)
                        SELECT i.rid, d.words FROM items i JOIN item_descriptions d ON d.item_id = i.id
                        WHERE i.id = \(row).item_id AND d.words IS NOT NULL
                            AND d.layer = (SELECT MIN(layer) FROM item_descriptions
                                           WHERE item_id = \(row).item_id);
                    END;
                    """)
        }
        // By the foreign key the rows go after their item, when its `rid` cannot be asked any more.
        try db.execute(
            sql: """
                CREATE TRIGGER description_search_delete AFTER DELETE ON items BEGIN
                    DELETE FROM description_search WHERE rowid = OLD.rid;
                END;
                """)
    }
}
