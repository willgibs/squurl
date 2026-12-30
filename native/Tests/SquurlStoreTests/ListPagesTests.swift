import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// Libraries and questions made by chance. The same seed makes the same ones.
struct Chance: RandomNumberGenerator {
    var state: UInt64
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }

    /// True once in `times`.
    mutating func once(in times: Int) -> Bool { Int.random(in: 0..<times, using: &self) == 0 }
    mutating func number(_ range: ClosedRange<Int>) -> Int { Int.random(in: range, using: &self) }
    mutating func one<T>(of all: [T]) -> T { all.randomElement(using: &self)! }
    mutating func some<T>(of all: [T], atMost most: Int) -> [T] {
        Array(all.shuffled(using: &self).prefix(number(0...most)))
    }
}

enum ChanceLibrary {
    static let collections = (1...3).map {
        CollectionID(unchecked: String(format: "col_%026d", $0))
    }
    static let tags = (1...3).map { TagID(unchecked: String(format: "tag_%026d", $0)) }
    static let batches = (1...2).map { BatchID(unchecked: String(format: "bat_%026d", $0)) }
    private static let words = [
        "ink", "inkwell", "poster", "red", "loom", "mid-century", "東京都", "Café",
    ]

    private static func text(_ chance: inout Chance) -> String? {
        chance.once(in: 2)
            ? nil
            : (0..<chance.number(1...3)).map { _ in chance.one(of: words) }.joined(separator: " ")
    }

    /// How a palette matches and where it stands, so that a great many are equal.
    static let color = ColorCondition(color: 1) { colors in
        guard let first = colors.first, first.color % 7 != 0 else { return nil }
        return ColorMatch(
            tenths: first.color % 3, share: first.color % 4 * 333, onlyVivid: first.color % 5 == 0)
    }
    static let place: @Sendable ([StoredColor]) -> Int = { colors in
        colors.isEmpty ? 9 : colors.reduce(0) { $0 + $1.color } % 5
    }

