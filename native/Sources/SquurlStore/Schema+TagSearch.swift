import Foundation
import GRDB

extension Schema {
    /// How `item_search` splits and folds words: the one definition it and `items.matches`'s
    /// scratch table are built from. Changing it needs a migration that rebuilds `item_search`.
    static let searchTokenizer = "unicode61 remove_diacritics 2"

    /// A text search finds an item by the names of its tags (API 0.6.0).
    ///
    /// An FTS5 table cannot gain a column, so `item_search` is rebuilt with a fifth column,
    /// `tags`, and every item is indexed again in one set-based statement. Triggers keep the
    /// column in step: tagging and untagging an item (a deleted tag's rows go by cascade, which
    /// fires them too) and renaming a tag. A search still reads the index only. No ordinary
    /// column changes, so the format version stays.
    static func v8TagSearch(_ db: Database) throws {
        let source = "concat_ws(' ', source_title, source_url, author, original_name, url)"
        let body = "(SELECT group_concat(text, ' ') FROM item_text WHERE item_id = items.id)"
        let tags = """
            (SELECT group_concat(g.name, ' ') FROM item_tags t JOIN tags g ON g.id = t.tag_id
             WHERE t.item_id = items.id)
            """
        try db.execute(
            sql: """
                DROP TRIGGER item_search_insert;
                DROP TRIGGER item_search_update;
                DROP TRIGGER item_search_delete;
                DROP TRIGGER item_text_insert;
                DROP TRIGGER item_text_update;
                DROP TRIGGER item_text_delete;
                DROP TABLE item_search;
                CREATE VIRTUAL TABLE item_search USING fts5(
                    title, note, body, source, tags,
                    tokenize = '\(searchTokenizer)'
                );
                INSERT INTO item_search (rowid, title, note, body, source, tags)
                    SELECT rid, title, note, \(body), \(source), \(tags) FROM items;

                CREATE TRIGGER item_search_insert AFTER INSERT ON items BEGIN
                    INSERT INTO item_search (rowid, title, note, body, source, tags)
                    SELECT rid, title, note, \(body), \(source), \(tags)
                    FROM items WHERE rid = NEW.rid;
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
                CREATE TRIGGER item_search_delete AFTER DELETE ON items BEGIN
                    DELETE FROM item_search WHERE rowid = OLD.rid;
                END;
                """)
        // The text an item's body comes from, and the tags its `tags` column comes from: each
        // change re-reads the item's whole list (an item has few of either).
        for (table, column, event, row) in [
            ("item_text", "body", "INSERT", "NEW"), ("item_text", "body", "UPDATE", "NEW"),
            ("item_text", "body", "DELETE", "OLD"), ("item_tags", "tags", "INSERT", "NEW"),
            ("item_tags", "tags", "DELETE", "OLD"),
        ] {
            let value = column == "body" ? body : tags
            try db.execute(
                sql: """
                    CREATE TRIGGER \(table)_\(event.lowercased()) AFTER \(event) ON \(table) BEGIN
                        UPDATE item_search SET \(column) = (SELECT \(value) FROM items
                                                           WHERE id = \(row).item_id)
                        WHERE rowid = (SELECT rid FROM items WHERE id = \(row).item_id);
                    END;
                    """)
        }
        try db.execute(
            sql: """
                CREATE TRIGGER item_tags_update AFTER UPDATE OF item_id, tag_id ON item_tags BEGIN
                    UPDATE item_search SET tags = (SELECT \(tags) FROM items WHERE rid = item_search.rowid)
                    WHERE rowid IN (SELECT rid FROM items WHERE id IN (OLD.item_id, NEW.item_id));
                END;
                CREATE TRIGGER tags_rename_search AFTER UPDATE OF name ON tags BEGIN
                    UPDATE item_search SET tags = (SELECT \(tags) FROM items WHERE rid = item_search.rowid)
                    WHERE rowid IN (SELECT i.rid FROM item_tags t JOIN items i ON i.id = t.item_id
                                    WHERE t.tag_id = NEW.id);
                END;
                """)
    }
}
