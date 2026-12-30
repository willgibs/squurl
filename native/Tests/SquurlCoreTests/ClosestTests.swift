import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// What comes closest to a search that finds nothing (contract 1.1.0; packages/api/README.md, "What
/// comes closest"): the table both cores read, and what the table is too small to show.
@Suite struct ClosestTests {
    private struct Pairs: Decodable {
        struct Item: Decodable {
            var title: String
            var note: String?
            var tags: [String]?
            var author: String?
            var sourceUrl: String?
            var text: String?
            var labels: [String]?
            /// What is said of parts of its picture.
            var details: [String]?
            var palette: [[Int]]?
            /// Words on its pages, as a PDF has them.
            var page: String?
        }

        struct Search: Decodable {
            var text: String
            var closest: API.ClosestAnswer?
            var finds: [String]
        }

        var items: [Item]
        var searches: [Search]
    }

    /// Items straight into the tables, the first the newest; the index follows by its triggers.
    private static func fill(_ store: LibraryStore, _ items: [Pairs.Item]) async throws -> [ItemID]
    {
        try await store.pool.write { db in
            var tagIDs: [String: String] = [:]
            return try items.enumerated().map { place, item in
                let id = ItemID.generate(at: Date(timeIntervalSince1970: 1e9 - Double(place)))
                try db.execute(
                    sql: """
                        INSERT INTO items (id, kind, title, note, author, source_url, width, height,
                                           added_at, updated_at, rev)
                        VALUES (?, 'image', ?, ?, ?, ?, 10, 10, ?, 0, 0)
                        """,
                    arguments: [
                        id.rawValue, item.title, item.note, item.author, item.sourceUrl,
                        1_000_000 - place,
                    ])
                let rid = db.lastInsertedRowID
                for tag in item.tags ?? [] {
                    let known = tagIDs[tag] ?? TagID.generate().rawValue
                    if tagIDs[tag] == nil {
                        tagIDs[tag] = known
                        try db.execute(
                            sql: "INSERT INTO tags (id, name, created_at, rev) VALUES (?, ?, 0, 0)",
                            arguments: [known, tag])
                    }
                    try db.execute(
                        sql: """
                            INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                            VALUES (?, ?, 'user', 0, 0)
                            """, arguments: [id.rawValue, known])
                }
                let labels = item.labels?.joined(separator: "\n")
                for (source, text) in [("ocr", item.text), (LibraryStore.labelsSource, labels)] {
                    guard let text else { continue }
                    try db.execute(
                        sql: """
                            INSERT INTO item_text (item_id, source, text, updated_at, rev)
                            VALUES (?, ?, ?, 0, 0)
                            """, arguments: [id.rawValue, source, text])
                }
                for words in item.details ?? [] {
                    try db.execute(
                        sql: """
                            INSERT INTO item_details (id, item_id, x, y, w, h, words, made_by,
                                                      created_at, updated_at, rev)
                            VALUES (?, ?, 0, 0, 1, 1, ?, 'cli_1', 0, 0, 0)
                            """, arguments: [DetailID.generate().rawValue, id.rawValue, words])
                }
                if let page = item.page {
                    try db.execute(
                        sql: "INSERT INTO page_text (rid, item_id, page, text) VALUES (?, ?, 1, ?)",
                        arguments: [rid * Int64(Schema.pagesApart) + 1, id.rawValue, page])
                }
                try db.execute(
                    sql: """
                        INSERT INTO item_analysis (item_id, state, analyzed_at) VALUES (?, 'done', 0)
                        """, arguments: [id.rawValue])
                for (index, entry) in (item.palette ?? []).enumerated() {
                    try db.execute(
                        sql: """
                            INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                            VALUES (?, ?, ?, 0, 0, 0, ?, 0)
                            """,
                        arguments: [
                            id.rawValue, index, String(format: "#%06X", entry[0]), entry[1],
                        ])
                }
                return id
            }
        }
    }