    /// Items of every kind and state, straight into the tables; the index follows by its triggers.
    /// Many were added at one moment, and their ids are in no order of their rows.
    static func fill(
        _ store: LibraryStore, _ count: Int, _ chance: inout Chance, firstRow: Int = 1
    ) async throws -> [ItemID] {
        let start = chance
        let (ids, end) = try await store.pool.write { db -> ([ItemID], Chance) in
            var chance = start
            for (index, id) in collections.enumerated() {
                try db.execute(
                    sql: """
                        INSERT INTO collections (id, name, created_at, updated_at, rev)
                        VALUES (?, ?, 0, 0, 0)
                        """, arguments: [id.rawValue, "Collection \(index)"])
            }
            for (id, name) in zip(tags, ["ink", "poster red", "quiet"]) {
                try db.execute(
                    sql:
                        "INSERT INTO tags (id, name, name_key, created_at, rev) VALUES (?, ?, ?, 0, 0)",
                    arguments: [id.rawValue, name, name])
            }
            var ids: [ItemID] = []
            for index in 0..<count {
                let id = ItemID(
                    unchecked: String(format: "itm_%010d%016d", chance.number(0...999_999), index))
                ids.append(id)
                let kind = chance.one(of: ItemKind.allCases)
                let isPDF = kind == .file && chance.once(in: 2)
                try db.execute(
                    sql: """
                        INSERT INTO items (rid, id, kind, title, note, author, original_name, original_path,
                                           mime, width, height, placeholder, ingest_state, added_at,
                                           updated_at, view_count, hidden_at, trashed_at, rev)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0)
                        """,
                    arguments: [
                        firstRow + index, id.rawValue, kind.rawValue, text(&chance), text(&chance),
                        text(&chance),
                        text(&chance), chance.once(in: 3) ? nil : "originals/\(id.rawValue)",
                        isPDF ? "application/pdf" : nil, chance.number(0...900),
                        chance.number(0...900),
                        chance.once(in: 3) ? nil : chance.number(0...0xFFFFFF),
                        chance.one(of: ["pending", "ready", "ready", "no_preview", "failed"]),
                        chance.number(1...max(2, count / 9)), chance.number(0...3),
                        chance.once(in: 7) ? 5 : nil, chance.once(in: 7) ? 6 : nil,
                    ])
                let rid = db.lastInsertedRowID
                for collection in chance.some(of: collections, atMost: 2) {
                    try db.execute(
                        sql: """
                            INSERT INTO collection_items (collection_id, item_id, added_at, rev)
                            VALUES (?, ?, 0, 0)
                            """, arguments: [collection.rawValue, id.rawValue])
                }
                for tag in chance.some(of: tags, atMost: 2) {
                    try db.execute(
                        sql: """
                            INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                            VALUES (?, ?, 'user', 0, 0)
                            """, arguments: [id.rawValue, tag.rawValue])
                }
                if chance.once(in: 3), let read = text(&chance) {
                    try db.execute(
                        sql: """
                            INSERT INTO item_text (item_id, source, text, updated_at, rev)
                            VALUES (?, 'ocr', ?, 0, 0)
                            """, arguments: [id.rawValue, read])
                }
                if isPDF, let page = text(&chance) {
                    try db.execute(
                        sql: "INSERT INTO page_text (rid, item_id, page, text) VALUES (?, ?, 1, ?)",
                        arguments: [rid * Int64(Schema.pagesApart) + 1, id.rawValue, page])
                }
                if chance.once(in: 4), let words = text(&chance) {
                    try db.execute(
                        sql: """
                            INSERT INTO item_details (id, item_id, x, y, w, h, words, made_by,
                                                      created_at, updated_at, rev)
                            VALUES (?, ?, 0, 0, 1, 1, ?, 'cli_1', 0, 0, 0)
                            """, arguments: [DetailID.generate().rawValue, id.rawValue, words])
                }
                if !chance.once(in: 5) {
                    try db.execute(
                        sql:
                            "INSERT INTO item_analysis (item_id, state, analyzed_at) VALUES (?, ?, 0)",
                        arguments: [id.rawValue, chance.once(in: 6) ? "failed" : "done"])
                }
                for index in 0..<chance.number(0...3) {
                    try db.execute(
                        sql: """
                            INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                            VALUES (?, ?, ?, 0, 0, 0, ?, 0)
                            """,
                        arguments: [
                            id.rawValue, index,
                            chance.once(in: 9)
                                ? "none" : String(format: "#%06X", chance.number(0...40)),
                            chance.once(in: 9) ? 0 : 0.5,
                        ])
                }
            }
            for batch in batches {
                let touched = chance.some(of: ids, atMost: ids.count).map {
                    ["update": ["table": "items", "key": ["id": $0.rawValue]] as [String: Any]]
                }
                let forward = try JSONSerialization.data(withJSONObject: touched)
                try db.execute(
                    sql: """
                        INSERT INTO activity (id, batch_id, client_id, kind, at, forward, inverse, rev)
                        VALUES (?, ?, 'cli_1', 'items.update', 0, ?, '[]', 0)
                        """,
                    arguments: [
                        ActivityID.generate().rawValue, batch.rawValue,
                        String(decoding: forward, as: UTF8.self),
                    ])
            }
            return (ids, chance)
        }
        chance = end
        return ids
    }

    /// From no condition at all to every one at once.
    static func question(_ chance: inout Chance, moments: Int) -> (
        filter: ItemFilter, sort: ItemSort
    ) {
        let many = chance.once(in: 4)
        func rarely(_ chance: inout Chance, _ times: Int) -> Bool {
            chance.once(in: many ? 2 : times)
        }
        var filter = ItemFilter(
            scope: chance.once(in: 2)
                ? .library : chance.one(of: [.unsorted, .hidden, .trash, .all]))
        if rarely(&chance, 4) { filter.collections = Set(chance.some(of: collections, atMost: 2)) }
        if rarely(&chance, 4) { filter.tags = Set(chance.some(of: tags, atMost: 2)) }
        if rarely(&chance, 8) { filter.batch = chance.one(of: batches) }
        if rarely(&chance, 4) { filter.kinds = Set(chance.some(of: ItemKind.allCases, atMost: 4)) }
        if rarely(&chance, 2) {
            filter.text = chance.one(of: [
                "ink", "in", "ink poster", "red", "mid-century", "東京", "cafe", "loom red", "?!",
                " ",
                "nothing",
            ])
        }
        if rarely(&chance, 9) { filter.untagged = true }
        if rarely(&chance, 6) {
            filter.addedAfter = Date(millis: Int64(chance.number(0...moments / 2)))
        }
        if rarely(&chance, 6) {
            filter.addedBefore = Date(millis: Int64(chance.number(moments / 2...moments + 1)))
        }
        if rarely(&chance, 6) { filter.picture = chance.once(in: 2) }
        if rarely(&chance, 3) { filter.color = color }
        return (
            filter,
            chance.one(of: [.newest, .oldest, .mostViewed, .nearestColor, .bestMatch, .byColor])
        )
    }

