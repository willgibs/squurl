import Foundation
import GRDB

extension Schema {
    /// A link carries a picture of its page (API 1.1.0).
    ///
    /// The picture itself needs no new column: the link's `original_path` names it, and until now
    /// no link saved by its address had one. `left_pictures` holds the files of pictures that were
    /// taken away and that no row names, since when: an undo can bring one back for as long as the
    /// activity that took it away is kept, and after that the file goes. The files of an undone add
    /// whose journal had to be emptied are listed there too, and go the same way. No row that is there
    /// changes. The format version stays: an older Squurl refuses a library with a migration it
    /// does not know.
    static func v17LinkPictures(_ db: Database) throws {
        try db.execute(
            sql: """
                CREATE TABLE left_pictures (
                    path TEXT PRIMARY KEY NOT NULL,
                    item_id TEXT NOT NULL,
                    since INTEGER NOT NULL
                ) WITHOUT ROWID;
                CREATE INDEX left_pictures_item ON left_pictures(item_id);
                """)
    }
}