    private static func closest(
        _ store: LibraryStore, _ text: String, _ filter: ItemFilter = ItemFilter(),
        limit: Int = 2000
    ) async throws -> (ids: [ItemID], total: Int, words: ClosestWords?) {
        var (ids, total, words): ([ItemID], Int, ClosestWords?) = ([], 0, nil)
        var cursor: PageCursor?
        repeat {
            let found = try await store.queryClosest(
                filter, words: Closest.words(text), enough: API.Limits.closestEnough,
                most: API.Limits.closestMax, after: cursor, limit: limit)
            if cursor != nil { #expect(found.words == words && found.page.total == total) }
            ids += found.page.rows.map(\.id)
            (total, words, cursor) = (found.page.total, found.words, found.page.next)
        } while cursor != nil
        return (ids, total, words)
    }

    @Test func theTableBothCoresRead() async throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appending(path: "packages/api/conformance/closest-pairs.json")
        let pairs = try JSONDecoder().decode(Pairs.self, from: Data(contentsOf: url))
        #expect(pairs.items.count >= 20 && pairs.searches.count >= 30)
        let h = try Harness()
        let store = h.core.store
        let ids = try await Self.fill(store, pairs.items)
        let titles = Dictionary(
            zip(ids, pairs.items.map(\.title)), uniquingKeysWith: { first, _ in first })
        for search in pairs.searches {
            let matches = try await store.queryLayout(ItemFilter(text: search.text))
            var (found, words) = (matches.rows.map(\.id), nil as ClosestWords?)
            if matches.total == 0 {
                (found, _, words) = try await Self.closest(store, search.text)
            }
            #expect(found.map { titles[$0] ?? "?" } == search.finds, "\(search.text)")
            let says = words.map {
                API.ClosestAnswer(
                    words: $0.words, most: $0.most, missing: $0.missing, colors: $0.colors)
            }
            #expect(says == search.closest, "\(search.text)")
        }
    }

    private static func item(
        _ title: String, tags: [String] = [], color: Int = 0x7D7F7A, page: String? = nil
    ) -> Pairs.Item {
        Pairs.Item(title: title, tags: tags, palette: [[color, 1000]], page: page)
    }

    /// Near misses end at the most there are, cut where many are level; what has every word does not.
    @Test func whereTheyEnd() async throws {
        let h = try Harness()
        let store = h.core.store
        let many = API.Limits.closestMax + 20
        // The oldest lamp is the nearest to green, so all that are level have to be asked.
        let lamps = (0..<many).map {
            Self.item("lamp", color: $0 == many - 1 ? 0x186C74 : 0x7D7F7A)
        }
        let greens = (0..<many).map { _ in Self.item("moss", color: 0x43A047) }
        let ids = try await Self.fill(store, lamps + greens)
        let whole = try await Self.closest(store, "green lamp")
        #expect(whole.total == API.Limits.closestMax)
        #expect(whole.ids == [ids[many - 1]] + ids.prefix(API.Limits.closestMax - 1))
        #expect(whole.words == ClosestWords(words: 2, most: 1, missing: [], colors: []))
        #expect(try await Self.closest(store, "green lamp", limit: 7).ids == whole.ids)
        let green = try await Self.closest(store, "green", limit: 7)
        #expect(green.total == many && green.ids == Array(ids.suffix(many)))
        #expect(green.words == ClosestWords(words: 1, most: 1, missing: [], colors: ["green"]))
    }

    /// The items a filter leaves out are not listed and do not make a word a known one.
    @Test func aFilterHolds() async throws {
        let h = try Harness()
        let store = h.core.store
        let ids = try await Self.fill(
            store,
            [
                Self.item("chair", tags: ["oak"]), Self.item("lamp", color: 0x43A047),
                Self.item("moss", color: 0x43A047),
                Self.item("manual", page: "how a chair is made"),
                Self.item("vase"),
            ])
        try await store.trash([ids[1]])
        try await store.setHidden([ids[2]], true)
        let library = try await Self.closest(store, "chair lamp green")
        #expect(library.ids == [ids[0], ids[3]])
        #expect(library.words?.missing == ["lamp", "green"] && library.words?.colors == [])
        let all = try await Self.closest(store, "chair lamp green", ItemFilter(scope: .all))
        #expect(all.ids == [ids[0], ids[3], ids[2]] && all.words?.colors == ["green"])
        let trash = try await Self.closest(store, "chair lamp green", ItemFilter(scope: .trash))
        #expect(trash.ids == [ids[1]] && trash.words?.missing == ["chair"])

        let collection = try await store.createCollection(named: "Filed")
        _ = try await store.addToCollection([ids[3], ids[4]], collection)
        let filed = try await Self.closest(
            store, "chair vase shelf", ItemFilter(collections: [collection]))
        #expect(filed.ids == [ids[4], ids[3]] && filed.words?.missing == ["shelf"])
        let gray = try await Self.closest(
            store, "moss oak", ItemFilter(scope: .all, color: Colors.condition(0x43A047)))
        #expect(gray.ids == [ids[2]] && gray.words?.missing == ["oak"])
    }

