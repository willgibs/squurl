import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// The pages of one list while the library changes between them, and how long what they go by is
/// kept.
@Suite struct KeptOrderTests {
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

    private static let filed = CollectionID(unchecked: "col_01K70000000000000000000001")
    private static let place: @Sendable ([StoredColor]) -> Int = { ($0.first?.color ?? 7) % 5 }
    private static let red = ColorCondition(color: 1) { colors in
        colors.first.map { ColorMatch(tenths: $0.color % 3, share: $0.color % 4) }
    }

    /// Each order that is worked out, with a filter of each sort that a change can take an item out of.
    private static let lists: [(name: String, filter: ItemFilter, sort: ItemSort)] = [
        ("a word", ItemFilter(text: "ink"), .bestMatch),
        ("a word, newest first", ItemFilter(text: "ink"), .newest),
        ("a word, oldest first", ItemFilter(text: "ink"), .oldest),
        ("a word, most viewed", ItemFilter(text: "ink"), .mostViewed),
        ("a word in a collection", ItemFilter(collections: [filed], text: "ink"), .bestMatch),
        ("a color", ItemFilter(color: red), .nearestColor),
        ("a word in a color", ItemFilter(text: "ink", color: red), .bestMatch),
        ("a color, oldest first", ItemFilter(color: red), .oldest),
        ("a color, newest first", ItemFilter(kinds: [.note], color: red), .newest),
        ("a color, most viewed", ItemFilter(color: red), .mostViewed),
        ("by color", ItemFilter(), .byColor),
        ("a collection by color", ItemFilter(collections: [filed]), .byColor),
        ("the untagged by color", ItemFilter(untagged: true), .byColor),
        ("a color by color", ItemFilter(color: red), .byColor),
    ]

