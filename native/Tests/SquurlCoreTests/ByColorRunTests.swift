import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Paging through the order `by_color` while pictures are being read, which is when an item's place
/// changes though it was in the answer all the time: from first page to last a run holds each such
/// item once, whoever else asks or writes in between. So does a run of contact sheets.
@Suite struct ByColorRunTests {
    enum Between: String, CaseIterable, Sendable {
        case nothing = "nothing else"
        case another = "another client begins"
        case theSame = "another client begins the same"
        case aChange = "the feed moves"
        case everything = "all of it"
    }

    private static let (red, orange, blue, gray) = (0xB3202A, 0xD06A28, 0x2348B0, 0x8A8A8A)

    /// What reading a picture leaves (`palette`), or what a file that changed does while it is read
    /// again (nil).
    private static func read(_ store: LibraryStore, _ id: String, _ palette: Int?) async throws {
        try await store.pool.write { db in
            for table in ["item_analysis", "item_colors"] {
                try db.execute(sql: "DELETE FROM \(table) WHERE item_id = ?", arguments: [id])
            }
            guard let palette else { return }
            try db.execute(
                sql:
                    "INSERT INTO item_analysis (item_id, state, analyzed_at) VALUES (?, 'done', 0)",
                arguments: [id])
            try db.execute(
                sql: """
                    INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                    VALUES (?, 0, ?, 0, 0, 0, 1, 0)
                    """, arguments: [id, String(format: "#%06X", palette)])
        }
    }

    /// The items on a page of either command.
    private static func ids(_ page: Reply) -> [String] {
        guard let entries = page.result["entries"] as? [[String: Any]] else {
            return ColorTests.ids(page)
        }
        return entries.compactMap { $0["id"] as? String }
    }

    @Test(arguments: Between.allCases, ["items.query", "items.sheet"])
    func aRunHoldsEachItemOnce(_ between: Between, _ command: String) async throws {
        let h = try Harness()
        let (red, orange, blue, gray) = (Self.red, Self.orange, Self.blue, Self.gray)
        let palettes = [red, red, red, orange, orange, blue, blue, gray, gray, nil, nil, nil]
        let ids = try await ColorTests.seed(h.core.store, palettes.map { $0.map { [($0, 1)] } })
        let agent = try await h.session(.agent, name: "One")
        let other = try await h.session()

        let first = try await agent.send(command, ["sort": "by_color", "limit": 2])
        #expect(first.ok, "\(first.json)")
        var found = Self.ids(first)
        #expect(found.count == 2)
        var cursor = first.result["cursor"] as? String
        // On no page yet, and now it belongs before all that was given out.
        try await Self.read(h.core.store, ids[9], 0xD81B60)
        // Given out already, and now it belongs at the end.
        try await Self.read(h.core.store, found[0], nil)
        while let next = cursor {
            if [.another, .everything].contains(between) {
                try await other.send(
                    "items.query", ["filter": ["scope": "all"], "sort": "by_color", "limit": 1])
            }
            if [.theSame, .everything].contains(between) {
                try await other.send("items.query", ["sort": "by_color", "limit": 2])
            }
            if [.aChange, .everything].contains(between) {
                let made = try await other.send("collections.create", ["name": "Posters"])
                #expect(made.ok, "\(made.json)")
            }
            let page = try await agent.send(command, ["cursor": next, "limit": 2])
            #expect(page.ok, "\(page.json)")
            #expect(page.result["total"] as? Int == ids.count)
            found += Self.ids(page)
            cursor = page.result["cursor"] as? String
        }
        #expect(Set(ids).subtracting(found) == [], "left out")
        #expect(found.count == Set(found).count, "twice")
    }

