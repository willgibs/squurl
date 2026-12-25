import Foundation
import GRDB

extension Schema {
    /// Boards are written from here on (API 1.1.0; docs/adr/0014-boards-in-1-0.md).
    ///
    /// `boards` and `board_nodes` have stood in the schema since v1 with nothing writing them, and
    /// as they stood a thing on a board went with its item and with the frame that held it. Now
    /// both references are cleared instead: an item deleted forever leaves its place, empty, and a
    /// frame that is removed leaves what it held. SQLite cannot change a foreign key in place, so
    /// `board_nodes` is built again with every column it had and every row in it. The new table names
    /// itself by the name it will have: Apple's SQLite does not rewrite a table's reference to
    /// itself when the table is renamed (`legacy_alter_table`). GRDB runs a migration with foreign
    /// keys off and checks them all before it commits.
    ///
    /// A board in the trash keeps who put it there, as an item does (v13), and an activity how many
    /// boards it deleted forever. The format version stays: an older Squurl refuses a library with
    /// a migration it does not know.
    static func v16Boards(_ db: Database) throws {
        let columns = """
            id, board_id, parent_id, kind, item_id, x, y, w, h, rotation, z, locked, data, \
            created_at, updated_at, rev
            """
        try db.execute(
            sql: """
                CREATE TABLE board_nodes_v16 (
                    id TEXT PRIMARY KEY NOT NULL,
                    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
                    parent_id TEXT REFERENCES board_nodes(id) ON DELETE SET NULL,
                    kind TEXT NOT NULL,
                    item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
                    x REAL NOT NULL DEFAULT 0,
                    y REAL NOT NULL DEFAULT 0,
                    w REAL NOT NULL DEFAULT 0,
                    h REAL NOT NULL DEFAULT 0,
                    rotation REAL NOT NULL DEFAULT 0,
                    z REAL NOT NULL DEFAULT 0,
                    locked INTEGER NOT NULL DEFAULT 0,
                    data TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    rev INTEGER NOT NULL
                );
                INSERT INTO board_nodes_v16 (\(columns)) SELECT \(columns) FROM board_nodes;
                DROP TABLE board_nodes;
                ALTER TABLE board_nodes_v16 RENAME TO board_nodes;
                CREATE INDEX board_nodes_board ON board_nodes(board_id, z);
                CREATE INDEX board_nodes_item ON board_nodes(item_id) WHERE item_id IS NOT NULL;
                CREATE INDEX board_nodes_parent ON board_nodes(parent_id) WHERE parent_id IS NOT NULL;

                ALTER TABLE boards ADD COLUMN trashed_by TEXT;
                ALTER TABLE boards ADD COLUMN trashed_by_name TEXT;
                ALTER TABLE boards ADD COLUMN trashed_by_kind TEXT;
                CREATE INDEX boards_trashed ON boards(trashed_at) WHERE trashed_at IS NOT NULL;
                ALTER TABLE activity ADD COLUMN deleted_boards INTEGER;
                """)
    }

    /// References that name a row and are cleared when it goes: (child table, child column). Nobody
    /// edits by clearing one or by putting it back, so it leaves the child's `rev` (its last edit)
    /// alone, and undo never refuses because of one (`RowOp.link`). The write path clears them
    /// itself, before the database would.
    static func links(to table: String) -> [(table: String, column: String)] {
        switch table {
        case "items": [("board_nodes", "item_id")]
        case "board_nodes": [("board_nodes", "parent_id")]
        default: []
        }
    }

    /// Whether a column of a table is one of these. An undo takes both names from the journal that is
    /// stored in the library.
    static func isLink(_ table: String, _ column: String) -> Bool {
        ["items", "board_nodes"].contains { links(to: $0).contains { $0 == (table, column) } }
    }
}
