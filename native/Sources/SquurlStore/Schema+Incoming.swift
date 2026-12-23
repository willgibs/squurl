import Foundation
import GRDB

extension Schema {
    /// The files adds are bringing into `originals/`, each from before it has its name until the
    /// commit that names it (LibraryStore+Incoming.swift). `boot` is the start of the Mac it was
    /// written under. Empty whenever nothing is being added. No row that is there changes.
    static func v18Incoming(_ db: Database) throws {
        try db.execute(
            sql: """
                CREATE TABLE incoming (
                    path TEXT PRIMARY KEY NOT NULL,
                    sha256 TEXT NOT NULL,
                    byte_size INTEGER NOT NULL,
                    boot TEXT NOT NULL
                ) WITHOUT ROWID;
                """)
    }
}
