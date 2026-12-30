import Foundation
import GRDB
import SQLite3
import SquurlModels

// The order `ItemSort.byLikeness` (packages/api/README.md, "By likeness"). The store holds what the
// pictures are compared by and lays a list out by the places it is given; the walk that gives them is
// the core's (`LikenessWalk`).

/// A picture that was read, and when: read again, it is another picture.
public struct ReadPicture: Sendable, Equatable {
    public var rid: Int64
    public var id: String
    public var readAt: Int64
}

extension LibraryStore {
    /// The pictures outside the Trash that have a vector of the method most of them have, and that
    /// method and length; nil when none has one.
    public func picturesWithLook() async throws -> (
        method: String, dimension: Int, pictures: [ReadPicture]
    )? {
        try await pool.read { db in
            // `item_analysis` names the method too: its rows are small, and the vectors are not.
            guard
                let most = try Row.fetchOne(
                    db,
                    sql: """
                        SELECT a.vector_method AS method, m.dims AS dims
                        FROM item_analysis a JOIN models m ON m.id = a.vector_method
                        WHERE a.state = 'done'
                        GROUP BY a.vector_method ORDER BY COUNT(*) DESC, a.vector_method DESC
                        LIMIT 1
                        """)
            else { return nil }
            let method: String = most["method"]
            var pictures: [ReadPicture] = []
            try Self.eachRow(
                db,
                """
                SELECT items.rid, items.id, a.analyzed_at
                FROM items JOIN item_analysis a ON a.item_id = items.id
                WHERE a.state = 'done' AND a.vector_method = ? AND items.trashed_at IS NULL
                ORDER BY items.id
                """, [method]
            ) { row in
                pictures.append(
                    ReadPicture(
                        rid: sqlite3_column_int64(row, 0),
                        id: String(decoding: Self.bytes(row, 1), as: UTF8.self),
                        readAt: sqlite3_column_int64(row, 2)))
            }
            return (method, most["dims"], pictures)
        }
    }

    /// Hands over the stored vectors of `pictures`, one after another, with each one's place in the
    /// list; one that has gone meanwhile is left out. The bytes are SQLite's own, for as long as
    /// `body` runs.
    public func eachLook(
        of pictures: [ReadPicture], method: String,
        _ body: @escaping @Sendable (Int, UnsafeRawBufferPointer) throws -> Void
    ) async throws {
        try await pool.read { db in
            let statement = try db.makeStatement(
                sql: "SELECT vector FROM embeddings WHERE item_id = ? AND model_id = ?")
            for (at, picture) in pictures.enumerated() {
                try Self.eachRow(db, statement, [picture.id, method]) { row in
                    guard let bytes = sqlite3_column_blob(row, 0) else { return }
                    let count = Int(sqlite3_column_bytes(row, 0))
                    try body(at, UnsafeRawBufferPointer(start: bytes, count: count))
                }
            }
        }
    }

    /// Every item `filter` admits (its color aside) in the order `byLikeness`: by `places`, those
    /// that have none at the end, the newest first.
    static func byLikeness(
        _ db: Database, _ filter: ItemFilter, places: [Int64: Int64]
    ) throws -> [KeptOrder.Entry] {
        let matching = try matching(db, filter)
        var found: [(entry: KeptOrder.Entry, id: String)] = []
        try eachRow(
            db,
            """
            SELECT items.rid, items.id, added_at
            FROM \(matching.source) WHERE \(matching.clause)
            """, matching.arguments
        ) { row in
            let rid = sqlite3_column_int64(row, 0)
            found.append(
                (
                    KeptOrder.Entry(
                        rid: rid, place: places[rid] ?? .max,
                        addedAt: sqlite3_column_int64(row, 2)),
                    String(decoding: bytes(row, 1), as: UTF8.self)
                ))
        }
        return ranked(found.sorted { ListOrder.placed.comes($0, before: $1) }.map(\.entry))
    }

    /// The same entries, each with its rank in this list for its place. A cursor holds a place, and
    /// one among all pictures would tell a client how many stand between that it may not see.
    static func ranked(_ entries: [KeptOrder.Entry]) -> [KeptOrder.Entry] {
        entries.enumerated().map { rank, entry in
            KeptOrder.Entry(rid: entry.rid, place: Int64(rank), addedAt: entry.addedAt)
        }
    }
}
