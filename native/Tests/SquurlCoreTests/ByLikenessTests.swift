import Foundation
import GRDB
import SquurlIntelligence
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// The order `by_likeness` as a client gets it. How well the walk itself is made is tested beside it
/// (`LikenessTests`).
@Suite struct ByLikenessTests {
    /// A picture of a kind: those of one kind are turned a little from each other.
    static func picture(_ kind: Int, _ n: Int) -> (state: String?, vector: ImageVector?) {
        var values = [Float](repeating: 0, count: 40)
        values[kind] = 1
        values[20 + n % 20] = 0.1
        return ("done", ImageVector(method: "m1", values: values)!)
    }

    static func ids(_ session: Session, _ more: [String: Any] = [:]) async throws -> [String] {
        let reply = try await session.send(
            "items.query", ["sort": "by_likeness"].merging(more) { $1 })
        #expect(reply.ok, "\(reply.json)")
        return (reply.result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
    }

    static func set(_ store: LibraryStore, _ column: String, of id: String) async throws {
        try await store.pool.write { db in
            try db.execute(sql: "UPDATE items SET \(column) = 1 WHERE id = ?", arguments: [id])
        }
    }

    @Test func kindsLieTogetherAndWhatWasNotReadComesLast() async throws {
        let h = try Harness()
        let kinds = (0..<36).map { $0 % 3 }
        let ids = try await seedPictures(
            h.core.store,
            kinds.enumerated().map { Self.picture($1, $0) } + [(nil, nil), (nil, nil)])
        let walk = try await Self.ids(try await h.session())
        #expect(Set(walk) == Set(ids) && walk.count == ids.count)
        #expect(walk.suffix(2) == [ids[37], ids[36]])
        let of = walk.prefix(36).map { kinds[ids.firstIndex(of: $0)!] }
        // The walk fills a square, so it may leave a kind and come back; hardly any lies alone.
        let alone = of.indices.count {
            ($0 == 0 || of[$0 - 1] != of[$0]) && ($0 == 35 || of[$0 + 1] != of[$0])
        }
        #expect(alone <= 3, "\(of)")
    }

    /// Also for a core that opens the library anew, which finds the walk written down.
    @Test func theWalkHoldsStillAsPicturesComeAndGo() async throws {
        let h = try Harness()
        let ids = try await seedPictures(
            h.core.store, (0..<40).map { Self.picture($0 % 4, $0) } + [(nil, nil)])
        let app = try await h.session()
        let first = try await Self.ids(app).filter { $0 != ids[40] }
        try await Self.set(h.core.store, "trashed_at", of: first[5])
        #expect(try await Self.ids(app) == first.filter { $0 != first[5] } + [ids[40]])

        let late = Self.picture(2, 7).vector!
        try await h.core.store.pool.write { db in
            try db.execute(
                sql: """
                    INSERT INTO item_analysis (item_id, state, vector_method, analyzed_at)
                    VALUES (?, 'done', 'm1', 1)
                    """, arguments: [ids[40]])
            try db.execute(
                sql: """
                    INSERT INTO embeddings (item_id, model_id, vector, created_at, rev)
                    VALUES (?, 'm1', ?, 0, 0)
                    """, arguments: [ids[40], late.bytes])
        }
        let again = LikenessWalk()
        let places = try await again.places(h.core.store, asKept: false)
        let after = try await Self.ids(app)
        #expect(places.count == 40)
        #expect(after.filter { $0 != ids[40] } == first.filter { $0 != first[5] })
        let at = try #require(after.firstIndex(of: ids[40]))
        let beside = [at - 1, at + 1].filter(after.indices.contains)
            .map { ids.firstIndex(of: after[$0])! % 4 }
        #expect(beside.contains(2), "\(beside)")
        let fresh = LikenessWalk()
        #expect(try await fresh.places(h.core.store, asKept: false) == places)
    }

    /// A cursor holds a place, which must not count what the client is not shown.
    @Test func aCursorTellsNothingOfWhatIsHidden() async throws {
        let h = try Harness()
        _ = try await seedPictures(h.core.store, (0..<12).map { Self.picture(0, $0) })
        let app = try await h.session()
        for id in try await Self.ids(app).prefix(6) {
            try await Self.set(h.core.store, "hidden_at", of: id)
        }
        let agent = try await h.session(.agent, name: "One")
        let page = try await agent.send("items.query", ["sort": "by_likeness", "limit": 2])
        let cursor = try #require(page.result["cursor"] as? String)
        #expect(cursor.split(separator: ".")[3].hasPrefix("1~"), "\(cursor)")
        #expect(page.result["total"] as? Int == 6)
    }
}
