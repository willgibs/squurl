import Foundation
import GRDB
import SquurlModels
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

    @Test func aWordIsNamedAsItWasTyped() {
        let asked = SearchWords.asked("“Görvelt” 東京、 GÖRVELT x-ray Ａ４")
        #expect(asked.map(\.phrase) == ["gorvelt", "東 京", "x", "ray", "a4"])
        #expect(asked.map(\.typed) == ["Görvelt", "東京", "x", "ray", "Ａ４"])
        #expect(Closest.words("the X-ray of a 7").map(\.phrase) == ["ray"])
    }
}
