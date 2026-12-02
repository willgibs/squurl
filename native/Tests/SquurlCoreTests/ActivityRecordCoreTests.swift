import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// Who wrote an activity is kept with it; an activity from before contract 0.10.0 keeps none of
/// it, and its name is looked up as before.
@Suite struct ActivityRecordCoreTests {
    @Test func anOlderActivityHasTheClientsNameNowAndNoKind() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Helper")
        _ = try await agent.notes(["a"])
        _ = try await agent.notes(["b"])
        // The older one as a library from before 0.10.0 holds it.
        try await h.core.store.pool.write { db in
            try db.execute(
                sql: """
                    UPDATE activity SET client_kind = NULL, client_name = NULL, touched = NULL
                    WHERE id = (SELECT MIN(id) FROM activity WHERE client_id = ?)
                    """, arguments: [agent.caller.id.rawValue])
        }
        try await h.core.store.registerClient(
            id: agent.caller.id, name: "Renamed", kind: .agent, scopes: ["read"])
        let list = try await app.send("history.list", ["clientId": agent.caller.id.rawValue])
        let activities = try #require(list.result["activities"] as? [[String: Any]])
        #expect(activities.count == 2)
        let (newer, old) = (activities[0], activities[1])
        #expect(newer["clientName"] as? String == "Helper")
        #expect(newer["clientKind"] as? String == "agent")
        #expect((newer["touched"] as? [String: Any])?["items"] as? Int == 1)
        #expect(old["clientName"] as? String == "Renamed")
        #expect(old["clientKind"] == nil && old["touched"] == nil)
        #expect(old["summary"] as? String == "Added 1 item")
    }

    /// A client's name is listed in at most the contract's 120 UTF-16 code units, never cut inside
    /// a character (a family emoji is one character of five scalars and eight code units; a
    /// session takes a name of up to 120 scalars).
    @Test func aLongNameIsListedWithinTheContract() async throws {
        let h = try Harness()
        let app = try await h.session()
        let family = "\u{1F469}\u{200D}\u{1F469}\u{200D}\u{1F467}"
        let agent = try await h.session(.agent, name: String(repeating: family, count: 24))
        _ = try await agent.notes(["a"])
        let list = try await app.send("history.list", ["clientId": agent.caller.id.rawValue])
        let first = try #require((list.result["activities"] as? [[String: Any]])?.first)
        #expect(first["clientName"] as? String == String(repeating: family, count: 15))
    }

    /// An agent's read whose record cannot be written is refused with the store's error and never
    /// answered, whether it would merge into its last read or start a new activity (contract
    /// 0.14.0). The app's own read is not recorded, so it is still answered.
    @Test func aReadThatCannotBeRecordedIsRefused() async throws {
        let h = try Harness()
        let app = try await h.session()
        let ids = try await app.notes(["a"])
        let agent = try await h.session(.agent, name: "Claude")
        #expect(try await agent.send("items.query").ok)
        try await h.core.store.pool.write { db in
            for event in ["INSERT", "UPDATE"] {
                try db.execute(
                    sql: """
                        CREATE TRIGGER refuse_read_\(event) BEFORE \(event) ON activity
                        WHEN NEW.read_calls IS NOT NULL BEGIN SELECT RAISE(ABORT, 'full'); END
                        """)
            }
        }
        let reads: [(String, [String: Any])] = [("items.query", [:]), ("items.get", ["ids": ids])]
        for (command, params) in reads {
            let reply = try await agent.send(command, params)
            #expect(!reply.ok && reply.code == "INTERNAL", "\(command): \(reply.json)")
            #expect(reply.json["result"] == nil, "\(command)")
        }
        #expect(try await app.send("items.get", ["ids": ids]).ok)
        let list = try await app.send("history.list", ["clientId": agent.caller.id.rawValue])
        let rows = list.result["activities"] as? [[String: Any]] ?? []
        #expect(rows.count == 1)
        #expect((rows.first?["read"] as? [String: Any])?["calls"] as? Int == 1)
    }

    /// Before 0.10.0 this core recorded `tags.update` as "tags.color", with no sentence. Such an
    /// activity still lists as it was and still undoes; its undo has no sentence either.
    @Test func anOldTagsColorActivityListsAndUndoes() async throws {
        let h = try Harness()
        let app = try await h.session()
        let item = try #require(try await app.notes(["a"]).first)
        let tagged = try await app.send("tags.add", ["name": "wayfinding", "itemIds": [item]])
        let tag = try #require((tagged.result["tag"] as? [String: Any])?["id"] as? String)
        func color() async throws -> String? {
            let tags = try await app.send("tags.list").result["tags"] as? [[String: Any]]
            return tags?.first { $0["id"] as? String == tag }?["color"] as? String
        }
        let before = try await color()
        let colored = try await app.send("tags.update", ["id": tag, "color": "#336699"])
        let activity = try #require(colored.result["activityId"] as? String)
        #expect(try await color() == "#336699")
        try await h.core.store.pool.write { db in
            try db.execute(
                sql: """
                    UPDATE activity SET kind = 'tags.color', summary = NULL, client_kind = NULL,
                        client_name = NULL, touched = NULL
                    WHERE id = ?
                    """, arguments: [activity])
        }
        let listed = try await app.send("history.list", ["limit": 1])
        let old = try #require((listed.result["activities"] as? [[String: Any]])?.first)
        #expect(old["id"] as? String == activity && old["command"] as? String == "tags.color")
        #expect(old["summary"] == nil && old["clientKind"] == nil && old["touched"] == nil)
        let undo = try await app.send(
            "history.undo", ["target": ["kind": "activity", "id": activity]])
        #expect(undo.ok)
        #expect(try await color() == before)
        let after = try await app.send("history.list", ["limit": 1])
        let undid = try #require((after.result["activities"] as? [[String: Any]])?.first)
        #expect(undid["command"] as? String == "history.undo" && undid["summary"] == nil)
    }

    /// A stored `touched` that is not JSON or not the contract's shape, or a kind that is not a
    /// `ClientKind`, leaves that field out of its activity; the history still lists every one.
    @Test func aDamagedRowLeavesOnlyItsFieldOut() async throws {
        let h = try Harness()
        let app = try await h.session()
        _ = try await app.notes(["a"])
        _ = try await app.notes(["b"])
        _ = try await app.notes(["c"])
        try await h.core.store.pool.write { db in
            let ids = try String.fetchAll(db, sql: "SELECT id FROM activity ORDER BY id")
            try #require(ids.count == 3)
            for (id, set) in zip(
                ids,
                ["touched = 'not json'", "touched = '{\"items\":\"x\"}'", "client_kind = 'robot'"])
            {
                try db.execute(sql: "UPDATE activity SET \(set) WHERE id = ?", arguments: [id])
            }
        }
        let list = try await app.send("history.list")
        let activities = try #require(list.result["activities"] as? [[String: Any]])
        #expect(activities.count == 3)
        let (kindless, wrongShape, notJSON) = (activities[0], activities[1], activities[2])
        #expect(kindless["clientKind"] == nil && kindless["touched"] != nil)
        #expect(wrongShape["touched"] == nil && wrongShape["clientKind"] as? String == "app")
        #expect(notJSON["touched"] == nil && notJSON["summary"] as? String == "Added 1 item")
    }
}