    /// The whole list, worked out in memory from every item's own row, with the keys of its order.
    static func plainly(
        _ db: Database, _ filter: ItemFilter, _ sort: ItemSort,
        place: (([StoredColor]) -> Int)? = place
    ) throws -> [(row: LayoutRow, keys: [Int64])] {
        let matching = try LibraryStore.matching(db, filter)
        let phrases = SearchWords.phrases(filter.text ?? "")
        let fits = phrases.isEmpty ? [:] : try LibraryStore.fits(db, filter, phrases: phrases)
        var list: [(row: LayoutRow, keys: [Int64])] = []
        for row in try Row.fetchAll(
            db,
            sql: """
                SELECT items.id AS id, added_at, view_count, \(LibraryStore.layoutSize),
                       \(LibraryStore.textAmount), \(LibraryStore.isPage), placeholder
                FROM \(matching.source) WHERE \(matching.clause)
                """, arguments: matching.arguments)
        {
            let id: String = row["id"]
            let added: Int64 = row["added_at"]
            let colors = try Row.fetchAll(
                db,
                sql: """
                    SELECT hex, weight FROM item_colors WHERE item_id = ? AND EXISTS (
                        SELECT 1 FROM item_analysis WHERE item_id = ? AND state = 'done')
                    ORDER BY idx
                    """, arguments: [id, id]
            ).compactMap { StoredColor(hex: $0["hex"], weight: $0["weight"]) }
            let match = filter.color?.measure(colors)
            if filter.color != nil, match == nil { continue }
            let keys: [Int64]
            switch sort {
            case .nearestColor where match != nil:
                keys = [match!.key, -Int64(match!.share), -added]
            // Without words nothing fits better than anything else.
            case .bestMatch where !phrases.isEmpty || match != nil: keys = [fits[id] ?? 0, -added]
            case .byColor where place != nil: keys = [Int64(place!(colors)), -added]
            case .mostViewed: keys = [row["view_count"]]
            // Nor has any picture a place where none are brought.
            case .newest, .oldest, .nearestColor, .bestMatch, .byColor, .byLikeness: keys = [added]
            }
            list.append((LibraryStore.layoutRow(row), keys))
        }
        return list.sorted {
            comes(($0.keys, $0.row.id.rawValue), before: ($1.keys, $1.row.id.rawValue), sort)
        }
    }

    /// Whether an item with these keys and this id stands before another. A single key is as it is
    /// stored, and the larger comes first in every order but `oldest`; of several each is written so
    /// that the smaller does. The larger id comes first in every order but `oldest`.
    static func comes(
        _ one: (keys: [Int64], id: String), before other: (keys: [Int64], id: String),
        _ sort: ItemSort
    ) -> Bool {
        if one.keys != other.keys {
            return one.keys.count == 1 && sort != .oldest
                ? other.keys.lexicographicallyPrecedes(one.keys)
                : one.keys.lexicographicallyPrecedes(other.keys)
        }
        return sort == .oldest ? one.id < other.id : one.id > other.id
    }
}

/// Every page of every order is the piece of the whole list that it should be, whether its order is
/// kept from the page before or worked out anew.
@Suite struct ListPagesTests {
    /// How many questions a library is asked; `SQUURL_LIST_SEEDS=100...400` asks as many libraries.
    private static let questions = 60
    private static let seeds: [UInt64] = {
        let bounds = (ProcessInfo.processInfo.environment["SQUURL_LIST_SEEDS"] ?? "1...6")
            .split(separator: ".").compactMap { UInt64($0) }
        return bounds.count == 2 ? Array(bounds[0]...bounds[1]) : bounds
    }()

