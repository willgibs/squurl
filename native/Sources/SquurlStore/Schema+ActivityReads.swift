import Foundation
import GRDB

extension Schema {
    /// Reads by an agent or the command line (API 0.14.0).
    ///
    /// A read is an activity with `read_calls` (how many commands were merged into it) and
    /// `read_items` (how many items they returned); both stay NULL on every other activity, so a
    /// row is a read exactly when `read_calls` is set. Its journals are empty. Only new nullable
    /// columns, so the format version stays.
    static func v12ActivityReads(_ db: Database) throws {
        try db.execute(
            sql: """
                ALTER TABLE activity ADD COLUMN read_calls INTEGER;
                ALTER TABLE activity ADD COLUMN read_items INTEGER;
                """)
    }
}
