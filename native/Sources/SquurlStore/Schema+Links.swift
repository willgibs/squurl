import Foundation
import GRDB

extension Schema {
    /// Core API 0.5.0: `items.url`, the address a link item (kinds url and post) is, kept apart
    /// from `source_url` (where it was found).
    ///
    /// Existing links get it from what the store holds: their duplicate key (`url:<url>`), which
    /// every link added through the command bus has, else their `source_url`, which is the link's
    /// own address unless a page was given with it. A link with neither keeps no `url`.
    ///
    /// Older builds read the table fine (a new nullable column), so the format version stays.
    static func v6LinkURL(_ db: Database) throws {
        try db.execute(
            sql: """
                ALTER TABLE items ADD COLUMN url TEXT;
                UPDATE items SET url = CASE
                        WHEN content_key LIKE 'url:%' THEN substr(content_key, 5)
                        ELSE source_url
                    END
                    WHERE kind IN ('url', 'post');
                """)
    }
}
