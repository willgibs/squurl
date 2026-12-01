import Foundation
import GRDB

extension Schema {
    /// Deleting forever (API 0.8.0).
    ///
    /// `activity.cannot_undo` marks what `history.undo` refuses: a deletion itself
    /// (`deleted_forever`) and every earlier activity that changed a deleted item
    /// (`needs_deleted_item`, its journal emptied). `activity.deleted` counts a deletion's items.
    /// `pending_removals` holds library-relative paths whose files are still to be removed: written
    /// in the deletion's transaction, cleared once the file is gone, retried when the library
    /// opens. The feed's floor (`settings` key `feed.floor`) is the newest deletion marker removed
    /// from the change feed; an older cursor has missed it. Only new nullable columns and a
    /// bookkeeping table, so the format version stays.
    static func v10Trash(_ db: Database) throws {
        try db.execute(
            sql: """
                ALTER TABLE activity ADD COLUMN cannot_undo TEXT;
                ALTER TABLE activity ADD COLUMN deleted INTEGER;
                CREATE INDEX activity_at ON activity(at);
                CREATE INDEX changes_entity ON changes(entity, entity_id);
                CREATE TABLE pending_removals (
                    path TEXT PRIMARY KEY NOT NULL,
                    since INTEGER NOT NULL
                ) WITHOUT ROWID;
                """)
    }
}
