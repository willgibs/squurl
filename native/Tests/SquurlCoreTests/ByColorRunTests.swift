import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Paging through the order `by_color` while pictures are being read, which is when an item's place
/// changes though it was in the answer all the time: from first page to last a run holds each such
/// item once, whoever else asks or writes in between.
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

    @Test(arguments: Between.allCases)
    func aRunHoldsEachItemOnce(_ between: Between) async throws {
        let h = try Harness()
        let (red, orange, blue, gray) = (Self.red, Self.orange, Self.blue, Self.gray)
        let palettes = [red, red, red, orange, orange, blue, blue, gray, gray, nil, nil, nil]
        let ids = try await ColorTests.seed(h.core.store, palettes.map { $0.map { [($0, 1)] } })
        let agent = try await h.session(.agent, name: "One")
        let other = try await h.session()

        let first = try await agent.send("items.query", ["sort": "by_color", "limit": 2])
        #expect(first.ok, "\(first.json)")
        var found = ColorTests.ids(first)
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
            let page = try await agent.send("items.query", ["cursor": next, "limit": 2])
            #expect(page.ok, "\(page.json)")
            #expect(page.result["total"] as? Int == ids.count)
            found += ColorTests.ids(page)
            cursor = page.result["cursor"] as? String
        }
        #expect(Set(ids).subtracting(found) == [], "left out")
        #expect(found.count == Set(found).count, "twice")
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