    /// A library described in part: what a search found by the colors of its pictures it goes on
    /// finding when a description holds the color's name. An item with every word outside its
    /// description ends the search for the color, as before.
    @Test func aDescriptionDoesNotEndTheSearchForAColor() async throws {
        let h = try Harness()
        let store = h.core.store
        let app = try await h.session()
        func query(_ text: String, _ filter: [String: Any] = [:]) async throws -> (
            ids: [String], total: Int?, closest: [String: Any]?
        ) {
            var (ids, total, closest): ([String], Int?, [String: Any]?) = ([], nil, nil)
            var cursor: String?
            repeat {
                let params: [String: Any] =
                    cursor.map { ["cursor": $0, "limit": 2] }
                    ?? [
                        "filter": filter.merging(["text": text]) { $1 }, "closest": true,
                        "limit": 2,
                    ]
                let result = try await app.send("items.query", params).result
                ids += (result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
                (total, closest) = (result["total"] as? Int, result["closest"] as? [String: Any])
                cursor = result["cursor"] as? String
            } while cursor != nil
            return (ids, total, closest)
        }
        func describe(_ id: ItemID, _ words: String?) async throws {
            let outcome = try await store.writeDescriptions(
                [(id, words)], language: nil, replace: false, asPerson: true
            ).outcomes.first
            #expect(outcome?.status == (words == nil ? .removed : .written))
        }
        let ids = try await Self.fill(
            store,
            [
                Self.item("lamp", color: 0xF28C28), Self.item("lamp", color: 0xF28C28),
                Self.item("moss", color: 0xF28C28), Self.item("lamp"), Self.item("IMG 1"),
                Self.item("IMG 2"),
            ])
        try await store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET original_path = 'originals/none.png', ingest_state = 'ready'"
            )
        }
        let names = ids.map(\.rawValue)
        let (lamps, orange) = (Array(names[..<2]), Array(names[..<3]))
        #expect(try await query("orange lamp").ids == lamps)
        #expect(try await query("orange").ids == orange)

        try await describe(ids[4], "An orange lamp beside a bed")
        let both = try await query("orange lamp")
        #expect(both.ids == lamps + [names[4]] && both.total == 3)
        #expect(both.closest?["colors"] as? [String] == ["orange"])
        #expect(both.closest?["most"] as? Int == 2 && both.closest?["words"] as? Int == 2)
        let one = try await query("orange")
        #expect(one.ids == [names[4]] + orange && one.total == 4)
        #expect(one.closest?["colors"] as? [String] == ["orange"])
        // The other conditions hold, also for whether anything has the words outside a description.
        let trash = try await query("orange", ["scope": "trash"])
        #expect(trash.ids == [] && trash.closest == nil)

        // Where no picture has the color the search is the usual one, and so it is without a color.
        try await describe(ids[5], "A teal vase")
        for text in ["teal", "vase", "teal vase"] {
            let usual = try await query(text)
            #expect(usual.ids == [names[5]] && usual.closest == nil, "\(text)")
        }

        // The word in a title: only what has every word is listed, a description's too.
        _ = try await store.updateItemDetails(ids[3], ItemDetailsPatch(title: .set("orange lamp")))
        let usual = try await query("orange lamp")
        #expect(Set(usual.ids) == [names[3], names[4]] && usual.closest == nil)
    }

    @Test func aWordIsNamedAsItWasTyped() {
        let asked = SearchWords.asked("“Görvelt” 東京、 GÖRVELT x-ray Ａ４")
        #expect(asked.map(\.phrase) == ["gorvelt", "東 京", "x", "ray", "a4"])
        #expect(asked.map(\.typed) == ["Görvelt", "東京", "x", "ray", "Ａ４"])
        #expect(Closest.words("the X-ray of a 7").map(\.phrase) == ["ray"])
    }
}
