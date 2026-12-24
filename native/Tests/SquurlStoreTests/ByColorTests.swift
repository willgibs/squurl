import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// The order `byColor` (packages/api/README.md, "By color") as the store keeps it, held against a
/// plain reading. The rule itself is the core's (`ColorOrderTests`); here a palette's place is a
/// small number made of its colors, so that a great many are equal.
@Suite struct ByColorTests {
    private struct Dice: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }
    }

    /// Goes by which colors there are, by their order and by their weights.
    static let place: @Sendable ([StoredColor]) -> Int = { colors in
        guard !colors.isEmpty else { return 99 }
        return colors.enumerated().reduce(0) {
            $0 + ($1.offset + 1) * $1.element.color + Int($1.element.weight * 10)
        } % 7
    }

    private struct Fact {
        var id: ItemID
        var added: Int64
        var colors: [StoredColor]
        var isRead: Bool
        var isTrashed: Bool
        var isFiled: Bool
        var isRare: Bool

        var place: Int { ByColorTests.place(isRead ? colors : []) }
    }

    private static let most = CollectionID(unchecked: "col_01K70000000000000000000001")
    private static let few = CollectionID(unchecked: "col_01K70000000000000000000002")
    private static let even = ColorCondition(color: 2) { colors in
        colors.contains { $0.color % 2 == 0 } ? ColorMatch(tenths: 0, share: 1000) : nil
    }

    private static func fill(_ store: LibraryStore, _ count: Int, _ dice: inout Dice) async throws
        -> [Fact]
    {
        var facts: [Fact] = []
        for _ in 0..<count {
            let colors = (0..<Int.random(in: 0...8, using: &dice)).map { _ in
                (Int.random(in: 0...0xFFFFFF, using: &dice), Int.random(in: 1...9, using: &dice))
            }
            facts.append(
                Fact(
                    // Ids in no order of time, so that a tie is told by the id alone.
                    id: ItemID.generate(
                        at: Date(timeIntervalSince1970: Double.random(in: 0...1e6, using: &dice))),
                    added: Int64.random(in: 1...9, using: &dice),
                    colors: colors.compactMap {
                        StoredColor(hex: String(format: "#%06X", $0.0), weight: Double($0.1) / 10)
                    },
                    isRead: Int.random(in: 0..<6, using: &dice) > 0,
                    isTrashed: Int.random(in: 0..<8, using: &dice) == 0,
                    isFiled: Int.random(in: 0..<5, using: &dice) > 0,
                    isRare: Int.random(in: 0..<6, using: &dice) == 0))
        }
        let filled = facts
        try await store.pool.write { db in
            for collection in [Self.most, Self.few] {
                try db.execute(
                    sql: """
                        INSERT INTO collections (id, name, created_at, updated_at, rev)
                        VALUES (?, 'Filed', 0, 0, 0)
                        """, arguments: [collection.rawValue])
            }
            for fact in filled {
                let id = fact.id.rawValue
                try db.execute(
                    sql: """
                        INSERT INTO items (id, kind, note, width, height, added_at, updated_at,
                                           trashed_at, rev)
                        VALUES (?, 'image', ?, 10, 20, ?, 0, ?, 0)
                        """,
                    arguments: [
                        id, fact.isFiled ? "ink" : "loom", fact.added, fact.isTrashed ? 1 : nil,
                    ])
                // Colors without a reading that succeeded count for nothing.
                try db.execute(
                    sql: "INSERT INTO item_analysis (item_id, state, analyzed_at) VALUES (?, ?, 0)",
                    arguments: [id, fact.isRead ? "done" : "failed"])
                for (idx, color) in fact.colors.enumerated() {
                    try db.execute(
                        sql: """
                            INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                            VALUES (?, ?, ?, 0, 0, 0, ?, 0)
                            """,
                        arguments: [id, idx, String(format: "#%06X", color.color), color.weight])
                }
                for (collection, isIn) in [(Self.most, fact.isFiled), (Self.few, fact.isRare)]
                where isIn {
                    try db.execute(
                        sql: """
                            INSERT INTO collection_items (collection_id, item_id, added_at, rev)
                            VALUES (?, ?, 0, 0)
                            """, arguments: [collection.rawValue, id])
                }
            }
        }
        return facts
    }

    private static func sorted(_ facts: [Fact]) -> [ItemID] {
        facts.sorted {
            ($0.place, $1.added, $1.id.rawValue) < ($1.place, $0.added, $0.id.rawValue)
        }.map(\.id)
    }

    private static func pages(_ store: LibraryStore, _ filter: ItemFilter, limit: Int) async throws
        -> (ids: [ItemID], totals: Set<Int>)
    {
        var (ids, totals): ([ItemID], Set<Int>) = ([], [])
        var cursor: PageCursor?
        repeat {
            let page = try await store.queryLayout(
                filter, sort: .byColor, place: Self.place, after: cursor, limit: limit)
            ids += page.rows.map(\.id)
            totals.insert(page.total)
            cursor = page.next
        } while cursor != nil
        return (ids, totals)
    }

    /// Most of the library is read in one pass over all colors, a small part item by item, and with
    /// a color in the filter in a third way.
    @Test(arguments: [1, 2, 3] as [UInt64])
    func theOrderIsWhatAPlainReadingSays(_ seed: UInt64) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var dice = Dice(state: seed)
        let facts = try await Self.fill(store, 240, &dice)
        let asked: [(String, ItemFilter, (Fact) -> Bool)] = [
            ("the library", ItemFilter(), { !$0.isTrashed }),
            ("the Trash", ItemFilter(scope: .trash), { $0.isTrashed }),
            (
                "most of it", ItemFilter(collections: [Self.most]),
                { !$0.isTrashed && $0.isFiled }
            ),
            ("a few", ItemFilter(collections: [Self.few]), { !$0.isTrashed && $0.isRare }),
            ("words", ItemFilter(text: "loom"), { !$0.isTrashed && !$0.isFiled }),
            (
                "a color", ItemFilter(color: Self.even),
                { !$0.isTrashed && $0.isRead && $0.colors.contains { $0.color % 2 == 0 } }
            ),
        ]
        for (name, filter, admits) in asked {
            let wanted = Self.sorted(facts.filter(admits))
            #expect(wanted.count > 5, "\(name)")
            for limit in [1, 7, 1000] {
                let found = try await Self.pages(store, filter, limit: limit)
                #expect(found.ids == wanted, "\(name), \(limit) at a time")
                #expect(found.totals == [wanted.count], "\(name)")
            }
        }
    }

    /// The order is kept from one page to the next, so a page asks what happened since.
    @Test func whatChangesBetweenTwoPages() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var dice = Dice(state: 9)
        let facts = try await Self.fill(store, 60, &dice).filter { !$0.isTrashed }
        let wanted = Self.sorted(facts)
        func page(_ cursor: PageCursor?, _ filter: ItemFilter = ItemFilter(), run: Int = 1)
            async throws -> ItemPage
        {
            try await store.queryLayout(
                filter, sort: .byColor, place: Self.place, run: run, after: cursor, limit: 10)
        }
        let first = try await page(nil)
        #expect(first.rows.map(\.id) == Array(wanted[..<10]))

        // Another list asked for between them, and the same page twice.
        let few = ItemFilter(collections: [Self.few])
        _ = try await page(nil, few, run: 2)
        #expect(try await page(first.next).rows.map(\.id) == Array(wanted[10..<20]))
        #expect(try await page(first.next).rows.map(\.id) == Array(wanted[10..<20]))

        // The last picture of all is read, and now belongs at the start: these pages still hold
        // each item once, and the next first page has the new order.
        let last = try #require(wanted.last)
        let fresh = try await page(nil)
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    UPDATE item_analysis SET state = 'done' WHERE item_id = :id;
                    DELETE FROM item_colors WHERE item_id = :id;
                    INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                    VALUES (:id, 0, '#000007', 0, 0, 0, 0.01, 0);
                    """, arguments: ["id": last.rawValue])
        }
        var (rest, cursor) = (fresh.rows.map(\.id), fresh.next)
        while let next = cursor {
            let page = try await page(next)
            rest += page.rows.map(\.id)
            cursor = page.next
        }
        #expect(rest == wanted)
        // Nothing is kept of a run once its last page was given out.
        #expect(store.placedOrders.withLock { $0.allSatisfy { $0.run != 1 } })
        let moved = try #require(facts.first { $0.id == last })
        let before = facts.filter {
            $0.place == 0 && $0.id != last
                && ($0.added, $0.id.rawValue) > (moved.added, moved.id.rawValue)
        }.count
        let order = try await Self.pages(store, ItemFilter(), limit: 1000).ids
        #expect(order.firstIndex(of: last) == before)

        // An item that goes to the Trash is on no later page.
        let begun = try await page(nil)
        _ = try await store.setItemState(.trashed, true, ids: [order[12]])
        let after = try await page(begun.next)
        #expect(after.rows.map(\.id) == Array(order[10..<12] + order[13..<21]))
        #expect(after.total == wanted.count - 1)
    }

    /// A client that stops half way says nothing, so what is kept has a bound.
    @Test func theRunsThatWaitedLongestGo() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let count = LibraryStore.placesKept / 100
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
                    INSERT INTO items (id, kind, width, height, added_at, updated_at, rev)
                    SELECT printf('itm_%026d', i), 'note', 0, 0, i, 0, 0 FROM n
                    """, arguments: [count])
        }
        // Each asks for something else, and all find the same items.
        func page(_ run: Int, _ cursor: PageCursor? = nil) async throws -> ItemPage {
            try await store.queryLayout(
                ItemFilter(addedAfter: Date(timeIntervalSince1970: Double(-1 - run))),
                sort: .byColor, place: Self.place, run: run, after: cursor, limit: 1)
        }
        let first = try await page(0)
        for run in 1..<110 {
            _ = try await page(run)
            if run == 50 { _ = try await page(0, first.next) }
        }
        let kept = store.placedOrders.withLock { $0.map(\.run) }
        #expect(kept == Array(11...50) + [0] + Array(51..<110))

        // One that asks for the same over and over leaves the others where they are.
        for run in 200..<300 {
            _ = try await store.queryLayout(sort: .byColor, place: Self.place, run: run, limit: 1)
        }
        let after = store.placedOrders.withLock { $0.map(\.run) }
        #expect(after.suffix(4) == [296, 297, 298, 299])
        #expect(after.contains(0) && after.count == 100)
    }

    @Test func aPagePastTheEndStillCounts() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try await store.addItems([NewItem(.note("ink")), NewItem(.note("loom"))])
        let end = PageCursor(sortKeys: [100, 0], id: "itm_")
        let page = try await store.queryLayout(sort: .byColor, place: Self.place, after: end)
        #expect(page == ItemPage(rows: [], total: 2, next: nil))
        let none = try await store.queryLayout(
            ItemFilter(scope: .trash), sort: .byColor, place: Self.place)
        #expect(none == ItemPage(rows: [], total: 0, next: nil))
    }
}
