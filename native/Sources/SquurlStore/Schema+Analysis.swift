import Foundation
import GRDB

extension Schema {
    /// What reading an item's picture on this Mac found (API 0.7.0).
    ///
    /// One row per analysed item: done or failed, with the method of each kept result. The text
    /// itself goes to `item_text` (source `ocr`), which `item_search.body` already indexes, and
    /// the picture's vector to `embeddings` under a `models` row named by its method. An item
    /// with a picture and no row here is pending; nothing is analysed during the migration, so
    /// a library from before it is picked up by the queue afterwards. Derived data like
    /// `item_colors`: rev 0, outside the change feed. No ordinary column changes, so the format
    /// version stays.
    static func v9Analysis(_ db: Database) throws {
        try db.execute(
            sql: """
                CREATE TABLE item_analysis (
                    item_id TEXT PRIMARY KEY NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    state TEXT NOT NULL CHECK (state IN ('done', 'failed')),
                    text_method TEXT,
                    text_length INTEGER NOT NULL DEFAULT 0,
                    text_truncated INTEGER NOT NULL DEFAULT 0,
                    languages TEXT NOT NULL DEFAULT '',
                    tags TEXT,
                    tags_method TEXT,
                    vector_method TEXT,
                    error TEXT,
                    analyzed_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL DEFAULT 0
                ) WITHOUT ROWID;
                """)
    }
}
