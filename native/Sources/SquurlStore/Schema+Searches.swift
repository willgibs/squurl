import Foundation
import GRDB

extension Schema {
    /// The searches somebody kept, each under a name (API 1.1.0).
    ///
    /// `conditions` is the contract's list as JSON, a tag and a collection with the name it had when
    /// the search was kept. What a condition names has no foreign key: a search outlives the tag it
    /// asks for, says so, and is whole again when the deletion is undone. A condition that this
    /// version does not know is left as it is written.
    ///
    /// The table begins empty and no row that is there changes, so the migration is quick for every
    /// library. The format version stays: an older Squurl refuses a library with a migration it does
    /// not know.
    static func v22Searches(_ db: Database) throws {
        try db.execute(
            sql: """
                CREATE TABLE searches (
                    id TEXT PRIMARY KEY NOT NULL,
                    name TEXT NOT NULL CHECK (name <> ''),
                    position REAL NOT NULL,
                    words TEXT CHECK (words <> ''),
                    conditions TEXT NOT NULL,
                    sort TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL
                );
                """)
    }
}
