import Foundation
import GRDB
import SQLite3
import SquurlModels

// The order `ItemSort.byColor` (packages/api/README.md, "By color").

extension LibraryStore {
    /// An item as `byColor` orders it.
    private struct Placed {
        /// Its place is its palette's, the smallest first; without a read palette it is `place([])`.
        var entry: KeptOrder.Entry
        var id: String
    }

    /// Every item `filter` admits (its color aside), with its palette's place.
    private static func placed(
        _ db: Database, _ filter: ItemFilter, place: ([StoredColor]) -> Int
    ) throws -> [Placed] {
        let matching = try matching(db, filter)
        var items: [Placed] = []
        // Where each item whose palette is asked for stands in `items`, in the order of the ids.
        var read: [Int] = []
        let none = Int64(place([]))
        try eachRow(
            db,
            """
            SELECT items.rid, items.id, added_at,
                   EXISTS (SELECT 1 FROM item_analysis a
                           WHERE a.item_id = items.id AND a.state = 'done')
            FROM \(matching.source) WHERE \(matching.clause) ORDER BY items.id
            """, matching.arguments
        ) { row in
            if sqlite3_column_int64(row, 3) != 0 { read.append(items.count) }
            items.append(
                Placed(
                    entry: KeptOrder.Entry(
                        rid: sqlite3_column_int64(row, 0), place: none,
                        addedAt: sqlite3_column_int64(row, 2)),
                    id: String(decoding: bytes(row, 1), as: UTF8.self)))
        }

        var colors: [StoredColor] = []
        func add(_ row: OpaquePointer, hex: Int32, weight: Int32) {
            if let color = StoredColor(
                bytes: bytes(row, hex), weight: sqlite3_column_double(row, weight))
            {
                colors.append(color)
            }
        }
        func finish(_ index: Int) {
            guard !colors.isEmpty else { return }
            items[index].entry.place = Int64(place(colors))
            colors.removeAll(keepingCapacity: true)
        }
        // The colors of most of the library are read sooner in one pass over all of them than by
        // looking for each item's.
        let library = try Int.fetchOne(db, sql: "SELECT MAX(rid) FROM items") ?? 0
        guard read.count > library / 2 else {
            let statement = try db.makeStatement(
                sql: "SELECT hex, weight FROM item_colors WHERE item_id = ? ORDER BY idx")
            for index in read {
                try eachRow(db, statement, [items[index].id]) { add($0, hex: 0, weight: 1) }
                finish(index)
            }
            return items
        }
        var at = 0
        try eachRow(
            db, "SELECT item_id, hex, weight FROM item_colors ORDER BY item_id, idx", []
        ) { row in
            let id = bytes(row, 0)
            while at < read.count {
                let order = items[read[at]].id.compare(id)
                if order == 0 { return add(row, hex: 1, weight: 2) }
                // Colors of an item the filter leaves out, or that is being read again.
                if order > 0 { return }
                finish(read[at])
                at += 1
            }
        }
        if at < read.count { finish(read[at]) }
        return items
    }

    /// Every item `filter` admits in the order `byColor`.
    static func byColor(
        _ db: Database, _ filter: ItemFilter, place: ([StoredColor]) -> Int
    ) throws -> [KeptOrder.Entry] {
        try placed(db, filter, place: place).sorted {
            ListOrder.placed.comes(($0.entry, $0.id), before: ($1.entry, $1.id))
        }.map(\.entry)
    }

    // MARK: Stepping with SQLite's own calls, which read a text where SQLite holds it

    private static func eachRow(
        _ db: Database, _ sql: String, _ arguments: StatementArguments,
        _ body: (OpaquePointer) throws -> Void
    ) throws {
        try eachRow(db, try db.makeStatement(sql: sql), arguments, body)
    }

    private static func eachRow(
        _ db: Database, _ statement: Statement, _ arguments: StatementArguments,
        _ body: (OpaquePointer) throws -> Void
    ) throws {
        try statement.setArguments(arguments)
        let handle = statement.sqliteStatement
        defer { sqlite3_reset(handle) }
        while true {
            let code = sqlite3_step(handle)
            if code == SQLITE_DONE { return }
            guard code == SQLITE_ROW else {
                throw DatabaseError(
                    resultCode: ResultCode(rawValue: code),
                    message: String(cString: sqlite3_errmsg(db.sqliteConnection)),
                    sql: statement.sql)
            }
            try body(handle)
        }
    }

    private static func bytes(_ row: OpaquePointer, _ column: Int32) -> UnsafeRawBufferPointer {
        UnsafeRawBufferPointer(
            start: sqlite3_column_text(row, column), count: Int(sqlite3_column_bytes(row, column)))
    }
}

extension String {
    /// Which comes first as SQLite orders texts, byte by byte: below 0 when this does.
    fileprivate func compare(_ other: UnsafeRawBufferPointer) -> Int {
        var own = self
        return own.withUTF8 { own in
            let order = memcmp(own.baseAddress, other.baseAddress, min(own.count, other.count))
            return order == 0 ? own.count - other.count : Int(order)
        }
    }
}
