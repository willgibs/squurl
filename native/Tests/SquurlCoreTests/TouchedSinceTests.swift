import Foundation
import SquurlModels
import SquurlStore
import SquurlTestKit
import Testing

@testable import SquurlCore

/// What a person touched since a save is theirs. The conformance scenario touched-since-the-save holds
/// both cores to it; here is what one line of requests cannot show.
@Suite struct TouchedSinceTests {
    private func chrome(_ h: Harness) async throws -> Session {
        try await h.session(.extension, scopes: [.read, .add])
    }

    private func save(_ client: Session, _ address: String) async throws -> String {
        let added = try await client.send(
            "items.add", ["inputs": [["kind": "url", "url": address]]])
        return try #require(
            (added.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
    }

    private func places(_ app: Session, _ item: String) async throws -> [String] {
        let got = try await app.send("items.get", ["ids": [item]])
        return (got.result["items"] as? [[String: Any]])?.first?["collectionIds"] as? [String] ?? []
    }

    private func collections(_ h: Harness, _ names: String...) async throws -> [CollectionID] {
        var made: [CollectionID] = []
        for name in names {
            made.append(
                try await h.core.store.createCollection(named: name, parent: nil, color: nil).0)
        }
        return made
    }

    /// The second of two calls at once finds what the first one did, whichever that is.
    @Test func twoAtOnceNeverLeaveItInTwoCollections() async throws {
        let h = try Harness()
        let (app, chrome) = (try await h.session(), try await chrome(h))
        let made = try await collections(h, "Trade Show", "Posters", "Type")
        _ = try await h.core.store.saveHere(made[0])
        for n in 0..<20 {
            let id = try await save(chrome, "https://example.com/\(n)")
            async let one = chrome.send(
                "items.amendSave", ["ids": [id], "collectionId": made[1].rawValue])
            async let other = chrome.send(
                "items.amendSave", ["ids": [id], "collectionId": made[2].rawValue])
            let answers = try await [one.ok, other.ok]
            #expect(answers == [true, true])
            let now = try await places(app, id)
            #expect(now == [made[1].rawValue] || now == [made[2].rawValue], "\(now)")
        }
        await h.core.stop()
    }

    /// Several saves are amended together or not at all: one that was sorted since holds the others.
    @Test func oneThatWasTouchedHoldsTheOthers() async throws {
        let h = try Harness()
        let (app, chrome) = (try await h.session(), try await chrome(h))
        let made = try await collections(h, "Trade Show", "Posters")
        let ids = [
            try await save(chrome, "https://example.com/a"),
            try await save(chrome, "https://example.com/b"),
        ]
        try await app.send(
            "collections.addItems", ["id": made[1].rawValue, "itemIds": [ids[1]]])
        let refused = try await chrome.send(
            "items.amendSave", ["ids": ids, "collectionId": made[0].rawValue])
        #expect(refused.reason == "changed_since")
        #expect(try await places(app, ids[0]) == [])
        #expect(try await places(app, ids[1]) == [made[1].rawValue])
        await h.core.stop()
    }

    /// A window is told that the list of collections says something else. Nobody is sent a kind of
    /// change that contract 1.0.0 does not have.
    @Test func whereSavesGoIsToldAsAChangeOfTheCollections() async throws {
        let h = try Harness()
        let app = try await h.session()
        let made = try await collections(h, "Trade Show")
        let before = try await app.send("library.info").result["latestCursor"]
        let agent = try await h.session(.agent)
        var events = agent.events.makeAsyncIterator()
        try await app.send("collections.saveHere", ["id": made[0].rawValue])
        let data = try #require(await events.next())
        let told = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(told["event"] as? String == "changes")
        #expect(told["entities"] as? [String] == ["collection"])
        let feed = try await app.send("sync.changes", ["cursor": try #require(before)])
        #expect((feed.result["changes"] as? [Any])?.isEmpty == true)
        await h.core.stop()
    }
}
