import Foundation
import GRDB

extension Schema {
    /// The pages of a saved PDF and the words on them (API 1.1.0).
    ///
    /// Three empty tables and a small index over the PDFs there are, so the migration is quick for
    /// every library; those PDFs are taken up afterwards, one by one (`IngestWorker.backlogLoop`). `item_pages` says what
    /// a PDF turned out to be, `page_text` holds the words of each page and `page_search` finds
    /// them: an index beside that table that keeps no second copy of the text. A page's number in both
    /// (`rid`) holds its item's, so a search knows the item without reading the page's words. All of it is read
    /// from the file and can be read again, so it is no part of the change feed or of undo: an item
    /// that goes takes its rows along by the foreign key, and one that comes back is read again.
    /// The format version stays: an older Squurl refuses a library with a migration it does not
    /// know.
    static func v19PDFPages(_ db: Database) throws {
        try db.execute(
            sql: """
                CREATE INDEX items_pdf ON items(rid) WHERE mime = 'application/pdf';

                CREATE TABLE item_pages (
                    item_id TEXT PRIMARY KEY NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    state TEXT NOT NULL
                        CHECK (state IN ('ready', 'locked', 'unreadable', 'aside', 'again')),
                    pages INTEGER NOT NULL DEFAULT 0 CHECK (pages >= 0),
                    sizes TEXT NOT NULL DEFAULT '[]',
                    text_pages INTEGER NOT NULL DEFAULT 0,
                    text_length INTEGER NOT NULL DEFAULT 0,
                    text_done INTEGER NOT NULL DEFAULT 0,
                    deaths INTEGER NOT NULL DEFAULT 0,
                    died_on TEXT
                ) WITHOUT ROWID;

                CREATE TABLE page_text (
                    rid INTEGER PRIMARY KEY CHECK (rid % \(pagesApart) = page),
                    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    page INTEGER NOT NULL CHECK (page >= 1),
                    truncated INTEGER NOT NULL DEFAULT 0,
                    text TEXT NOT NULL,
                    UNIQUE (item_id, page)
                );
                CREATE VIRTUAL TABLE page_search USING fts5(
                    text, content = 'page_text', content_rowid = 'rid',
                    tokenize = '\(searchTokenizer)'
                );
                CREATE TRIGGER page_text_insert AFTER INSERT ON page_text BEGIN
                    INSERT INTO page_search (rowid, text) VALUES (NEW.rid, NEW.text);
                END;
                CREATE TRIGGER page_text_delete AFTER DELETE ON page_text BEGIN
                    INSERT INTO page_search (page_search, rowid, text)
                    VALUES ('delete', OLD.rid, OLD.text);
                END;
                CREATE TRIGGER page_text_update AFTER UPDATE ON page_text BEGIN
                    INSERT INTO page_search (page_search, rowid, text)
                    VALUES ('delete', OLD.rid, OLD.text);
                    INSERT INTO page_search (rowid, text) VALUES (NEW.rid, NEW.text);
                END;
                """)
    }

    /// `page_text.rid` is the item's `rid` times this, plus the page.
    static let pagesApart = 100_000
}
