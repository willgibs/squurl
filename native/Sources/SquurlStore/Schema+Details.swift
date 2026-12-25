import Foundation
import GRDB

extension Schema {
    /// The parts of an item's picture somebody pointed at, with words or none (API 1.1.0).
    ///
    /// Where a detail is stands in whole millionths of the picture's width and height, so that what
    /// was written is read back to the digit, also from a journal; `moment` is in thousandths of a
    /// second. A detail is a person's or an agent's work: it is written through the write path, is
    /// in the change feed and in undo, and goes with its item. `detail_search` finds its words: an
    /// index beside the table that keeps no second copy of them, as `page_search` does beside
    /// `page_text`. `item_search` could only take them by being built again.
    ///
    /// Both begin empty and no row that is there changes, so the migration is quick for every
    /// library. The format version stays: an older Squurl refuses a library with a migration it does
    /// not know.
    static func v21Details(_ db: Database) throws {
        try db.execute(
            sql: """
                CREATE TABLE item_details (
                    rid INTEGER PRIMARY KEY,
                    id TEXT NOT NULL UNIQUE,
                    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    x INTEGER NOT NULL CHECK (x >= 0),
                    y INTEGER NOT NULL CHECK (y >= 0),
                    w INTEGER NOT NULL CHECK (w > 0 AND x + w <= \(wholePicture)),
                    h INTEGER NOT NULL CHECK (h > 0 AND y + h <= \(wholePicture)),
                    page INTEGER CHECK (page >= 1),
                    moment INTEGER CHECK (moment >= 0),
                    words TEXT CHECK (words <> ''),
                    made_by TEXT NOT NULL,
                    made_by_name TEXT,
                    made_by_kind TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL
                );
                CREATE INDEX item_details_item ON item_details(item_id, created_at, id);

                CREATE VIRTUAL TABLE detail_search USING fts5(
                    words, content = 'item_details', content_rowid = 'rid',
                    tokenize = '\(searchTokenizer)'
                );
                CREATE TRIGGER item_details_insert AFTER INSERT ON item_details
                WHEN NEW.words IS NOT NULL BEGIN
                    INSERT INTO detail_search (rowid, words) VALUES (NEW.rid, NEW.words);
                END;
                CREATE TRIGGER item_details_delete AFTER DELETE ON item_details
                WHEN OLD.words IS NOT NULL BEGIN
                    INSERT INTO detail_search (detail_search, rowid, words)
                    VALUES ('delete', OLD.rid, OLD.words);
                END;
                CREATE TRIGGER item_details_update AFTER UPDATE OF words ON item_details BEGIN
                    INSERT INTO detail_search (detail_search, rowid, words)
                    SELECT 'delete', OLD.rid, OLD.words WHERE OLD.words IS NOT NULL;
                    INSERT INTO detail_search (rowid, words)
                    SELECT NEW.rid, NEW.words WHERE NEW.words IS NOT NULL;
                END;
                """)
    }

    /// A picture's whole width, or its whole height, as `item_details` counts them.
    static let wholePicture = 1_000_000
}
