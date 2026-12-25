import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// A move of which somebody undid one part by itself, as the Activity page and `squurl undo` can: the
/// rest still goes when it is asked for.
@Suite struct UndoneInPiecesTests {
    private static func brought(_ h: Harness, _ names: [String]) async throws -> (
        app: Session, batch: BatchID, parts: [String]
    ) {
        let root = try FolderMovesTests.fill(h.dir, names)
        let app = try await h.session()
        let move = try await FolderMovesTests.ready(h, root)
        _ = try await h.core.moves.start(move.id, by: app.caller)
        _ = try await FolderMovesTests.until(h.core.moves, move.id, [.ended])
        let parts = try await h.core.store.pool.read { db in
            try String.fetchAll(
                db, sql: "SELECT id FROM activity WHERE batch_id = ? ORDER BY rev",
                arguments: [move.batchId.rawValue])
        }
        return (app, move.batchId, parts)
    }

    private static func undo(_ app: Session, activity: String) async throws -> Reply {
        try await app.send("history.undo", ["target": ["kind": "activity", "id": activity]])
    }

    private static func undo(_ app: Session, _ batch: BatchID) async throws -> Reply {
        try await app.send("history.undo", ["target": ["kind": "batch", "id": batch.rawValue]])
    }

    private static func batch(_ h: Harness, of activity: String) async throws -> BatchID {
        let id = try await h.core.store.pool.read { db in
            try String.fetchOne(
                db, sql: "SELECT batch_id FROM activity WHERE id = ?", arguments: [activity])
        }
        return BatchID(unchecked: try #require(id))
    }

    /// Small enough to go in one piece, and not. The first part made the collections, which go with it
    /// and take the places of the others' pictures along.
    @Test(arguments: [(250, 0), (250, 1), (250, 2), (520, 0), (520, 3)])
    func theRestGoesAfterOnePartWentAlone(_ count: Int, _ part: Int) async throws {
        let h = try Harness()
        let (app, batch, parts) = try await Self.brought(
            h, (0..<count).map { "Years/\($0 % 3)/In/\($0).gif" })
        #expect(parts.count == (count + 99) / 100)
        #expect(try await Self.undo(app, activity: parts[part]).code == nil)
        let rest = try await Self.undo(app, batch)
        #expect(rest.code == nil, "\(rest.error)")
        #expect(try await h.core.store.counts().library == 0)
        #expect(try await h.core.store.collections().isEmpty)
    }

    /// What a person took out since is theirs, whichever part went before it.
    @Test(arguments: [250, 520])
    func whatSomebodyDidSinceStillStandsInTheWay(_ count: Int) async throws {
        let h = try Harness()
        let (app, batch, parts) = try await Self.brought(h, (0..<count).map { "Years/\($0).gif" })
        // The last part made nothing the others need.
        #expect(try await Self.undo(app, activity: try #require(parts.last)).code == nil)
        let years = try #require(try await h.core.store.collections().first).id.rawValue
        let left = try await h.core.store.queryLayout(ItemFilter(), limit: 1).rows
        let one = try #require(left.first).id.rawValue
        let taken = try await app.send(
            "collections.removeItems", ["id": years, "itemIds": [one]])
        let refused = try await Self.undo(app, batch)
        #expect(refused.reason == "changed_since")
        #expect((refused.error["details"] as? [String: Any])?["itemId"] as? String == one)
        _ = try await Self.undo(app, activity: taken.result["activityId"] as? String ?? "")
        #expect(try await Self.undo(app, batch).code == nil)
        #expect(try await h.core.store.counts().library == 0)
    }

    /// The rest undone, all of it done again piece by piece, and undone: by its batch, and again piece
    /// by piece in what did it again.
    @Test func itCanBeDoneAgainAndUndoneInPieces() async throws {
        let h = try Harness()
        let (app, batch, parts) = try await Self.brought(
            h, (0..<250).map { "Years/\($0 % 3)/\($0).gif" })
        let whole = try await h.core.store.collections().map(\.itemCount)
        func ids(_ reply: Reply) -> [String] { reply.result["activityIds"] as? [String] ?? [] }
        let first = ids(try await Self.undo(app, activity: parts[0]))
        let rest = ids(try await Self.undo(app, batch))
        #expect((first.count, rest.count) == (1, 2))
        for one in rest.reversed() + first {
            #expect(try await Self.undo(app, activity: one).code == nil)
        }
        #expect(try await h.core.store.counts().library == 250)
        #expect(try await h.core.store.collections().map(\.itemCount) == whole)

        let all = try await Self.undo(app, batch)
        #expect(all.code == nil)
        #expect(try await h.core.store.counts().library == 0)
        // Done again in one batch, of which one part goes alone, and then the rest.
        let undos = try await Self.batch(h, of: try #require(ids(all).first))
        let again = try await Self.undo(app, undos)
        #expect(again.code == nil)
        #expect(try await h.core.store.counts().library == 250)
        #expect(try await Self.undo(app, activity: try #require(ids(again).first)).code == nil)
        let redone = try await Self.batch(h, of: try #require(ids(again).first))
        #expect(try await Self.undo(app, redone).code == nil)
        #expect(try await h.core.store.counts().library == 0)
        #expect(try await h.core.store.collections().isEmpty)
    }

    /// Pictures the library had before: they lose the places the move gave them, and nothing else.
    @Test func whatWasThereBeforeStaysWhenOnePartWentAlone() async throws {
        let h = try Harness()
        let app = try await h.session()
        let names = (0..<250).map { "Years/\($0).gif" }
        let root = try FolderMovesTests.fill(h.dir, names)
        // The oldest come last, so these are in the last part, which adds nothing.
        for start in stride(from: 0, to: 50, by: 25) {
            let inputs = (start..<start + 25).map {
                ["kind": "file", "path": root.appending(path: names[$0]).path]
            }
            #expect(try await app.send("items.add", ["inputs": inputs]).code == nil)
        }
        let (_, batch, parts) = try await Self.brought(h, names)
        #expect(try await h.core.store.counts().library == 250)
        #expect(try await Self.undo(app, activity: parts[0]).code == nil)
        let rest = try await Self.undo(app, batch)
        #expect((rest.result["undone"] as? [String])?.count == 2, "\(rest.json)")
        #expect(try await h.core.store.counts().library == 50)
        #expect(try await h.core.store.collections().isEmpty)
        // Nothing of it is left to undo.
        #expect(try await Self.undo(app, batch).code == "NOT_FOUND")
    }
}
