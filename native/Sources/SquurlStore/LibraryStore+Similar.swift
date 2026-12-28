import Foundation
import GRDB
import SQLite3
import SquurlModels

/// Where `items.similar` starts from.
public enum SimilarStart: Sendable, Equatable {
    /// The item's vector, stored by `method`; only vectors of the same method are compared.
    case vector(method: String, bytes: Data)
    /// The item has a picture that has not been read yet, or whose reading ran out of time.
    case unread
    /// Nothing to compare: the item has no picture of its own, its reading failed, or it gave
    /// no vector.
    case noPicture
}

/// The nearest items to a vector, nearest first, with their distances.
public struct SimilarRows: Sendable {
    public var rows: [LayoutRow]
    /// One per row, in the same order.
    public var distances: [Float]
    /// A picture the filter admits has not been read yet, so the rows may change.
    public var pending: Bool
    /// The item that holds the very file that was asked about; it is the first of the rows.
    public var same: ItemID?
}

extension LibraryStore {
    /// What `items.similar` starts from; nil when the item does not exist. Hidden and trashed
    /// items start like any other.
    public func similarStart(_ id: ItemID) async throws -> SimilarStart? {
        try await pool.read { db in
            guard
                let row = try Row.fetchOne(
                    db,
                    sql: """
                        SELECT items.kind, items.mime, items.original_path, items.ingest_state, a.state,
                               a.vector_method, e.vector, \(Self.isLate) AS late
                        FROM items
                        LEFT JOIN item_analysis a ON a.item_id = items.id
                        LEFT JOIN embeddings e
                            ON e.item_id = items.id AND e.model_id = a.vector_method
                        WHERE items.id = ?
                        """, arguments: [id.rawValue])
            else { return nil }
            guard Self.isAnalysable(row) else { return .noPicture }
            guard let state: String = row["state"] else { return .unread }
            guard state == "done", let method: String = row["vector_method"],
                let bytes: Data = row["vector"]
            else { return row["late"] ? .unread : .noPicture }
            return .vector(method: method, bytes: bytes)
        }
    }

    /// The `limit` items whose vectors of `method` are nearest by `distance`, among the items
    /// `filter` admits, never `id` itself. Without one the vector is that of a picture that is not
    /// saved: an item that holds its file (`sha256`) comes before all others, read or not. One
    /// statement walks every candidate's stored vector and hands its bytes to `distance` where
    /// SQLite holds them (no copy per row), keeping only the nearest `limit` as it goes: an exact
    /// search, no index. Which items are candidates is the same query `queryLayout` runs, and it is
    /// read first: from the vectors SQLite would try every item that words found for each of them.
    /// A color narrows them to the palettes that match it, measured first in the same snapshot. One
    /// snapshot.
    public func nearest(
        to id: ItemID?, sha256: String? = nil, method: String, filter: ItemFilter, limit: Int,
        distance: @escaping @Sendable (UnsafeRawBufferPointer) -> Float?
    ) async throws -> SimilarRows {
        let limit = max(1, min(limit, 200))
        return try await pool.read { db in
            let matching = try Self.matching(db, filter)
            let walk = """
                SELECT items.rid, e.vector, items.id FROM \(matching.source)
                CROSS JOIN embeddings e ON e.item_id = items.id
                WHERE \(matching.clause) AND items.id IS NOT ? AND e.model_id = ?
                """
            let unread = """
                SELECT EXISTS (
                    SELECT 1 FROM \(matching.source)
                    WHERE \(matching.clause) AND items.id IS NOT ? AND \(Self.analysable)
                      AND NOT EXISTS (SELECT 1 FROM item_analysis a WHERE a.item_id = items.id))
                """
            let walkValues = matching.arguments + [id?.rawValue, method]
            let unreadValues = matching.arguments + [id?.rawValue]
            let only = try Self.colorMatchingIDs(db, filter)
            var nearest = try Self.walk(db, walk, walkValues, limit: limit, only: only, distance)
            let same = try sha256.flatMap { sha256 in
                try Row.fetchOne(
                    db,
                    sql: """
                        SELECT items.rid, items.id FROM \(matching.source)
                        WHERE \(matching.clause) AND items.sha256 = ?
                        """, arguments: matching.arguments + [sha256])
            }.map { NearestRows.Near(distance: 0, rid: $0["rid"], id: $0["id"]) }
            if let same, only?.contains(same.id) != false {
                nearest = [same] + nearest.filter { $0.id != same.id }.prefix(limit - 1)
            }
            var layout: [Int64: LayoutRow] = [:]
            if !nearest.isEmpty {
                let marks = Array(repeating: "?", count: nearest.count).joined(separator: ", ")
                for row in try Row.fetchAll(
                    db,
                    sql:
                        """
                        SELECT rid, id, \(LibraryStore.layoutSize), \(LibraryStore.isPage), placeholder
                        FROM items
                        WHERE rid IN (\(marks))
                        """,
                    arguments: StatementArguments(nearest.map(\.rid)))
                {
                    layout[row["rid"]] = LayoutRow(
                        id: ItemID(unchecked: row["id"]), width: row["width"],
                        height: row["height"],
                        placeholder: (row["placeholder"] as Int64?).map {
                            UInt32(truncatingIfNeeded: $0)
                        }, isPage: row["is_page"])
                }
            }
            let found = nearest.compactMap { near in layout[near.rid].map { ($0, near.distance) } }
            let pending = try Bool.fetchOne(db, sql: unread, arguments: unreadValues) ?? false
            return SimilarRows(
                rows: found.map(\.0), distances: found.map(\.1), pending: pending,
                same: found.first.flatMap { $0.0.id.rawValue == same?.id ? $0.0.id : nil })
        }
    }
}

