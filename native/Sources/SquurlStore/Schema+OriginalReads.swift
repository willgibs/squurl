import Foundation
import GRDB

extension Schema {
    /// What each original was when Squurl last read what it knows of it.
    ///
    /// The file is the person's to edit, also while Squurl is closed. Its size and date, kept here as
    /// they were just before it was read, say later whether it may have changed without anything
    /// being opened. `sha256` is what it held then, when that is known; an item's own is unique in the
    /// library, so a save of bytes that another one answers for has none there. `moved` counts the
    /// looks in a row that found another date on the same content, and `turn` how often other content
    /// had taken its place: what was begun on earlier content is not kept (LibraryStore+OriginalReads.swift).
    ///
    /// The table begins empty, so the migration is quick for every library; its rows come quietly
    /// afterwards. All of it is read from the files and can be read again, so it is no part of the
    /// change feed or of undo: an item that goes takes its row along by the foreign key. The format
    /// version stays: an older Squurl refuses a library with a migration it does not know.
    static func v20OriginalReads(_ db: Database) throws {
        try db.execute(
            sql: """
                CREATE TABLE original_reads (
                    item_id TEXT PRIMARY KEY NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                    byte_size INTEGER NOT NULL,
                    modified INTEGER NOT NULL,
                    sha256 TEXT,
                    moved INTEGER NOT NULL DEFAULT 0,
                    turn INTEGER NOT NULL DEFAULT 0
                ) WITHOUT ROWID;
                """)
    }
}
