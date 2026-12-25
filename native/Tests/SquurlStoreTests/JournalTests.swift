import Foundation
import GRDB
import Testing

@testable import SquurlStore

/// How a journal is stored: what comes back is what was recorded, in the order it was.
@Suite struct JournalTests {
    static func move(_ id: String, _ set: SQLRow, from expect: SQLRow) -> RowOp {
        .update(table: "board_nodes", key: ["id": .text(id)], set: set, expect: expect)
    }

    private func stored(_ ops: [RowOp]) throws -> [RowOp] {
        try JSONDecoder().decode([RowOp].self, from: JSONEncoder().encode(ops))
    }

    @Test func runsOfMovesAreStoredTogetherAndComeBackOneByOne() throws {
        let ops: [RowOp] = [
            Self.move(
                "a", ["x": .real(1.25), "y": .int(2)], from: ["x": .int(0), "y": .real(-0.5)]),
            Self.move("b", ["x": .int(3), "y": .int(4)], from: ["x": .int(5), "y": .int(6)]),
            // Other columns, another table, another kind of operation: each ends the run.
            Self.move("a", ["parent_id": .null], from: ["parent_id": .text("f")]),
            .update(
                table: "items", key: ["id": .text("i")], set: ["title": .text("n")],
                expect: ["title": .null]),
            Self.move("c", ["x": .int(1), "y": .int(1)], from: ["x": .int(0), "y": .int(0)]),
            .insert(table: "board_nodes", row: ["id": .text("d"), "x": .real(0.1)]),
            .delete(table: "board_nodes", key: ["id": .text("e")]),
            .link(
                table: "board_nodes", key: ["id": .text("c")], column: "item_id", to: .text("itm_1")
            ),
        ]
        let packed = ops.packed(expecting: true)
        #expect(packed.count == 7)
        #expect(try stored(packed).unpacked() == ops)
        // What was done keeps what it set, not what it found.
        let forward = try stored(ops.packed(expecting: false)).unpacked()
        #expect(forward.count == ops.count)
        #expect(forward[1] == Self.move("b", ["x": .int(3), "y": .int(4)], from: [:]))
    }

    @Test func aJournalWrittenBeforeReadsAsItDid() throws {
        let old = """
            [{"update":{"table":"items","key":{"id":"i"},"set":{"n":3,"r":2.5,"t":"7","z":null,\
            "b":{"blob":"AQI="},"big":9007199254740993},"expect":{}}}]
            """
        let ops = try JSONDecoder().decode([RowOp].self, from: Data(old.utf8)).unpacked()
        #expect(
            ops == [
                .update(
                    table: "items", key: ["id": .text("i")],
                    set: [
                        "n": .int(3), "r": .real(2.5), "t": .text("7"), "z": .null,
                        "b": .blob(Data([1, 2])), "big": .int(9_007_199_254_740_993),
                    ], expect: [:])
            ])
    }

    @Test func anItemIsFoundWhereverAJournalNamesIt() {
        let id = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"
        let other = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F"
        for journal in [id, "[\"\(other)\",\"\(id)\"]", "itm_\(id)", "é\u{301}\(id)…"] {
            #expect(Journals.namesAny(of: [id], journal), "\(journal)")
        }
        for journal in ["", "itm_", other, String(id.dropLast()), "itm_itm_"] {
            #expect(!Journals.namesAny(of: [id], journal), "\(journal)")
        }
        #expect(!Journals.namesAny(of: [], id))
    }

    /// The names in a journal were written by whoever wrote the library. What an undo puts back by
    /// `link` is one of our references and nothing else.
    @Test func onlyAReferenceIsPutBackAsOne() async throws {
        #expect(
            Schema.isLink("board_nodes", "item_id") && Schema.isLink("board_nodes", "parent_id"))
        #expect(!Schema.isLink("board_nodes", "data") && !Schema.isLink("items", "title"))
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (board, frame, thing) = ("brd_1", "nod_1", "nod_2")
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO boards (id, name, created_at, updated_at, rev)
                    VALUES (?, 'One', 0, 0, 0)
                    """, arguments: [board])
            for (id, kind) in [(frame, "frame"), (thing, "text")] {
                try db.execute(
                    sql: """
                        INSERT INTO board_nodes (id, board_id, kind, x, y, w, h, z, created_at,
                                                 updated_at, rev)
                        VALUES (?, ?, ?, 0, 0, 10, 10, 1, 0, 0, 0)
                        """, arguments: [id, board, kind])
            }
        }
        let client = store.appClientID
        func link(_ column: String) async throws -> (x: Double, parent: String?)? {
            try await store.pool.write { db in
                var tx = WriteTx(db: db, activityID: .generate(), client: client, now: 1)
                try? tx.apply(
                    .link(
                        table: "board_nodes", key: ["id": .text(thing)], column: column,
                        to: .text(frame)))
                return try Row.fetchOne(
                    db, sql: "SELECT x, parent_id FROM board_nodes WHERE id = ?",
                    arguments: [thing]
                ).map { ($0["x"], $0["parent_id"]) }
            }
        }
        let same = try await link("x = 5, parent_id")
        #expect(same?.x == 0 && same?.parent == nil)
        #expect(try await link("parent_id")?.parent == frame)
        try await store.close()
    }
}
