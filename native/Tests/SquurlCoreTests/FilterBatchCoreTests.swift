import Foundation
import SquurlCore
import SquurlModels
import SquurlStore
import Testing

/// `batchId` in `ItemFilter` (contract 0.17.0): only the items a batch's changes added or
/// changed, found from each activity's journal. The mock holds the same test names
/// (packages/core-mock/src/filter-batch.test.ts).
@Suite struct FilterBatchCoreTests {
    let batch = BatchID(unchecked: "bat_01JD3R5V8Q2W6Y9Z0A1B2C3F01")

    func ids(_ app: Session, _ filter: [String: Any]) async throws -> Set<String> {
        let got = try await app.send("items.query", ["filter": filter])
        #expect(got.ok, "\(got.error)")
        let rows = got.result["rows"] as? [[Any]] ?? []
        return Set(rows.compactMap { $0.first as? String })
    }

    /// Adds notes as `session` and returns their ids, one for each text.
    func notes(_ session: Session, _ texts: [String], batch: BatchID? = nil) async throws
        -> [String]
    {
        let reply = try await session.send(
            "items.add", ["inputs": texts.map { ["kind": "note", "text": $0] }], batch: batch)
        let outcomes = reply.result["outcomes"] as? [[String: Any]] ?? []
        let ids = outcomes.compactMap { $0["id"] as? String }
        try #require(ids.count == texts.count, "\(reply.json)")
        return ids
    }

    /// The harness lives as long as the test: its library is removed when it goes.
    let h: Harness
    init() throws { h = try Harness() }

    func open() async throws -> (Session, Session) {
        (try await h.session(), try await h.session(.agent, name: "Claude Desktop"))
    }

    @Test("a batch filter gives the items its changes added or changed")
    func addedOrChanged() async throws {
        let (app, agent) = try await open()
        let mine = try await notes(app, ["older", "member", "edited", "untouched"])
        let added = try await notes(agent, ["one", "two"], batch: batch)
        try await agent.send("tags.add", ["name": "kept", "itemIds": [mine[0]]], batch: batch)
        let made = try await agent.send("collections.create", ["name": "Picks"], batch: batch)
        let picks = (made.result["collection"] as? [String: Any])?["id"] as? String ?? ""
        try await agent.send(
            "collections.addItems", ["id": picks, "itemIds": [mine[1]]], batch: batch)
        try await agent.send("items.update", ["id": mine[2], "title": "Renamed"], batch: batch)
        let found = try await ids(app, ["batchId": batch.rawValue])
        #expect(found == Set(added + mine[0..<3]))
        #expect(!found.contains(mine[3]))
    }

    @Test("reads in the batch count for nothing")
    func reads() async throws {
        let (app, agent) = try await open()
        let mine = try await notes(app, ["seen", "found"])
        try await agent.send("items.get", ["ids": [mine[0]]], batch: batch)
        try await agent.send("items.query", ["filter": ["text": "found"]], batch: batch)
        #expect(try await ids(app, ["batchId": batch.rawValue]).isEmpty)
        try await agent.send("tags.add", ["name": "kept", "itemIds": [mine[1]]], batch: batch)
        #expect(try await ids(app, ["batchId": batch.rawValue]) == [mine[1]])
    }

    @Test("a batch filter combines with kinds, tags and scope")
    func combines() async throws {
        let (app, agent) = try await open()
        let older = try await notes(app, ["older"])[0]
        let added = try await notes(agent, ["one", "two"], batch: batch)
        let tagged = try await agent.send(
            "tags.add", ["name": "kept", "itemIds": [older, added[0]]], batch: batch)
        let kept = (tagged.result["tag"] as? [String: Any])?["id"] as? String ?? ""
        try await agent.send("items.hide", ["ids": [added[1]]], batch: batch)
        let id = batch.rawValue
        #expect(try await ids(app, ["batchId": id, "tagIds": [kept]]) == [older, added[0]])
        #expect(try await ids(app, ["batchId": id, "kinds": ["image"]]).isEmpty)
        #expect(try await ids(app, ["batchId": id, "kinds": ["note"]]) == [older, added[0]])
        #expect(try await ids(app, ["batchId": id, "scope": "hidden"]) == [added[1]])
        #expect(try await ids(app, ["batchId": id, "scope": "all"]) == Set([older] + added))
    }