    /// Notes that all have the word, half of them saved at one moment, with a color each.
    private static func fill(_ store: LibraryStore, _ count: Int, _ dice: inout Dice) async throws
        -> [ItemID]
    {
        let ids = (0..<count).map { _ in
            ItemID.generate(
                at: Date(timeIntervalSince1970: Double.random(in: 0...1e6, using: &dice)))
        }
        let rows = ids.map { id in
            (
                id.rawValue, Bool.random(using: &dice) ? 5 : Int64.random(in: 1...9, using: &dice),
                Int.random(in: 0...59, using: &dice)
            )
        }
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO collections (id, name, created_at, updated_at, rev)
                    VALUES (?, 'Filed', 0, 0, 0)
                    """, arguments: [filed.rawValue])
            for (id, added, color) in rows {
                try db.execute(
                    sql: """
                        INSERT INTO items (id, kind, title, note, width, height, added_at,
                                           updated_at, view_count, rev)
                        VALUES (:id, 'note', :title, 'ink', 0, 0, :added, 0, :views, 0);
                        INSERT INTO item_analysis (item_id, state, analyzed_at)
                        VALUES (:id, 'done', 0);
                        INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                        VALUES (:id, 0, :hex, 0, 0, 0, 1, 0);
                        INSERT INTO collection_items (collection_id, item_id, added_at, rev)
                        VALUES (:filed, :id, 0, 0);
                        """,
                    arguments: [
                        "id": id, "title": color % 2 == 0 ? "ink" : "inkwell", "added": added,
                        "views": color % 3, "hex": String(format: "#%06X", color),
                        "filed": filed.rawValue,
                    ])
            }
        }
        return ids
    }

    /// Something a person or an agent does to one of the items, or to all lists.
    private static func change(_ store: LibraryStore, _ id: ItemID, _ dice: inout Dice) async throws
    {
        switch Int.random(in: 0..<9, using: &dice) {
        case 0: _ = try await store.setItemState(.trashed, true, ids: [id])
        case 1: _ = try await store.setItemState(.trashed, false, ids: [id])
        case 2: _ = try await store.setItemState(.hidden, true, ids: [id])
        case 3: _ = try await store.setItemState(.hidden, false, ids: [id])
        case 4:
            _ = try await store.updateItemDetails(
                id, ItemDetailsPatch(title: .set("loom"), note: .set("loom")))
        case 5: _ = try await store.removeFromCollection([id], filed)
        case 6: _ = try await store.tagItems(named: "ink", [id])
        case 7:
            _ = try await store.setItemState(.trashed, true, ids: [id])
            _ = try await store.deleteForever([id])
        default: _ = try await store.addItems([NewItem(.note("ink, once more"))], collection: filed)
        }
    }

    /// Each row belongs to the list when it is given out, none comes twice, and what belonged to it
    /// from the first page to the last is on one of them, in the order of the start.
    @Test(arguments: [1, 2, 3] as [UInt64])
    func pagesOfAListThatChangesMeanwhile(_ seed: UInt64) async throws {
        for (number, (name, filter, sort)) in Self.lists.enumerated() {
            let dir = try TempDir()
            let store = try makeStore(dir)
            var dice = Dice(state: seed)
            let ids = try await Self.fill(store, 90, &dice)
            func page(after cursor: PageCursor? = nil, run: Int?, limit: Int) async throws
                -> ItemPage
            {
                try await store.queryLayout(
                    filter, sort: sort, place: Self.place, run: run, after: cursor, limit: limit)
            }
            let start = try await page(run: nil, limit: 5000).rows.map(\.id)
            #expect(start.count > 80, "\(name)")
            var always = Set(start)
            var seen: [ItemID] = []
            var cursor: PageCursor?
            repeat {
                let page = try await page(after: cursor, run: number, limit: 7)
                let now = try await store.queryLayout(filter, sort: .oldest, limit: 5000)
                let belongs = Set(now.rows.map(\.id))
                #expect(belongs.isSuperset(of: page.rows.map(\.id)), "\(name)")
                always.formIntersection(belongs)
                seen += page.rows.map(\.id)
                cursor = page.next
                #expect(page.total >= seen.count, "\(name)")
                if cursor == nil {
                    #expect(page.total == seen.count, "\(name)")
                    #expect(!store.keptOrders.runs.contains(number), "\(name)")
                }
                for _ in 0..<Int.random(in: 0...4, using: &dice) {
                    let id = ids.randomElement(using: &dice)!
                    // One that was deleted forever cannot be changed again.
                    if try await store.items([id]).isEmpty { continue }
                    try await Self.change(store, id, &dice)
                }
            } while cursor != nil
            #expect(Set(seen).count == seen.count, "twice: \(name)")
            #expect(always.subtracting(seen) == [], "left out: \(name)")
            let given = Set(seen)
            #expect(seen == start.filter(given.contains), "\(name)")
            try await store.close()
        }
    }

    /// What was kept can be gone by the next page; that is then worked out anew, and is the same.
    @Test func aPageWhoseOrderIsKeptNoLonger() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var dice = Dice(state: 4)
        _ = try await Self.fill(store, 40, &dice)
        for (name, filter, sort) in Self.lists {
            func pages(_ between: () -> Void) async throws -> [LayoutRow] {
                var (rows, cursor): ([LayoutRow], PageCursor?) = ([], nil)
                repeat {
                    let page = try await store.queryLayout(
                        filter, sort: sort, place: Self.place, run: 1, after: cursor, limit: 6)
                    #expect(page.total == 40, "\(name)")
                    rows += page.rows
                    cursor = page.next
                    between()
                } while cursor != nil
                return rows
            }
            let kept = try await pages { #expect(store.keptOrders.runs.count <= 1) }
            let anew = try await pages { store.keptOrders.end(1) }
            #expect(kept == anew && kept.count == 40, "\(name)")
        }
    }

    /// Of a list whose order an index gives only the total is kept, and it is counted again once
    /// something was written.
    @Test func theTotalOfAPlainListFollowsAChange() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let end = KeptOrders.longPage + 10
        try store.seedSyntheticItems(
            count: end, start: Date(timeIntervalSince1970: 0), taggedEvery: 3,
            tag: TagID(unchecked: "tag_01K70000000000000000000001"))
        let first = try await store.queryLayout(run: 1, limit: KeptOrders.longPage)
        #expect(first.total == end && store.keptOrders.runs == [1])
        let second = try await store.queryLayout(run: 1, after: first.next, limit: 3)
        #expect(second.total == end && store.keptOrders.runs == [1])
        _ = try await store.setItemState(.trashed, true, ids: [first.rows[0].id])
        let third = try await store.queryLayout(run: 1, after: second.next, limit: 3)
        #expect(third.total == end - 1 && store.keptOrders.runs == [1])
        let last = try await store.queryLayout(run: 1, after: third.next, limit: 10)
        #expect(last.total == end - 1 && last.next == nil && store.keptOrders.runs == [])
        // A shelf's few keep nothing.
        _ = try await store.queryLayout(run: 2, limit: 24)
        #expect(store.keptOrders.runs == [])
    }

    /// The newest row's number goes to what is added after it was deleted forever. Of several saved at
    /// one moment the ids tell where a page begins, and the new item's says nothing of its place.
    @Test(arguments: [ItemSort.newest, .oldest, .bestMatch])
    func aNewItemTakesTheNumberOfADeletedOne(_ sort: ItemSort) async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        // By row; the last one stands in the middle of the list.
        let ids = [9, 8, 7, 6, 4, 3, 2, 1, 5].map {
            ItemID(unchecked: String(format: "itm_%026d", $0))
        }
        try await store.pool.write { db in
            for id in ids {
                try db.execute(
                    sql: """
                        INSERT INTO items (id, kind, note, added_at, updated_at, rev)
                        VALUES (?, 'note', 'ink', 5, 0, 0)
                        """, arguments: [id.rawValue])
            }
        }
        let filter = ItemFilter(text: "ink")
        let first = try await store.queryLayout(filter, sort: sort, run: 1, limit: 2)
        clock.advance(1)
        _ = try await store.setItemState(.trashed, true, ids: [ids[8]])
        _ = try await store.deleteForever([ids[8]])
        _ = try await store.addItems([NewItem(.note("ink, new"))])
        let rows = try await store.pool.read {
            try Int.fetchOne($0, sql: "SELECT MAX(rid) FROM items")
        }
        #expect(rows == ids.count)
        let rest = try await store.queryLayout(
            filter, sort: sort, run: 1, after: first.next, limit: 20)
        let old = ids.dropLast().sorted { sort == .oldest ? $0 < $1 : $0 > $1 }
        #expect(first.rows.map(\.id) + rest.rows.map(\.id) == old)
        #expect(rest.total == old.count && rest.next == nil)
    }

    /// What was given out counts, also when it is deleted before the next page: the last page's total is
    /// how many there were on all of them. Asked for once more, a page says the same.
    @Test func theLastItemOfAPageIsDeleted() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var dice = Dice(state: 6)
        _ = try await Self.fill(store, 30, &dice)
        for (name, filter, sort) in Self.lists {
            var seen: [ItemID] = []
            var cursor: PageCursor?
            var total = 0
            repeat {
                func page() async throws -> ItemPage {
                    try await store.queryLayout(
                        filter, sort: sort, place: Self.place, run: 1, after: cursor, limit: 9)
                }
                let one = try await page()
                if one.next != nil {
                    let again = try await page()
                    #expect(again == one, "\(name)")
                }
                seen += one.rows.map(\.id)
                total = one.total
                cursor = one.next
                if cursor != nil, seen.count == 9 {
                    _ = try await store.setItemState(.trashed, true, ids: [seen[8]])
                    _ = try await store.deleteForever([seen[8]])
                }
            } while cursor != nil
            #expect(total == seen.count && Set(seen).count == total, "\(name)")
        }
    }

    /// Without words nothing fits better than anything else, also where a color narrows the list.
    @Test func theBestMatchWithoutWordsIsTheNewest() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var dice = Dice(state: 5)
        _ = try await Self.fill(store, 40, &dice)
        for text in [nil, "", " "] {
            let filter = ItemFilter(text: text, color: Self.red)
            let newest = try await store.queryLayout(filter, sort: .newest)
            let best = try await store.queryLayout(filter, sort: .bestMatch, place: Self.place)
            #expect(best.rows == newest.rows && newest.rows.count == 40)
            // Its cursors have the keys of a best match, as a core expects them (`QueryCursors`).
            let first = try await store.queryLayout(
                filter, sort: .bestMatch, place: Self.place, run: 1, limit: 15)
            #expect(first.next?.sortKeys.count == 2)
            let rest = try await store.queryLayout(
                filter, sort: .bestMatch, place: Self.place, run: 1, after: first.next)
            #expect(first.rows + rest.rows == best.rows)
        }
    }

    /// A client that goes away takes its question back. Whatever a search was at then, nothing is kept
    /// of it, and the next one on the same connection finds everything.
    @Test func aSearchThatIsCancelled() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6000)
                    INSERT INTO items (id, kind, note, added_at, updated_at, rev)
                    SELECT printf('itm_%026d', i), 'note', 'ink', i, 0, 0 FROM n
                    """)
        }
        let filter = ItemFilter(text: "ink")
        let whole = try await store.queryLayout(filter, sort: .bestMatch, limit: 5000)
        #expect(whole.total == 6000)
        var stopped = 0
        for number in 0..<60 {
            let asked = Task {
                try await store.queryLayout(filter, sort: .bestMatch, run: number, limit: 5000)
            }
            try await Task.sleep(for: .microseconds(number * 300))
            asked.cancel()
            switch await asked.result {
            case .success(let page):
                #expect(page == whole)
                store.keptOrders.end(number)
            case .failure:
                stopped += 1
                #expect(!store.keptOrders.runs.contains(number))
            }
            let next = try await store.queryLayout(filter, sort: .bestMatch, limit: 5000)
            #expect(next == whole)
        }
        #expect(stopped > 0)
    }

    /// What is kept takes the room it is said to take.
    @Test func anOrderTakesNoMoreRoomThanItsEntries() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6000)
                    INSERT INTO items (id, kind, note, added_at, updated_at, rev)
                    SELECT printf('itm_%026d', i), 'note', 'ink', i, 0, 0 FROM n
                    """)
        }
        for (run, (filter, sort)) in [
            (ItemFilter(text: "ink"), ItemSort.bestMatch), (ItemFilter(), .byColor),
        ].enumerated() {
            _ = try await store.queryLayout(
                filter, sort: sort, place: Self.place, run: run, limit: 10)
            let entries = try #require(store.keptOrders.order(of: run)?.entries)
            #expect(entries.count == 6000 && entries.capacity < 6600, "\(entries.capacity)")
        }
    }

    private static func order(
        _ run: Int, _ count: Int, _ text: String? = nil, for client: ClientID? = nil
    ) -> KeptOrder {
        KeptOrder(
            run: run, client: client, filter: ItemFilter(text: text ?? "\(run)"), seq: 0,
            entries: Array(repeating: KeptOrder.Entry(rid: 1, place: 0, addedAt: 0), count: count),
            total: count)
    }

    @Test func whatIsKeptHasABound() {
        #expect(MemoryLayout<KeptOrder.Entry>.stride == 24)
        #expect(KeptOrders.entriesMost * 24 == 24_000_000)
        let orders = KeptOrders()
        let third = KeptOrders.entriesMost / 3
        orders.keep(Self.order(1, third), goesOn: true)
        orders.keep(Self.order(2, third), goesOn: false)
        orders.keep(Self.order(3, third), goesOn: false)
        #expect(orders.runs == [1, 2, 3])
        // What was only begun goes before what is being gone through, and of each the oldest.
        orders.keep(Self.order(4, third), goesOn: true)
        #expect(orders.runs == [1, 3, 4])
        orders.keep(Self.order(5, third), goesOn: true)
        #expect(orders.runs == [1, 4, 5])
        orders.keep(Self.order(1, third), goesOn: true)
        orders.keep(Self.order(6, third), goesOn: false)
        #expect(orders.runs == [5, 1, 6])
        // What a page found gone takes room as well.
        var thinned = Self.order(5, third)
        thinned.gone = Set(0..<Int64(third))
        orders.keep(thinned, goesOn: true)
        #expect(orders.runs == [1, 5])
        // One that is larger than all the room is not kept, and the others stay.
        orders.keep(Self.order(7, KeptOrders.entriesMost + 1), goesOn: true)
        #expect(orders.runs == [1, 5])
        orders.keep(Self.order(1, KeptOrders.entriesMost + 1), goesOn: true)
        #expect(orders.runs == [5])
        orders.keep(Self.order(8, KeptOrders.entriesMost), goesOn: false)
        #expect(orders.runs == [8])
    }

    private static let person = ClientID(unchecked: "cli_01K70000000000000000000001")
    private static let agent = ClientID(unchecked: "cli_01K70000000000000000000002")

    /// Of one question a few first pages stay, though they hold next to nothing. They take the place
    /// of each other, and never of a list that somebody goes through or has just begun.
    @Test func whoAsksTheSameAgainAndAgain() {
        let orders = KeptOrders()
        for run in 1...6 { orders.keep(Self.order(run, 1, "ink"), goesOn: true) }
        orders.keep(Self.order(7, 1, "ink", for: Self.person), goesOn: false)
        for run in 10..<200 { orders.keep(Self.order(run, 1, "ink"), goesOn: false) }
        #expect(orders.runs == Array(1...7) + Array(196..<200))
    }

    /// Room is made by the client that has the most of it, from what it began and then from what it
    /// went on with.
    @Test func whoHasTheMostMakesRoom() {
        let orders = KeptOrders()
        let third = KeptOrders.entriesMost / 3
        orders.keep(Self.order(1, third, for: Self.person), goesOn: false)
        for run in 10..<20 {
            orders.keep(Self.order(run, third, for: Self.agent), goesOn: run % 2 == 0)
        }
        #expect(orders.runs.first == 1 && orders.runs.count == 3 && orders.runs.last == 19)
        orders.keep(Self.order(20, 2 * third, for: Self.agent), goesOn: false)
        #expect(orders.runs == [1, 20])
        // Not the one who asks for a little beside a long list, where another has more.
        orders.keep(Self.order(1, third, for: Self.person), goesOn: true)
        orders.keep(Self.order(2, 10, for: Self.person), goesOn: false)
        #expect(orders.runs == [1, 2])
        // Nor where another has the more lists, though each is short.
        for run in 100..<1200 { orders.keep(Self.order(run, 0, for: Self.agent), goesOn: true) }
        #expect(orders.runs == [1, 2] + Array(202..<1200))
    }

    /// A list of one item, or a total alone, takes next to nothing. A great many of them do.
    @Test func howManyAreKeptHasABound() {
        let orders = KeptOrders()
        for run in 0..<1500 { orders.keep(Self.order(run, run % 2), goesOn: run < 10) }
        #expect(orders.runs == Array(0..<10) + Array(510..<1500))
    }

    /// The app sits there for days, and a list is asked for only while somebody looks at it.
    @Test func whatNobodyAsksForGoesAndNothingWaitsAfterwards() async throws {
        let orders = KeptOrders(time: .milliseconds(300))
        #expect(!orders.isTimed)
        orders.keep(Self.order(1, 10), goesOn: true)
        #expect(orders.isTimed && orders.runs == [1])
        for _ in 0..<400 where orders.isTimed {
            try await Task.sleep(for: .milliseconds(25))
        }
        #expect(!orders.isTimed && orders.runs == [])
        // The next one is timed again.
        orders.keep(Self.order(2, 10), goesOn: true)
        #expect(orders.isTimed)
        for _ in 0..<400 where orders.isTimed {
            try await Task.sleep(for: .milliseconds(25))
        }
        #expect(!orders.isTimed && orders.runs == [])
    }

    /// The time begins again with each page that is asked for.
    @Test func theTimeRunsFromTheLastPage() async throws {
        let time = Duration.milliseconds(600)
        let orders = KeptOrders(time: time)
        let start = ContinuousClock.now
        while start.duration(to: .now) < time * 3 {
            let asked = ContinuousClock.now
            orders.keep(Self.order(1, 10), goesOn: true)
            try await Task.sleep(for: .milliseconds(40))
            let isKept = orders.runs == [1]
            // On a Mac that is busy the pause itself can last longer than that.
            #expect(isKept || asked.duration(to: .now) >= time)
        }
        for _ in 0..<400 where orders.isTimed { try await Task.sleep(for: .milliseconds(25)) }
        #expect(orders.runs == [])
    }

    /// macOS cannot be asked to run short of memory: another source stands in for its signal.
    @Test func allGoWhenMemoryIsShort() async throws {
        let short = DispatchSource.makeUserDataAddSource(queue: .global(qos: .utility))
        let orders = KeptOrders(memoryIsShort: short)
        for run in 1...3 { orders.keep(Self.order(run, 10), goesOn: true) }
        #expect(orders.runs == [1, 2, 3])
        short.add(data: 1)
        for _ in 0..<400 where orders.runs != [] { try await Task.sleep(for: .milliseconds(25)) }
        #expect(orders.runs == [])
        // What is asked for afterwards is kept again.
        orders.keep(Self.order(4, 10), goesOn: true)
        #expect(orders.runs == [4])
    }

    /// An agent asks one question over and over, short and long, and goes on a page or not, while
    /// somebody goes through the same list; and what an item says changes meanwhile.
    @Test func oneListIsGoneThroughWhileTheSameIsAskedAgainAndAgain() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var dice = Dice(state: 9)
        let ids = try await Self.fill(store, 240, &dice)
        for (name, filter, sort) in [
            ("a word", ItemFilter(text: "ink"), ItemSort.bestMatch),
            ("by color", ItemFilter(), .byColor),
        ] {
            var asked = 1000
            func page(
                _ run: Int, for client: ClientID = Self.agent, after cursor: PageCursor? = nil,
                limit: Int
            ) async throws -> ItemPage {
                try await store.queryLayout(
                    filter, sort: sort, place: Self.place, run: run, client: client, after: cursor,
                    limit: limit)
            }
            let start = try await page(0, limit: 5000).rows.map(\.id)
            var seen: [ItemID] = []
            var cursor: PageCursor?
            repeat {
                let next = try await page(1, for: Self.person, after: cursor, limit: 12)
                seen += next.rows.map(\.id)
                cursor = next.next
                for number in 0..<7 {
                    asked += 1
                    let first = try await page(asked, limit: number % 2 == 0 ? 5 : 200)
                    if number % 3 == 0 { _ = try await page(asked, after: first.next, limit: 5) }
                }
                // Its place is another one now, by its words and by its color.
                let id = ids.randomElement(using: &dice)!
                _ = try await store.updateItemDetails(
                    id, ItemDetailsPatch(title: .set("\(asked)"), note: .set("inkwell \(asked)")))
                try await store.pool.write { db in
                    try db.execute(
                        sql: "UPDATE item_colors SET hex = '#00000A' WHERE item_id = ?",
                        arguments: [id.rawValue])
                }
                #expect(cursor == nil || store.keptOrders.runs.contains(1), "\(name)")
            } while cursor != nil
            #expect(seen == start, "\(name)")
        }
    }
}