    @Test(arguments: seeds)
    func everyPageIsAPieceOfTheWholeList(_ seed: UInt64) async throws {
        var chance = Chance(state: seed)
        let dir = try TempDir()
        let store = try makeStore(dir)
        let count = chance.one(of: [0, 1, 2, 30, 150, 400])
        // Row numbers can be large, and then most of them are nobody's.
        let firstRow = chance.one(of: [1, 1, 90_000_000_000_000])
        _ = try await ChanceLibrary.fill(store, count, &chance, firstRow: firstRow)
        for number in 0..<Self.questions {
            let (filter, sort) = ChanceLibrary.question(&chance, moments: max(2, count / 9))
            let place = chance.once(in: 8) ? nil : ChanceLibrary.place
            let whole = try await store.pool.read { db in
                try ChanceLibrary.plainly(db, filter, sort, place: place)
            }
            let half = max(1, whole.count / 2)
            for limit in Set([1, 7, half, max(1, whole.count), whole.count + 1]) {
                // One at a time through a long list says no more than through its beginning.
                let most = limit == 1 ? 12 : Int.max
                for run in [nil, number * 10] {
                    let isForgotten = run != nil && chance.once(in: 3)
                    var (at, pages): (Int, Int) = (0, 0)
                    var cursor: PageCursor?
                    repeat {
                        let page = try await store.queryLayout(
                            filter, sort: sort, place: place, run: run, after: cursor, limit: limit)
                        let end = min(whole.count, at + limit)
                        let next =
                            end < whole.count
                            ? PageCursor(
                                sortKeys: whole[end - 1].keys, id: whole[end - 1].row.id.rawValue)
                            : nil
                        let isRight =
                            page.rows == whole[at..<end].map(\.row) && page.total == whole.count
                            && page.next == next
                        #expect(
                            isRight,
                            "seed \(seed), question \(number): \(filter) by \(sort), \(limit) at a time from \(at)"
                        )
                        guard isRight else { return }
                        (at, cursor, pages) = (end, next, pages + 1)
                        if isForgotten, let run { store.keptOrders.end(run) }
                    } while cursor != nil && pages < most
                }
            }
        }
        try await store.close()
    }

    /// What a person and agents do between two pages.
    private struct Meanwhile {
        var store: LibraryStore
        var clock: TestClock
        var ids: [ItemID]
        /// The items something was done to.
        var touched = Set<ItemID>()
        var done: [ActivityID] = []

        mutating func change(_ chance: inout Chance) async throws {
            clock.advance(Double(chance.number(1...50)) / 1000)
            let id = chance.one(of: ids)
            guard try await !store.items([id]).isEmpty else { return }
            var activity: ActivityID?
            switch chance.number(0...13) {
            case 0, 1: activity = try await store.setItemState(.trashed, true, ids: [id]).activity
            case 2: activity = try await store.setItemState(.trashed, false, ids: [id]).activity
            case 3: activity = try await store.setItemState(.hidden, true, ids: [id]).activity
            case 4: activity = try await store.setItemState(.hidden, false, ids: [id]).activity
            case 5:
                let text = chance.one(of: ["loom", "ink", "ink poster red"])
                activity = try await store.updateItemDetails(
                    id, ItemDetailsPatch(title: .set(text), note: .set(text)))
            case 6:
                activity = try await store.removeFromCollection(
                    [id], chance.one(of: ChanceLibrary.collections)
                ).activity
            case 7:
                activity = try await store.addToCollection(
                    [id], chance.one(of: ChanceLibrary.collections)
                ).activity
            case 8:
                activity = try await store.tagItems(
                    named: chance.one(of: ["ink", "quiet"]), [id]
                ).activity
            case 9:
                _ = try await store.setItemState(.trashed, true, ids: [id])
                _ = try await store.deleteForever([id])
            case 10, 11:
                // The newest row goes, and what is added next gets its number.
                let last = try await store.pool.read { db in
                    try String.fetchOne(db, sql: "SELECT id FROM items ORDER BY rid DESC LIMIT 1")
                }.map(ItemID.init(unchecked:))!
                touched.insert(last)
                _ = try await store.setItemState(.trashed, true, ids: [last])
                _ = try await store.deleteForever([last])
                _ = try await store.addItems([
                    NewItem(.note("ink poster red \(clock.now.timeIntervalSince1970)"))
                ])
                return
            case 12:
                guard let last = done.popLast() else { return }
                // Refused where the item was changed or deleted since.
                if let undone = try? await store.undo(last), chance.once(in: 2) {
                    _ = try? await store.undo(undone)
                }
                return
            default:
                let name = "Ink, red \(clock.now.timeIntervalSince1970)"
                _ = try await store.addItems(
                    [NewItem(.note(name)), NewItem(.note(name + "!"))],
                    collection: ChanceLibrary.collections[0])
                return
            }
            touched.insert(id)
            if let activity { done.append(activity) }
        }
    }

    /// Each row belongs to the list when its page is given out, none that nobody touched comes twice
    /// or is left out, and while the order is kept no row at all comes twice.
    @Test(arguments: seeds)
    func whatNobodyTouchesIsOnOnePage(_ seed: UInt64) async throws {
        var chance = Chance(state: seed &+ 1_000_000)
        for number in 0..<12 {
            let dir = try TempDir()
            let clock = TestClock()
            let store = try makeStore(dir, clock: clock)
            let ids = try await ChanceLibrary.fill(store, 120, &chance)
            var (filter, sort) = ChanceLibrary.question(&chance, moments: 13)
            filter.batch = nil
            var meanwhile = Meanwhile(store: store, clock: clock, ids: ids)
            let question = (filter, sort)
            func whole() async throws -> [ItemID] {
                try await store.pool.read { db in
                    try ChanceLibrary.plainly(db, question.0, question.1).map(\.row.id)
                }
            }
            let name = "seed \(seed), question \(number): \(filter) by \(sort)"
            let start = try await whole()
            let isKept =
                !SearchWords.phrases(filter.text ?? "").isEmpty || filter.color != nil
                || sort == .byColor
            let forgets = chance.once(in: 3)
            var seen: [ItemID] = []
            var cursor: PageCursor?
            repeat {
                let limit = chance.number(1...9)
                let before = cursor
                let page = try await store.queryLayout(
                    filter, sort: sort, place: ChanceLibrary.place, run: number, after: before,
                    limit: limit)
                let now = try await whole()
                #expect(Set(now).isSuperset(of: page.rows.map(\.id)), "\(name)")
                if page.next != nil, chance.once(in: 3) {
                    // Asked for again, an answer that was lost is the same.
                    let again = try await store.queryLayout(
                        filter, sort: sort, place: ChanceLibrary.place, run: number, after: before,
                        limit: limit)
                    #expect(again == page, "\(name)")
                }
                if !isKept { #expect(page.total == now.count, "\(name)") }
                seen += page.rows.map(\.id)
                if isKept, !forgets, page.next == nil {
                    #expect(page.total == seen.count, "\(name)")
                }
                cursor = page.next
                for _ in 0..<chance.number(0...3) { try await meanwhile.change(&chance) }
                if forgets, chance.once(in: 3) { store.keptOrders.end(number) }
            } while cursor != nil
            let untouched = start.filter { !meanwhile.touched.contains($0) }
            #expect(
                seen.filter { start.contains($0) && !meanwhile.touched.contains($0) } == untouched,
                "\(name)")
            if isKept, !forgets { #expect(Set(seen).count == seen.count, "twice: \(name)") }
            try await store.close()
        }
    }

    /// A page that is asked for after its order has gone (the time was up, memory was short, others
    /// took the room) is what a reading of the list as it is by then has behind the cursor, whatever
    /// was changed before. So nothing that kept its place is left out or comes twice.
    @Test(arguments: seeds)
    func aPageWhoseOrderHasGoneIsReadAnew(_ seed: UInt64) async throws {
        var chance = Chance(state: seed &+ 2_000_000)
        for number in 0..<12 {
            let dir = try TempDir()
            let clock = TestClock()
            var options = clock.options
            // Every other library lets the time be up by itself.
            let isTimed = number % 2 == 0
            if isTimed { options.orderTime = .milliseconds(20) }
            let store = try LibraryStore.create(at: dir.libraryURL, name: "Test", options: options)
            let ids = try await ChanceLibrary.fill(store, 90, &chance)
            var (filter, sort) = ChanceLibrary.question(&chance, moments: 10)
            filter.batch = nil
            let (asked, order) = (filter, sort)
            var meanwhile = Meanwhile(store: store, clock: clock, ids: ids)
            let name = "seed \(seed), question \(number): \(filter) by \(sort)"
            var cursor: PageCursor?
            repeat {
                let limit = chance.number(3...12)
                let before = cursor
                let page = try await store.queryLayout(
                    filter, sort: sort, place: ChanceLibrary.place, run: number, after: before,
                    limit: limit)
                let whole = try await store.pool.read { db in
                    try ChanceLibrary.plainly(db, asked, order)
                }
                let rest = whole.drop {
                    guard let before else { return false }
                    return !ChanceLibrary.comes(
                        (before.sortKeys, before.id), before: ($0.keys, $0.row.id.rawValue), sort)
                }
                #expect(page.rows == rest.prefix(limit).map(\.row), "\(name)")
                #expect(page.total == whole.count, "\(name)")
                #expect((page.next == nil) == (rest.count <= limit), "\(name)")
                cursor = page.next
                for _ in 0..<chance.number(0...4) { try await meanwhile.change(&chance) }
                if isTimed {
                    for _ in 0..<2000 where !store.keptOrders.runs.isEmpty {
                        try await Task.sleep(for: .milliseconds(5))
                    }
                    #expect(store.keptOrders.runs == [])
                } else {
                    store.letGoOfLists()
                }
            } while cursor != nil
            try await store.close()
        }
    }

    /// The same while others write at the same moment, and more ask one question than orders are kept
    /// for it.
    @Test func manyAskWhileOthersWrite() async throws {
        let dir = try TempDir()
        let store = try LibraryStore.create(
            at: dir.libraryURL, name: "Test",
            options: LibraryStore.OpenOptions(dailySnapshot: false))
        var chance = Chance(state: 77)
        let ids = try await ChanceLibrary.fill(store, 600, &chance)
        let still = Set(ids.enumerated().filter { $0.offset % 3 != 0 }.map(\.element))
        let others = ids.filter { !still.contains($0) }
        let lists: [(ItemFilter, ItemSort)] = [
            (ItemFilter(text: "ink"), .bestMatch),
            (ItemFilter(color: ChanceLibrary.color), .nearestColor),
            (ItemFilter(), .byColor), (ItemFilter(), .oldest),
        ]
        var wanted: [[ItemID]] = []
        for (filter, sort) in lists {
            wanted.append(
                try await store.pool.read { db in
                    try ChanceLibrary.plainly(db, filter, sort).map(\.row.id)
                }.filter(still.contains))
        }
        let whole = wanted
        try await withThrowingTaskGroup(of: Void.self) { group in
            for writer in 0..<2 {
                group.addTask {
                    var chance = Chance(state: UInt64(writer))
                    for _ in 0..<150 {
                        let id = chance.one(of: others)
                        let isOn = chance.once(in: 2)
                        if chance.once(in: 3) {
                            _ = try await store.setItemState(.hidden, isOn, ids: [id])
                        } else {
                            _ = try await store.setItemState(.trashed, isOn, ids: [id])
                        }
                    }
                }
            }
            for client in 0..<24 {
                group.addTask {
                    let (filter, sort) = lists[client % lists.count]
                    var seen: [ItemID] = []
                    var cursor: PageCursor?
                    repeat {
                        let page = try await store.queryLayout(
                            filter, sort: sort, place: ChanceLibrary.place, run: client,
                            after: cursor, limit: 5 + client)
                        seen += page.rows.map(\.id)
                        cursor = page.next
                    } while cursor != nil
                    #expect(seen.filter(still.contains) == whole[client % lists.count], "\(sort)")
                    #expect(Set(seen).count == seen.count, "twice: \(sort)")
                }
            }
            try await group.waitForAll()
        }
        #expect(store.keptOrders.runs == [])
        try await store.close()
    }
}
