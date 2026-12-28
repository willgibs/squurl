import Foundation
import GRDB

extension Schema {
    /// What a picture is on a board for (API 1.1.0): the contract's `BoardTake` as JSON, null where
    /// nothing is said. A column of its own rather than a part of `data`, since an undo takes back
    /// whole columns: a crop and what the picture is for are said apart, and are undone apart.
    ///
    /// The column is added empty and no row that is there changes, so the migration is quick for every
    /// library. The format version stays: an older Squurl refuses a library with a migration it does
    /// not know, so it cannot lose what it would not show.
    static func v24BoardTakes(_ db: Database) throws {
        try db.execute(sql: "ALTER TABLE board_nodes ADD COLUMN take TEXT")
    }
}
