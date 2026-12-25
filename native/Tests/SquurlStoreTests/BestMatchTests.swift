import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// The order `bestMatch` (packages/api/README.md, "Best match"), held against a plain reading of
/// every text, on libraries whose words stand in every place there is.
@Suite struct BestMatchTests {
    private struct Dice: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }

        /// A few words, often none.
        mutating func some() -> String? {
            let count = Int.random(in: 0...4, using: &self) - 2
            guard count > 0 else { return nil }
            return (0..<count).map { _ in BestMatchTests.words.randomElement(using: &self)! }
                .joined(separator: Bool.random(using: &self) ? " " : ", ")
        }
    }

    private static let words = [
        "car", "Cars", "cards", "carved", "ink", "inkwell", "Lamp", "lampshade", "loom",
    ]

    /// An item as the test knows it: its texts by how near they are to the person.
    private struct Fact {
        var id: ItemID
        var added: Int64
        var groups: [[String]]
        var isRed: Bool
        var isFiled: Bool

        /// Nil when some word stands nowhere.
        func fit(_ search: String) -> Int? {
            let groups = groups.map { texts in
                texts.flatMap { text in
                    text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init)
                }
            }
            var sum = 0
            for word in Set(search.lowercased().split(separator: " ").map(String.init)) {
                guard let group = groups.firstIndex(where: { $0.contains { $0.hasPrefix(word) } })
                else { return nil }
                sum += 2 * group + (groups[group].contains(word) ? 0 : 1)
            }
            return sum
        }
    }

    private static let collection = CollectionID(unchecked: "col_01K70000000000000000000001")
    private static let red = ColorCondition(color: 0xFF0000) { colors in
        colors.contains { $0.color == 0xFF0000 } ? ColorMatch(tenths: 0, share: 1000) : nil
    }

    /// Items straight into the tables; the index follows by its triggers.
    private static func fill(_ store: LibraryStore, _ count: Int, _ dice: inout Dice) async throws
        -> [Fact]
    {
        var facts: [Fact] = []
        var rows: [(Fact, [String?])] = []
        for _ in 0..<count {
            let texts = (0..<11).map { _ in dice.some() }
            let added = Int64.random(in: 1...20, using: &dice)
            let fact = Fact(
                // Ids in no order of time, so that a tie is told by the id alone.
                id: ItemID.generate(
                    at: Date(timeIntervalSince1970: Double.random(in: 0...1e6, using: &dice))),
                added: added,
                groups: [
                    [texts[0], texts[1], texts[2]].compactMap(\.self),
                    [texts[3], texts[4], texts[5], texts[6], texts[10]].compactMap(\.self),
                    [texts[7], texts[8], texts[9]].compactMap(\.self),
                ], isRed: Bool.random(using: &dice), isFiled: Bool.random(using: &dice))
            facts.append(fact)
            rows.append((fact, texts))
        }
        let filled = rows
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO collections (id, name, created_at, updated_at, rev)
                    VALUES (?, 'Filed', 0, 0, 0)
                    """, arguments: [Self.collection.rawValue])
            for (fact, texts) in filled {
                let id = fact.id.rawValue
                try db.execute(
                    sql: """
                        INSERT INTO items (id, kind, title, note, author, original_name, source_title,
                                           source_url, width, height, added_at, updated_at, rev)
                        VALUES (?, 'image', ?, ?, ?, ?, ?, ?, 10, 10, ?, 0, 0)
                        """,
                    arguments: [
                        id, texts[0], texts[1], texts[3], texts[4], texts[5], texts[6], fact.added,
                    ])
                let rid = db.lastInsertedRowID
                if let tag = texts[2] {
                    let tagID = TagID.generate().rawValue
                    try db.execute(
                        sql: "INSERT INTO tags (id, name, created_at, rev) VALUES (?, ?, 0, 0)",
                        arguments: [tagID, "\(tag) #\(rid)"])
                    try db.execute(
                        sql: """
                            INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                            VALUES (?, ?, 'user', 0, 0)
                            """, arguments: [id, tagID])
                }
                for (source, text) in [("ocr", texts[7]), (LibraryStore.labelsSource, texts[8])] {
                    guard let text else { continue }
                    try db.execute(
                        sql: """
                            INSERT INTO item_text (item_id, source, text, updated_at, rev)
                            VALUES (?, ?, ?, 0, 0)
                            """, arguments: [id, source, text])
                }
                if let page = texts[9] {
                    // On the second page, after one that holds nothing asked for.
                    for (number, text) in [(1, "blank"), (2, page)] {
                        try db.execute(
                            sql: """
                                INSERT INTO page_text (rid, item_id, page, text) VALUES (?, ?, ?, ?)
                                """,
                            arguments: [
                                rid * Int64(Schema.pagesApart) + Int64(number), id, number, text,
                            ])
                    }
                }
                if let words = texts[10] {
                    // In the second detail, after one that says nothing asked for.
                    for text in ["blank", words] {
                        try db.execute(
                            sql: """
                                INSERT INTO item_details (id, item_id, x, y, w, h, words, made_by,
                                                          created_at, updated_at, rev)
                                VALUES (?, ?, 0, 0, 1, 1, ?, 'cli_1', 0, 0, 0)
                                """, arguments: [DetailID.generate().rawValue, id, text])
                    }
                }
                try db.execute(
                    sql:
                        "INSERT INTO item_analysis (item_id, state, analyzed_at) VALUES (?, 'done', 0)",
                    arguments: [id])
                try db.execute(
                    sql: """
                        INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                        VALUES (?, 0, ?, 0, 0, 0, 1, 0)
                        """, arguments: [id, fact.isRed ? "#ff0000" : "#00ff00"])
                if fact.isFiled {
                    try db.execute(
                        sql: """
                            INSERT INTO collection_items (collection_id, item_id, added_at, rev)
                            VALUES (?, ?, 0, 0)
                            """, arguments: [Self.collection.rawValue, id])
                }
            }
        }
        return facts
    }

    private static func pages(_ store: LibraryStore, _ filter: ItemFilter, limit: Int) async throws
        -> (ids: [ItemID], totals: Set<Int>)
    {
        var (ids, totals): ([ItemID], Set<Int>) = ([], [])
        var cursor: PageCursor?
        repeat {
            let page = try await store.queryLayout(
                filter, sort: .bestMatch, after: cursor, limit: limit)
            ids += page.rows.map(\.id)
            totals.insert(page.total)
            cursor = page.next
        } while cursor != nil
        return (ids, totals)
    }

    @Test(arguments: [1, 2, 3, 4] as [UInt64])
    func theOrderIsWhatAPlainReadingSays(_ seed: UInt64) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var dice = Dice(state: seed)
        let facts = try await Self.fill(store, 160, &dice)
        for search in ["car", "ca", "cards", "ink car", "lamp ink car", "Lam LOOM", "loom loom"] {
            for (isRed, isFiled) in [(false, false), (true, false), (false, true), (true, true)] {
                let wanted = facts.compactMap { fact -> (fact: Fact, fit: Int)? in
                    guard !isRed || fact.isRed, !isFiled || fact.isFiled else { return nil }
                    return fact.fit(search).map { (fact, $0) }
                }.sorted {
                    ($0.fit, $1.fact.added, $1.fact.id.rawValue)
                        < ($1.fit, $0.fact.added, $0.fact.id.rawValue)
                }.map(\.fact.id)
                let filter = ItemFilter(
                    collections: isFiled ? [Self.collection] : [], text: search,
                    color: isRed ? Self.red : nil)
                for limit in [3, 7, 1000] {
                    let found = try await Self.pages(store, filter, limit: limit)
                    #expect(found.ids == wanted, "\(search), \(limit) at a time")
                    #expect(found.totals == [wanted.count])
                }
                // The same items, whatever the order.
                let newest = try await store.queryLayout(filter)
                #expect(Set(newest.rows.map(\.id)) == Set(wanted))
            }
        }
    }

    @Test func wordsTypedTogetherAndScriptsWithoutSpaces() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        var titles: [ItemID: String] = [:]
        for title in ["mid-century", "mid-centuryish", "東京都", "新東京", "CAFÉ", "Cafés", "서울", "서울역"] {
            clock.advance(1)
            let added = try await store.addItems([
                NewItem(.note("n \(titles.count)"), details: ItemDetails(title: title))
            ])
            guard case .added(let id) = added.outcomes.first else {
                throw StoreError.invalid("add")
            }
            titles[id] = title
        }
        for (search, wanted) in [
            ("mid-century", ["mid-century", "mid-centuryish"]), ("cafe", ["CAFÉ", "Cafés"]),
            // Every character is a word, so both hold it whole and the newer is first.
            ("東京", ["新東京", "東京都"]), ("서울", ["서울", "서울역"]),
        ] {
            let page = try await store.queryLayout(ItemFilter(text: search), sort: .bestMatch)
            #expect(page.rows.map { titles[$0.id] } == wanted, "\(search)")
        }
    }

    @Test func aPagePastTheEndStillCounts() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try await store.addItems([NewItem(.note("ink")), NewItem(.note("inkwell"))])
        let filter = ItemFilter(text: "ink")
        let end = PageCursor(sortKeys: [99, 0], id: "itm_")
        let page = try await store.queryLayout(filter, sort: .bestMatch, after: end)
        #expect(page == ItemPage(rows: [], total: 2, next: nil))
        let none = try await store.queryLayout(ItemFilter(text: "?!"), sort: .bestMatch)
        #expect(none == ItemPage(rows: [], total: 0, next: nil))
    }
}
