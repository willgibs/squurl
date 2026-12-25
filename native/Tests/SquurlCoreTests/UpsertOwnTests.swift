import Foundation
import SquurlModels
import Testing

@testable import SquurlCore

/// "Add: also save new items to your Inbox": by `sync.upsert` too, a client that may only add changes
/// what it brought itself and nothing else.
@Suite struct UpsertOwnTests {
    static let link = ["kind": "url", "url": "https://example.com/chair"]

    static func item(_ session: Session, _ id: String) async throws -> [String: Any] {
        let reply = try await session.send("items.get", ["ids": [id]])
        return try #require((reply.result["items"] as? [[String: Any]])?.first)
    }

    /// The status, the reason and the item of one record that is sent.
    static func send(
        _ session: Session, _ externalID: String = "1", _ details: [String: Any] = [:],
        tags: [String] = []
    ) async throws -> (status: String, reason: String?, id: String?) {
        let input = (link as [String: Any]).merging(details) { $1 }
        let record: [String: Any] = ["externalId": externalID, "input": input, "tags": tags]
        let reply = try await session.send("sync.upsert", ["system": "zz", "records": [record]])
        let outcome = try #require((reply.result["outcomes"] as? [[String: Any]])?.first)
        return (
            try #require(outcome["status"] as? String), outcome["reason"] as? String,
            outcome["id"] as? String
        )
    }

    @Test(arguments: [API.ClientKind.agent, .cli])
    func anItemThatWasThereStaysAsItIs(_ kind: API.ClientKind) async throws {
        let h = try Harness()
        let app = try await h.session()
        let own = Self.link.merging(["title": "Mine"]) { $1 }
        let added = try await app.send("items.add", ["inputs": [own]])
        let id = try #require(
            (added.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        let client = try await h.session(kind, scopes: [.read, .add])
        #expect(try await Self.send(client).status == "unchanged")
        // Linked by now, and as little its own as before, however often it asks.
        for _ in 0..<2 {
            let answer = try await Self.send(
                client, "1", ["title": "Theirs", "note": "Theirs"], tags: ["theirs"])
            #expect(answer.status == "conflict" && answer.reason == "edited_locally")
        }
        let item = try await Self.item(app, id)
        #expect(item["title"] as? String == "Mine" && item["note"] == nil)
        #expect((item["tags"] as? [Any])?.isEmpty == true)
    }

    @Test func whatAnotherClientBroughtStaysAsItIs() async throws {
        let h = try Harness()
        let one = try await h.session(.agent, scopes: [.read, .add], name: "One")
        let two = try await h.session(.agent, scopes: [.read, .add], name: "Two")
        let made = try await Self.send(one, "1", ["title": "One"])
        #expect(made.status == "created")
        let answer = try await Self.send(two, "1", ["title": "Two"])
        #expect(answer.status == "conflict" && answer.id == made.id)
        // Its own it goes on changing, also under a new session.
        let again = try await h.core.openSession(
            id: one.caller.id, name: "One", kind: .agent, scopes: [.read, .add])
        #expect(try await Self.send(again, "1", ["title": "One renamed"]).status == "updated")
        let item = try await Self.item(one, try #require(made.id))
        #expect(item["title"] as? String == "One renamed")
    }

    /// Whoever may organize, and the person's own extension, go on as before.
    @Test func whoMayChangeItemsChangesThem() async throws {
        for (kind, scopes) in [
            (API.ClientKind.agent, [API.Scope.read, .add, .organize]),
            (.extension, [.read, .add]),
        ] {
            let h = try Harness()
            let app = try await h.session()
            _ = try await app.send("items.add", ["inputs": [Self.link]])
            let client = try await h.session(kind, scopes: scopes)
            #expect(try await Self.send(client).status == "unchanged")
            #expect(try await Self.send(client, "1", ["title": "New"]).status == "updated")
        }
    }
}
