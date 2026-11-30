import Foundation
import GRDB

extension Schema {
    /// Core API 0.5.0: `items.url`, the address a link item (kinds url and post) is, kept apart
    /// from `source_url` (where it was found), and found by a text search.
    ///
    /// Existing links get it from what the store holds: their duplicate key (`url:<url>`, the
    /// input's address as given), which every link added through the command bus has, else their
    /// `source_url`. Only the command bus has ever made links, so the fallback is for a library
    /// written by hand. Both are set-based statements, one pass over the table.
    ///
    /// The search index's `source` column gains the address; the two triggers that fill it are
    /// replaced and only link rows are re-indexed. Older builds read the table fine (a new
    /// nullable column), so the format version stays.
    static func v6LinkURL(_ db: Database) throws {
        try db.execute(
            sql: """
                ALTER TABLE items ADD COLUMN url TEXT;
                UPDATE items SET url = CASE
                        WHEN content_key LIKE 'url:%' THEN substr(content_key, 5)
                        ELSE source_url
                    END
                    WHERE kind IN ('url', 'post');

                DROP TRIGGER item_search_insert;
                DROP TRIGGER item_search_update;
                CREATE TRIGGER item_search_insert AFTER INSERT ON items BEGIN
                    INSERT INTO item_search (rowid, title, note, body, source)
                    VALUES (
                        NEW.rid, NEW.title, NEW.note,
                        (SELECT group_concat(text, ' ') FROM item_text WHERE item_id = NEW.id),
                        concat_ws(' ', NEW.source_title, NEW.author, NEW.original_name, NEW.url)
                    );
                END;
                CREATE TRIGGER item_search_update
                AFTER UPDATE OF title, note, source_title, author, original_name, url ON items BEGIN
                    UPDATE item_search
                    SET title = NEW.title, note = NEW.note,
                        source = concat_ws(' ', NEW.source_title, NEW.author, NEW.original_name, NEW.url)
                    WHERE rowid = NEW.rid;
                END;
                UPDATE item_search
                    SET source = (
                        SELECT concat_ws(' ', source_title, author, original_name, url)
                        FROM items WHERE rid = item_search.rowid)
                    WHERE rowid IN (SELECT rid FROM items WHERE url IS NOT NULL);
                """)
    }
}