extension LibraryStore {
    /// Steps the walk with SQLite's own calls, reading each row's id and the vector's bytes
    /// where SQLite holds them, and keeps the nearest `limit`.
    fileprivate static func walk(
        _ db: Database, _ sql: String, _ arguments: StatementArguments, limit: Int,
        only: Set<String>?, _ distance: (UnsafeRawBufferPointer) -> Float?
    ) throws -> [NearestRows.Near] {
        let statement = try db.makeStatement(sql: sql)
        try statement.setArguments(arguments)
        let handle = statement.sqliteStatement
        defer { sqlite3_reset(handle) }
        var kept = NearestRows(limit: limit)
        while true {
            let code = sqlite3_step(handle)
            if code == SQLITE_DONE { break }
            guard code == SQLITE_ROW else {
                throw DatabaseError(
                    resultCode: ResultCode(rawValue: code),
                    message: String(cString: sqlite3_errmsg(db.sqliteConnection)), sql: sql)
            }
            guard let bytes = sqlite3_column_blob(handle, 1) else { continue }
            let count = Int(sqlite3_column_bytes(handle, 1))
            func id() -> String { sqlite3_column_text(handle, 2).map { String(cString: $0) } ?? "" }
            if let only, !only.contains(id()) { continue }
            if let measured = distance(UnsafeRawBufferPointer(start: bytes, count: count)) {
                kept.offer(measured, rid: sqlite3_column_int64(handle, 0), id: id())
            }
        }
        return kept.nearestFirst
    }
}

/// The nearest `limit` rows offered so far: a heap with the farthest on top, so a row that is
/// not nearer than it costs one comparison. Distances are equal as answered, rounded to four
/// decimal places, and equal distances are ordered by id, as the mock does.
struct NearestRows {
    struct Near {
        var distance: Float, rid: Int64, id: String
        /// The distance as a client sees it: ten-thousandths, inside 0...2.
        var answered: Int {
            Int(min(20_000, max(0, (Double(distance) * 10_000).rounded())))
        }
    }

    let limit: Int
    private var heap: [Near] = []

    init(limit: Int) {
        self.limit = limit
        heap.reserveCapacity(limit)
    }

    static func isFarther(_ a: Near, _ b: Near) -> Bool {
        a.answered != b.answered ? a.answered > b.answered : a.id > b.id
    }

    mutating func offer(_ distance: Float, rid: Int64, id: String) {
        let near = Near(distance: distance, rid: rid, id: id)
        if heap.count < limit {
            heap.append(near)
            var child = heap.count - 1
            while child > 0, Self.isFarther(heap[child], heap[(child - 1) / 2]) {
                heap.swapAt(child, (child - 1) / 2)
                child = (child - 1) / 2
            }
        } else if Self.isFarther(heap[0], near) {
            heap[0] = near
            var parent = 0
            while true {
                var farthest = parent
                for child in [2 * parent + 1, 2 * parent + 2]
                where child < heap.count && Self.isFarther(heap[child], heap[farthest]) {
                    farthest = child
                }
                if farthest == parent { break }
                heap.swapAt(parent, farthest)
                parent = farthest
            }
        }
    }

    var nearestFirst: [Near] { heap.sorted { Self.isFarther($1, $0) } }
}
