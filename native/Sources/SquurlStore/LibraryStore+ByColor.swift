import Foundation
import GRDB
import SQLite3
import SquurlModels

// The order `ItemSort.byColor` (packages/api/README.md, "By color").

extension LibraryStore {
    /// An item as `byColor` orders it.
    struct Placed {
        var rid: Int64
        var id: String
        var addedAt: Int64
        /// The palette's place, the smallest first; an item without a read palette has `place([])`.
        var place: Int

        /// By place, then the newest, then the larger id.
        func comes(before other: Placed) -> Bool {
            if place != other.place { return place < other.place }
            return addedAt != other.addedAt ? addedAt > other.addedAt : id > other.id
        }
    }

    /// Every item `filter` admits (its color aside), with its place.
    static func placed(
        _ db: Database, _ filter: ItemFilter, place: ([StoredColor]) -> Int
    ) throws -> [Placed] {
        let matching = try matching(db, filter)
        var items: [Placed] = []
        // Where each item with a read palette stands in `items`, in the order of the ids.
        var read: [Int] = []
        let none = place([])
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
                    rid: sqlite3_column_int64(row, 0),
                    id: String(decoding: bytes(row, 1), as: UTF8.self),
                    addedAt: sqlite3_column_int64(row, 2), place: none))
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
            items[index].place = place(colors)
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

    /// An order as it was worked out for a page, for the page after it: a large library is laid out
    /// from many, and every one would read all its colors again.
    struct PlacedOrder: Sendable {
        /// What the store keeps of an item: 24 bytes, for there may be a great many.
        struct Entry: Sendable {
            var rid: Int64
            var place: Int
            var addedAt: Int64
        }
        var filter: ItemFilter
        /// The change feed's position. While it stands no item was added, filed or taken away, so
        /// at most a picture was read since, and that one keeps its place until the order is asked
        /// for from the start.
        var seq: Int64
        var entries: [Entry]
        /// The cursor given out with the page before, and where the next one starts.
        var cursor: PageCursor
        var start: Int
    }

    /// `queryLayout`'s page in the order `byColor`: keyed by the place and the added time negated,
    /// ascending, then the id descending. Places are worked out when they are asked for; the order
    /// is kept from one page to the next (`PlacedOrder`), one at a time, until the last.
    func byColorPage(
        _ db: Database, _ filter: ItemFilter, place: ([StoredColor]) -> Int,
        after cursor: PageCursor?, limit: Int
    ) throws -> ItemPage {
        let seq = try Self.latestSeq(db)
        let entries: [PlacedOrder.Entry]
        let start: Int
        let kept = cursor == nil ? nil : placedOrder.withLock { $0 }
        if let kept, kept.cursor == cursor, kept.filter == filter, kept.seq == seq {
            (entries, start) = (kept.entries, kept.start)
        } else {
            let items = try Self.placed(db, filter, place: place)
                .sorted { $0.comes(before: $1) }
            entries = items.map {
                PlacedOrder.Entry(rid: $0.rid, place: $0.place, addedAt: $0.addedAt)
            }
            if let cursor, cursor.sortKeys.count == 2 {
                // The keys as they were sent: a client can write any number there, also the one
                // that cannot be negated.
                let last = (cursor.sortKeys[0], cursor.sortKeys[1])
                start =
                    items.firstIndex { item in
                        let keys = (Int64(item.place), -item.addedAt)
                        return keys == last ? item.id < cursor.id : keys > last
                    } ?? items.count
            } else {
                start = 0
            }
        }

        let page = entries[start..<min(entries.count, start + limit)]
        let rows = try Row.fetchAll(
            db,
            sql: """
                SELECT rid, id, \(Self.layoutSize), \(Self.textAmount), \(Self.isPage), placeholder
                FROM items WHERE rid IN (SELECT value FROM json_each(?))
                """, arguments: ["[\(page.map { String($0.rid) }.joined(separator: ","))]"])
        let layout = Dictionary(
            rows.map { ($0["rid"] as Int64, Self.layoutRow($0)) },
            uniquingKeysWith: { first, _ in first })
        var next: PageCursor?
        if page.endIndex < entries.count, let last = page.last, let row = layout[last.rid] {
            next = PageCursor(
                sortKeys: [Int64(last.place), -last.addedAt], id: row.id.rawValue)
        }
        placedOrder.withLock {
            $0 = next.map {
                PlacedOrder(
                    filter: filter, seq: seq, entries: entries, cursor: $0, start: page.endIndex)
            }
        }
        return ItemPage(
            rows: page.compactMap { layout[$0.rid] }, total: entries.count, next: next)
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
