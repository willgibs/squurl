import Foundation
import GRDB

extension Schema {
    /// Who moved an item to the trash, and what an undo reversed (API 0.16.0).
    ///
    /// An item in the trash keeps the client that moved it there (`trashed_by`, its id, with the
    /// `trashed_by_name` and `trashed_by_kind` it had then), set and cleared with `trashed_at`. An
    /// undo keeps the command and sentence of the activity it reversed (`undoes_command`,
    /// `undoes_summary`), copied when it was recorded. All stay NULL on older rows: nothing is
    /// filled in afterwards. Only new nullable columns, so the format version stays.
    static func v13WhoAndTwins(_ db: Database) throws {
        try db.execute(
            sql: """
                ALTER TABLE items ADD COLUMN trashed_by TEXT;
                ALTER TABLE items ADD COLUMN trashed_by_name TEXT;
                ALTER TABLE items ADD COLUMN trashed_by_kind TEXT;
                ALTER TABLE activity ADD COLUMN undoes_command TEXT;
                ALTER TABLE activity ADD COLUMN undoes_summary TEXT;
                """)
    }
}