    @Test("a trashed item of the batch shows only under the Trash scope")
    func trashed() async throws {
        let (app, agent) = try await open()
        let added = try await notes(agent, ["kept", "gone"], batch: batch)
        try await agent.send("items.trash", ["ids": [added[1]]], batch: batch)
        let id = batch.rawValue
        #expect(try await ids(app, ["batchId": id]) == [added[0]])
        #expect(try await ids(app, ["batchId": id, "scope": "all"]) == [added[0]])
        #expect(try await ids(app, ["batchId": id, "scope": "trash"]) == [added[1]])
    }

    @Test("an unknown batch gives an empty result")
    func unknown() async throws {
        let (_, agent) = try await open()
        _ = try await notes(agent, ["one"], batch: batch)
        let got = try await agent.send(
            "items.query", ["filter": ["batchId": "bat_01JD3R5V8Q2W6Y9Z0A1B2C3X01"]])
        #expect(got.ok)
        #expect(got.result["total"] as? Int == 0)
        #expect((got.result["rows"] as? [Any])?.isEmpty == true)
    }

    @Test("after the batch is undone the filter gives what still exists")
    func undone() async throws {
        let (app, agent) = try await open()
        let older = try await notes(app, ["older"])[0]
        _ = try await notes(agent, ["one", "two", "three"], batch: batch)
        try await agent.send("tags.add", ["name": "kept", "itemIds": [older]], batch: batch)
        let undo = try await agent.send(
            "history.undo", ["target": ["kind": "batch", "id": batch.rawValue]])
        #expect(undo.ok, "\(undo.error)")
        #expect(try await ids(app, ["batchId": batch.rawValue, "scope": "all"]) == [older])
        #expect(try await ids(app, ["batchId": batch.rawValue, "scope": "trash"]).isEmpty)
    }

    @Test("an activity sealed by a deletion forever no longer counts its other items")
    func sealed() async throws {
        let (app, agent) = try await open()
        let mine = try await notes(app, ["a", "b", "c"])
        try await agent.send(
            "tags.add", ["name": "pair", "itemIds": [mine[0], mine[1]]], batch: batch)
        try await agent.send("tags.add", ["name": "alone", "itemIds": [mine[2]]], batch: batch)
        #expect(try await ids(app, ["batchId": batch.rawValue]) == Set(mine))
        try await app.send("items.trash", ["ids": [mine[1]]])
        let deleted = try await app.send("items.deleteForever", ["ids": [mine[1]]])
        #expect(deleted.ok, "\(deleted.error)")
        #expect(try await ids(app, ["batchId": batch.rawValue]) == [mine[2]])
    }

    @Test("removing a tag or a membership in the batch counts its item")
    func removals() async throws {
        let (app, agent) = try await open()
        let mine = try await notes(app, ["a", "b", "c", "d"])
        func id(_ reply: Reply, _ key: String) -> String {
            (reply.result[key] as? [String: Any])?["id"] as? String ?? ""
        }
        let kept = try await app.send("tags.add", ["name": "kept", "itemIds": [mine[0]]])
        let gone = try await app.send("tags.add", ["name": "gone", "itemIds": [mine[2]]])
        let picks = id(try await app.send("collections.create", ["name": "Picks"]), "collection")
        try await app.send("collections.addItems", ["id": picks, "itemIds": [mine[1], mine[3]]])
        try await agent.send(
            "tags.remove", ["id": id(kept, "tag"), "itemIds": [mine[0]]], batch: batch)
        try await agent.send(
            "collections.removeItems", ["id": picks, "itemIds": [mine[1]]], batch: batch)
        try await agent.send("tags.delete", ["id": id(gone, "tag")], batch: batch)
        #expect(try await ids(app, ["batchId": batch.rawValue]) == Set(mine[0..<3]))
    }
}
