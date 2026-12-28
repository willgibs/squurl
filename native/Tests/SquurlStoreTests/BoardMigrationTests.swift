import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// v16_boards on a library made before it: `board_nodes` is built again so that a thing outlives
/// its item and its frame, and nothing that was in it is lost.
@Suite struct BoardMigrationTests {
    static let board = "brd_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"
    static func node(_ last: Character) -> String { "nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4\(last)" }
    static let item = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"

    /// A library as the version before wrote it, with things in the two tables nothing wrote yet.
    private func older(_ dir: TempDir) throws -> DatabaseQueue {
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v15_search_composed")
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items (id, kind, added_at, updated_at, rev) VALUES (?, 'note', 1, 2, 1);
                    """, arguments: [Self.item])
            try db.execute(
                sql: """
                    INSERT INTO boards (id, name, position, viewport, created_at, updated_at, rev)
                    VALUES (?, 'Kept', 3.5, '{"zoom":2}', 10, 11, 12)
                    """, arguments: [Self.board])
            // The held thing first, as a table keeps no promise about order.
            for (id, parent, kind, item) in [
                (Self.node("F"), nil, "frame", nil),
                (Self.node("A"), Self.node("F"), "item", Self.item),
                (Self.node("B"), nil, "sticker", nil as String?),
            ] {
                try db.execute(
                    sql: """
                        INSERT INTO board_nodes
                            (id, board_id, parent_id, kind, item_id, x, y, w, h, rotation, z, locked,
                             data, created_at, updated_at, rev)
                        VALUES (?, ?, ?, ?, ?, 1.25, -2.5, 30, 40, 15.5, 7.125, 1, '{"k":1}', 5, 6, 9)
                        """, arguments: [id, Self.board, parent, kind, item])
            }
        }
        return queue
    }

    @Test func everythingInTheUnusedTablesIsThereAfter() throws {
        let dir = try TempDir()
        let queue = try older(dir)
        let read = { (table: String) in
            try queue.read { db in
                try Row.fetchAll(db, sql: "SELECT * FROM \(table) ORDER BY id").map {
                    Dictionary(uniqueKeysWithValues: $0.map { ($0.0, $0.1) })
                }
            }
        }
        let (boards, things) = (try read("boards"), try read("board_nodes"))
        #expect(things.count == 3 && things.allSatisfy { $0.count == 16 })
        try Schema.migrator().migrate(queue)
        let thingsAfter = try read("board_nodes")
        // The things gained what they are there for, and none says so yet.
        #expect(thingsAfter.map { $0.filter { $0.key != "take" } } == things)
        #expect(thingsAfter.allSatisfy { $0["take"] == .null })
        // The boards gained who trashed them, and nobody has.
        let after = try read("boards")
        #expect(
            after.map { $0.filter { !$0.key.hasPrefix("trashed_by") } } == boards)
        #expect(after[0]["trashed_by"] == .null)
        let (broken, whole, indexes) = try queue.read { db in
            (
                try Row.fetchAll(db, sql: "PRAGMA foreign_key_check").count,
                try String.fetchAll(db, sql: "PRAGMA integrity_check"),
                try db.indexes(on: "board_nodes").map(\.name).filter { !$0.hasPrefix("sqlite_") }
            )
        }
        #expect(broken == 0 && whole == ["ok"])
        #expect(
            indexes.sorted() == ["board_nodes_board", "board_nodes_item", "board_nodes_parent"])
    }

    @Test func aThingOutlivesItsItemAndItsFrame() throws {
        let dir = try TempDir()
        let queue = try older(dir)
        try Schema.migrator().migrate(queue)
        // What the database itself does, whoever deletes the row: the write path does it first.
        let rules = try queue.read { db in
            try Row.fetchAll(db, sql: "PRAGMA foreign_key_list(board_nodes)").map {
                "\($0["from"] as String) \($0["table"] as String) \($0["on_delete"] as String)"
            }.sorted()
        }
        #expect(
            rules == [
                "board_id boards CASCADE", "item_id items SET NULL",
                "parent_id board_nodes SET NULL",
            ])
        let left = try queue.write { db in
            try db.execute(sql: "DELETE FROM items")
            try db.execute(sql: "DELETE FROM board_nodes WHERE kind = 'frame'")
            return try Row.fetchAll(
                db, sql: "SELECT id, item_id, parent_id FROM board_nodes ORDER BY id")
        }
        #expect(left.map { $0["id"] as String } == [Self.node("A"), Self.node("B")])
        #expect(left.allSatisfy { $0["item_id"] == nil && $0["parent_id"] == nil })
    }

    /// A row no command of this version wrote is shown as a thing of no kind it knows, and can be
    /// moved without losing what it is.
    @Test func aThingOfAnUnknownKindKeepsWhatItIs() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (change, _, _) = try await store.createBoard { _ in ("Later", ()) }
        let id = Self.node("S")
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO board_nodes (id, board_id, kind, x, y, w, h, z, data, created_at,
                                             updated_at, rev)
                    VALUES (?, ?, 'sticker', 1, 2, 30, 40, 1, '{"shape":"star"}', 0, 0, 0)
                    """, arguments: [id, change.id.rawValue])
        }
        let node = try #require(try await store.board(change.id)?.nodes.first)
        #expect(node == API.BoardNode(id: NodeID(unchecked: id), x: 1, y: 2, w: 30, h: 40, z: 1))
        let moved = try await store.editBoard(change.id, command: "boards.applyOps") { draft in
            var node = draft.thing(NodeID(unchecked: id))!
            node.x = 100
            draft.put(node)
        }
        #expect(moved.change.nodes.map(\.x) == [100])
        let kept = try await store.pool.read { db in
            try String.fetchOne(
                db, sql: "SELECT kind || ' ' || data FROM board_nodes WHERE id = ?", arguments: [id]
            )
        }
        #expect(kept == #"sticker {"shape":"star"}"#)
    }
}