    /// Most of a library is read in one pass and a part of it item by item. Whatever stands in the
    /// tables, both go by the palette `items.get` shows.
    @Test func bothWaysOfReadingGoByThePaletteShown() async throws {
        let h = try Harness()
        let hexes = [
            "#B3202A", "D06A28", "#2348b0", "#8A8A8A", "#F4F1EA", "#101010", "#B3202A#", "+D81B60",
            "#GG0000", "", "#", "#1234567", "-10", "#00000",
        ]
        let weights = [0.5, 0.5, 0.25, 1.0 / 3, 0.0001, 0, -1, 1e300]
        let ids = try await ColorTests.seed(
            h.core.store, Array(repeating: nil, count: 300), sameTime: true)
        let part = "col_01K70000000000000000000001"
        try await h.core.store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO collections (id, name, created_at, updated_at, rev)
                    VALUES (?, 'Part', 0, 0, 0)
                    """, arguments: [part])
            for (n, id) in ids.enumerated() {
                if n % 7 > 0 {
                    try db.execute(
                        sql:
                            "INSERT INTO item_analysis (item_id, state, analyzed_at) VALUES (?, ?, 0)",
                        arguments: [id, n % 7 == 1 ? "failed" : "done"])
                }
                for index in 0..<(n % 9) {
                    try db.execute(
                        sql: """
                            INSERT INTO item_colors (item_id, idx, hex, l, a, b, weight, rev)
                            VALUES (?, ?, ?, 0, 0, 0, ?, 0)
                            """,
                        arguments: [
                            id, index, hexes[(n * 5 + index * index) % hexes.count],
                            weights[(n * 3 + index * 7) % weights.count],
                        ])
                }
                if n % 3 == 0 {
                    try db.execute(
                        sql: """
                            INSERT INTO collection_items (collection_id, item_id, added_at, rev)
                            VALUES (?, ?, 0, 0)
                            """, arguments: [part, id])
                }
            }
        }
        let records = try await h.core.store.items(ids.map { ItemID(unchecked: $0) })
        let places = Dictionary(
            uniqueKeysWithValues: records.map {
                ($0.id.rawValue, ColorOrder.place(Palette.entries($0.analysis?.palette ?? [])))
            })
        #expect(Set(places.values).count > 20)
        let wanted = ids.sorted { (places[$0]!, $1) < (places[$1]!, $0) }
        let app = try await h.session()
        let whole = try await app.send("items.query", ["sort": "by_color"])
        #expect(ColorTests.ids(whole) == wanted)
        let few = try await app.send(
            "items.query", ["filter": ["collectionIds": [part]], "sort": "by_color"])
        let filed = Set(ids.enumerated().filter { $0.offset % 3 == 0 }.map(\.element))
        #expect(ColorTests.ids(few) == wanted.filter(filed.contains))
    }

    /// An answer that was lost on its way is asked for again.
    @Test func aCursorUsedTwiceGivesTheSamePage() async throws {
        let h = try Harness()
        let ids = try await ColorTests.seed(
            h.core.store, [[(Self.red, 1)], [(Self.blue, 1)], [(Self.gray, 1)], nil, nil])
        let app = try await h.session()
        let first = try await app.send("items.query", ["sort": "by_color", "limit": 2])
        let cursor = try #require(first.result["cursor"] as? String)
        let once = try await app.send("items.query", ["cursor": cursor, "limit": 2])
        try await Self.read(h.core.store, ids[4], Self.red)
        let again = try await app.send("items.query", ["cursor": cursor, "limit": 2])
        #expect(ColorTests.ids(once) == [ids[2], ids[4]])
        #expect(ColorTests.ids(again) == ColorTests.ids(once))
    }

    /// A cursor is the client's to send, whatever it wrote in it.
    @Test(arguments: [
        "0~-9223372036854775808", "0~9223372036854775807", "-9223372036854775808~0",
        "9223372036854775807~-9223372036854775808",
    ])
    func aCursorAClientChangedIsAnswered(_ keys: String) async throws {
        let h = try Harness()
        _ = try await ColorTests.seed(h.core.store, [[(Self.red, 1)], [(Self.blue, 1)], nil])
        let agent = try await h.session(.agent, name: "One")
        let first = try await agent.send("items.query", ["sort": "by_color", "limit": 1])
        var parts = try #require(first.result["cursor"] as? String).split(separator: ".")
        parts[3] = keys[...]
        let page = try await agent.send("items.query", ["cursor": parts.joined(separator: ".")])
        #expect(page.ok || page.code == "CURSOR_EXPIRED", "\(page.json)")
    }
}
