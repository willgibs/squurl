import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// The cursors of the lists whose order is kept from one page to the next, as clients use them: two
/// at once, a second time, late, from elsewhere, and changed on the way.
@Suite struct ListCursorTests {
    /// Each order that is worked out and kept, and one that an index gives.
    enum List: String, CaseIterable, Sendable {
        case bestMatch, wordsNewest, nearestColor, byColor, newest

        var params: [String: Any] {
            switch self {
            case .bestMatch: ["filter": ["text": "ink"], "sort": "best_match"]
            case .wordsNewest: ["filter": ["text": "ink"], "sort": "newest"]
            case .nearestColor: ["filter": ["color": 0xB3202A]]
            case .byColor: ["sort": "by_color"]
            case .newest: ["sort": "newest"]
            }
        }
    }

    /// Red pictures called ink, a third of them saved at one moment.
    private static func seed(_ h: Harness, _ count: Int = 12) async throws -> [String] {
        let ids = try await ColorTests.seed(
            h.core.store, (0..<count).map { [($0 % 2 == 0 ? 0xB3202A : 0xB0222C, 1)] })
        try await h.core.store.pool.write { db in
            try db.execute(sql: "UPDATE items SET title = 'ink'")
            try db.execute(sql: "UPDATE items SET added_at = 5 WHERE rid % 3 = 0")
        }
        return ids
    }

    private static func pages(
        _ session: Session, _ list: List, limit: Int, from cursor: String? = nil
    ) async throws -> [String] {
        var ids: [String] = []
        var next = cursor
        repeat {
            var params = next.map { ["cursor": $0] as [String: Any] } ?? list.params
            params["limit"] = limit
            let page = try await session.send("items.query", params)
            #expect(page.ok, "\(list): \(page.json)")
            ids += ColorTests.ids(page)
            next = page.result["cursor"] as? String
        } while next != nil
        return ids
    }

    /// One question from two clients, and one cursor at two moments and at one.
    @Test(arguments: List.allCases)
    func twoAtOnce(_ list: List) async throws {
        let h = try Harness()
        let ids = try await Self.seed(h)
        let (app, agent) = (try await h.session(), try await h.session(.agent, name: "One"))
        let whole = try await Self.pages(app, list, limit: 50)
        #expect(Set(whole) == Set(ids) && whole.count == ids.count)
        async let one = Self.pages(app, list, limit: 3)
        async let other = Self.pages(agent, list, limit: 2)
        #expect(try await one == whole)
        #expect(try await other == whole)

        let first = try await app.send(
            "items.query", list.params.merging(["limit": 4]) { _, new in new })
        let cursor = try #require(first.result["cursor"] as? String)
        async let left = Self.pages(app, list, limit: 5, from: cursor)
        async let right = Self.pages(app, list, limit: 3, from: cursor)
        #expect(try await left == Array(whole[4...]))
        #expect(try await right == Array(whole[4...]))
        // Once more, after the last page was given out.
        #expect(try await Self.pages(app, list, limit: 3, from: cursor) == Array(whole[4...]))
    }

    /// What a person hides, trashes or deletes is on no page that an agent asks for afterwards.
    @Test(arguments: List.allCases)
    func whatIsPutAwayIsOnNoLaterPage(_ list: List) async throws {
        let h = try Harness()
        _ = try await Self.seed(h)
        let (app, agent) = (try await h.session(), try await h.session(.agent, name: "One"))
        let whole = try await Self.pages(app, list, limit: 50)
        let first = try await agent.send(
            "items.query", list.params.merging(["limit": 2]) { _, new in new })
        let cursor = try #require(first.result["cursor"] as? String)
        try await app.send("items.hide", ["ids": [whole[3]]])
        try await app.send("items.trash", ["ids": [whole[5], whole[7]]])
        let deleted = try await app.send("items.deleteForever", ["ids": [whole[7]]])
        #expect(deleted.ok, "\(deleted.json)")
        let rest = try await Self.pages(agent, list, limit: 3, from: cursor)
        #expect(rest == [2, 4, 6, 8, 9, 10, 11].map { whole[$0] })
        // Brought back, it stands on the pages asked for after that.
        try await app.send("items.unhide", ["ids": [whole[3]]])
        let again = try await Self.pages(agent, list, limit: 3, from: cursor)
        #expect(again == [2, 3, 4, 6, 8, 9, 10, 11].map { whole[$0] })
    }

    /// A cursor says itself which core and which history it is from; any other is refused, and one
    /// whose numbers a client changed is answered from where they stand.
    @Test(arguments: List.allCases)
    func aCursorFromElsewhere(_ list: List) async throws {
        let h = try Harness()
        let ids = try await Self.seed(h)
        let app = try await h.session()
        let first = try await app.send(
            "items.query", list.params.merging(["limit": 2]) { _, new in new })
        let cursor = try #require(first.result["cursor"] as? String)
        let parts = cursor.split(separator: ".").map(String.init)
        func ask(_ changed: Int, _ to: String) async throws -> Reply {
            var parts = parts
            parts[changed] = to
            return try await app.send(
                "items.query", ["cursor": parts.joined(separator: "."), "limit": 50])
        }
        let keys = parts[3].split(separator: "~").count
        for number in ["-9223372036854775808", "9223372036854775807", "0"] {
            let page = try await ask(
                3, Array(repeating: number, count: keys).joined(separator: "~"))
            #expect(page.ok, "\(list): \(page.json)")
            #expect(Set(ColorTests.ids(page)).isSubset(of: ids))
        }
        for (part, text) in [
            (0, UUID().uuidString), (1, "00000000"), (2, "99999"), (3, "1~2~3~4"), (4, "itm_none"),
        ] {
            let refused = try await ask(part, text).code
            #expect(refused == "CURSOR_EXPIRED", "\(list): part \(part)")
        }

        // Another library, and the same one opened again.
        let elsewhere = try Harness()
        let other = try await elsewhere.session().send("items.query", ["cursor": cursor])
        #expect(other.code == "CURSOR_EXPIRED", "\(other.json)")
        await h.core.stop()
        try await h.core.store.close()
        let reopened = try Harness(reopening: h.dir)
        let again = try await reopened.session().send("items.query", ["cursor": cursor])
        #expect(again.code == "CURSOR_EXPIRED", "\(again.json)")
        for core in [elsewhere.core, reopened.core] { await core.stop() }
    }
}
