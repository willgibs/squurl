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
}
