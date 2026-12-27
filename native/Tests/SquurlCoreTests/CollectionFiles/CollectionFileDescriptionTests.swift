import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// What pictures show, in a collection file: it goes along when it is asked for, whoever wrote it, and is
/// nobody's of the library it comes into.
@Suite struct CollectionFileDescriptionTests {
    typealias Moves = CollectionFileMoveTests

    private static func agent(_ h: Harness, _ name: String) async throws -> MutationContext {
        let id = ClientID.generate()
        try await h.core.store.registerClient(
            id: id, name: name, kind: .agent, scopes: ["read", "organize"])
        return MutationContext(client: id)
    }

    /// By its words, who wrote it.
    private static func told(_ h: Harness) async throws -> [String: DescriptionRecord] {
        let store = h.core.store
        let ids = try await store.queryLayout().rows.map(\.id)
        let all = try await store.items(ids).compactMap(\.description)
        return Dictionary(uniqueKeysWithValues: all.map { ($0.words, $0) })
    }

    @Test func eachGoesWithWhoWroteIt() async throws {
        let h = try Harness()
        let app = try await h.session()
        let made = try await app.send("collections.create", ["name": "Ring"])
        let ring = try #require((made.result["collection"] as? [String: Any])?["id"] as? String)
        var ids: [ItemID] = []
        for n in 0..<4 {
            let file = h.dir.url.appending(path: "p\(n).png")
            try Pictures.png(width: 30 + n, height: 20).write(to: file)
            let added = try await app.send(
                "items.add",
                ["collectionId": ring, "inputs": [["kind": "file", "path": file.path]]])
            let outcome = (added.result["outcomes"] as? [[String: Any]])?.first
            ids.append(ItemID(unchecked: try #require(outcome?["id"] as? String)))
        }
        let agent = try await Self.agent(h, "Claude Code")
        let store = h.core.store
        try await app.send(
            "descriptions.write",
            ["descriptions": [["id": ids[0].rawValue, "words": "A round window"]]])
        let written = try await store.writeDescriptions(
            [(ids[1], "A green stairwell")], language: "en", replace: false, asPerson: false,
            context: agent)
        #expect(written.outcomes.first?.status == .written)
        // Of a picture that is not in the file.
        _ = try await store.writeDescriptions(
            [(ids[2], "Another picture")], seen: [ids[2]: "of before"], language: "en",
            replace: false, asPerson: false, context: agent)

        let facts = try await app.send("collections.fileFacts", ["id": ring])
        #expect(facts.result["descriptions"] as? Int == 2, "\(facts.json)")
        func save(_ name: String, _ more: [String: Any]) async throws -> URL {
            let file = h.dir.url.appending(path: "\(name).squurl")
            let saved = try await app.send(
                "collections.saveFile",
                ["id": ring, "path": file.path].merging(more) { _, new in new })
            #expect(saved.ok, "\(saved.json)")
            return file
        }
        let without = try Data(contentsOf: try await save("Without", ["details": true]))
        for word in ["window", "stairwell", "Another", "Claude"] {
            #expect(without.range(of: Data(word.utf8)) == nil, "\(word) went along")
        }
        let file = try await save("With", ["descriptions": true])
        let with = try Data(contentsOf: file)
        #expect(with.range(of: Data("Another".utf8)) == nil)
        for secret in [agent.client.rawValue, "itm_"] {
            #expect(with.range(of: Data(secret.utf8)) == nil)
        }

        let reader = try Harness()
        try await reader.core.start()
        let theirs = try await reader.session()
        let ended = try await Moves.add(reader, theirs, file.path)
        #expect(ended.found.described == 2)
        var told = try await Self.told(reader)
        #expect(told.count == 2)
        #expect(told["A round window"]?.origin == "sender")
        #expect(told["A green stairwell"]?.origin == "agent")
        #expect(told["A green stairwell"]?.madeBy.clientName == "Claude Code")
        #expect(told["A green stairwell"]?.madeBy.clientKind == .agent)
        #expect(told["A green stairwell"]?.language == "en")
        // Its picture was read since, and is still the one it was said of.
        await reader.core.ingest.waitUntilIdle()
        #expect(try await Self.told(reader).values.allSatisfy { !$0.isOfEarlierPicture })
        let found = try await reader.core.store.queryLayout(ItemFilter(text: "window"))
        #expect(found.total == 1)

        // What agents wrote goes, and the sender's words stay until the person has some of their own.
        let gone = try await reader.core.store.removeDescriptions()
        #expect(gone.removed == 1 && gone.left == 0)
        told = try await Self.told(reader)
        #expect(told.keys.sorted() == ["A round window"])
        let id = found.rows[0].id
        try await theirs.send(
            "descriptions.write", ["descriptions": [["id": id.rawValue, "words": "My porthole"]]])
        #expect(try await Self.told(reader)["My porthole"]?.origin == "user")
        await reader.core.stop()
    }

    /// An agent keeps the sender's words as it does another agent's, and none of them are the person's.
    @Test func anAgentMayWriteOverTheSendersWhenItIsAsked() async throws {
        let h = try Harness()
        let app = try await h.session()
        let path = try Moves.pictures(h.dir, 1) { _ in
            ["description": ["words": "Theirs", "by": "person"]]
        }
        _ = try await Moves.add(h, app, path)
        let store = h.core.store
        let id = try await store.queryLayout().rows[0].id
        let agent = try await Self.agent(h, "Walker")
        func write(_ replace: Bool) async throws -> API.DescriptionOutcome? {
            try await store.writeDescriptions(
                [(id, "Mine")], language: "en", replace: replace, asPerson: false, context: agent
            ).outcomes.first
        }
        let kept = try await write(false)
        #expect(kept?.status == .kept && kept?.reason == .byAnother)
        #expect(try await write(true)?.status == .written)
        #expect(try await Self.told(h)["Mine"]?.origin == "agent")
    }

    @Test func aStrangersWordsAreHeld() throws {
        func read(_ description: Any, kind: String = "file") throws -> SentDescription? {
            let row: [String: Any] = [
                "kind": kind, "file": "a", "text": "a", "description": description,
            ]
            let rest = try JSONSerialization.data(withJSONObject: ["items": [row]])
            let record = try SavedCollection(reading: Data("{\"reads\":1,".utf8) + rest.dropFirst())
            return record.items.first?.description
        }
        let long = try read(["words": String(repeating: "é ", count: 900), "by": "person"])
        #expect((long?.words.unicodeScalars.count ?? 0) <= API.Limits.descriptionMax)
        #expect(long?.words.hasSuffix("é") == true)
        let agents = try read([
            "words": "  A\u{200B} red\n door ", "by": "robot", "language": "<b>",
            "app": String(repeating: "x", count: 500),
        ])
        #expect(agents?.words == "A red door" && agents?.isByPerson == false)
        #expect(agents?.language == nil && agents?.app?.count == 120)
        // No agent here may leave an address either.
        #expect(try read(["words": "See https://example.com/a", "by": "agent"]) == nil)
        #expect(try read(["words": "See https://example.com/a", "by": "person"]) != nil)
        for shape in ["words", 1, ["words": 1], ["words": " "], [["words": "A"]]] as [Any] {
            #expect(try read(shape) == nil)
        }
        #expect(try read(["words": "A", "by": "person"], kind: "note") == nil)
        #expect(
            SavedCollection.reads == 1,
            "a reader of the first format opens it, and passes this over")
    }

    /// What came with the file goes with it, unless somebody took it away or wrote it anew.
    @Test(arguments: ["nothing", "removed", "written"])
    func takenBackItGoesUnlessItWasWorkedOn(_ work: String) async throws {
        let h = try Harness()
        let app = try await h.session()
        let path = try Moves.pictures(h.dir, 3) {
            ["description": ["words": "Shows \($0)", "by": "agent", "app": "Claude Code"]]
        }
        let ended = try await Moves.add(h, app, path)
        let store = h.core.store
        let id = try await store.queryLayout().rows[1].id
        if work != "nothing" {
            let agent = try await Self.agent(h, "Walker")
            _ = try await store.writeDescriptions(
                [(id, work == "removed" ? nil : "Another")], language: "en", replace: true,
                asPerson: false, context: agent)
        }
        let undone = try await Moves.undo(app, ended.batchId)
        #expect(undone.code == (work == "nothing" ? nil : "CONFLICT"), "\(undone.json)")
        #expect(try await store.counts().library == (work == "nothing" ? 0 : 3))
        #expect(try await Self.told(h).count == ["nothing": 0, "removed": 2, "written": 3][work])
    }
}
