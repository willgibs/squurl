import Foundation
import GRDB

extension Schema {
    /// A text search finds an item by the page it was saved from (`source_url`), as the mock
    /// has always done and as `v6_link_url` made it do for a link's own address.
    ///
    /// The search index's `source` column gains the address; the two triggers that fill it are
    /// replaced, and every row with a source address is re-indexed in one set-based statement.
    /// No column changes, so the format version stays.
    static func v7SourceSearch(_ db: Database) throws {
        try db.execute(
            sql: """
                DROP TRIGGER item_search_insert;
                DROP TRIGGER item_search_update;
                CREATE TRIGGER item_search_insert AFTER INSERT ON items BEGIN
                    INSERT INTO item_search (rowid, title, note, body, source)
                    VALUES (
                        NEW.rid, NEW.title, NEW.note,
                        (SELECT group_concat(text, ' ') FROM item_text WHERE item_id = NEW.id),
                        concat_ws(' ', NEW.source_title, NEW.source_url, NEW.author,
                                  NEW.original_name, NEW.url)
                    );
                END;
                CREATE TRIGGER item_search_update
                AFTER UPDATE OF title, note, source_title, source_url, author, original_name, url
                ON items BEGIN
                    UPDATE item_search
                    SET title = NEW.title, note = NEW.note,
                        source = concat_ws(' ', NEW.source_title, NEW.source_url, NEW.author,
                                           NEW.original_name, NEW.url)
                    WHERE rowid = NEW.rid;
                END;
                UPDATE item_search
                    SET source = (
                        SELECT concat_ws(' ', source_title, source_url, author, original_name, url)
                        FROM items WHERE rid = item_search.rowid)
                    WHERE rowid IN (SELECT rid FROM items WHERE source_url IS NOT NULL);
                """)
    }
}
