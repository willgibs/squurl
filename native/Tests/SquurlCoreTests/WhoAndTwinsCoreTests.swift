import Foundation
import SquurlCore
import SquurlModels
import SquurlStore
import Testing

/// Who moved an item to the trash, who undid an activity and what an undo reversed (contract
/// 0.16.0). The mock holds the same test names (packages/core-mock/src/who-and-twins.test.ts).
@Suite struct WhoAndTwinsCoreTests {
    func item(_ app: Session, _ id: String) async throws -> [String: Any] {
        let got = try await app.send("items.get", ["ids": [id]])
        return try #require((got.result["items"] as? [[String: Any]])?.first)
    }

    func history(_ app: Session) async throws -> [String: [String: Any]] {
        let list = try await app.send("history.list")
        let rows = list.result["activities"] as? [[String: Any]] ?? []
        return Dictionary(uniqueKeysWithValues: rows.map { ($0["id"] as? String ?? "", $0) })
    }

    func undo(_ session: Session, _ id: Any?) async throws -> [String] {
        let reply = try await session.send(
            "history.undo", ["target": ["kind": "activity", "id": id ?? ""]])
        #expect(reply.ok)
        return reply.result["activityIds"] as? [String] ?? []
    }

    @Test("an item an agent trashed names the agent")
    func agentTrashed() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let id = try #require(try await app.notes(["trashed by an agent"]).first)
        #expect(try await agent.send("items.trash", ["ids": [id]]).ok)
        let by = try await item(app, id)["trashedBy"] as? [String: String]
        #expect(
            by == [
                "clientId": agent.caller.id.rawValue, "clientName": "Claude Desktop",
                "clientKind": "agent",
            ])
    }

    @Test("an item the app trashed names the app")
    func appTrashed() async throws {
        let h = try Harness()
        let app = try await h.session()
        let id = try #require(try await app.notes(["trashed by the app"]).first)
        #expect(try await app.send("items.trash", ["ids": [id]]).ok)
        let by = try await item(app, id)["trashedBy"] as? [String: String]
        #expect(
            by == [
                "clientId": h.core.store.appClientID.rawValue, "clientName": "app",
                "clientKind": "app",
            ])
    }

    @Test("restoring clears who trashed it")
    func restoreClears() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let id = try #require(try await app.notes(["restored"]).first)
        _ = try await agent.send("items.trash", ["ids": [id]])
        _ = try await app.send("items.restore", ["ids": [id]])
        let row = try await item(app, id)
        #expect(row["trashedAt"] == nil && row["trashedBy"] == nil)
    }

    @Test("undoing a trash clears it and redoing brings it back")
    func undoAndRedo() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let id = try #require(try await app.notes(["undone trash"]).first)
        let trashed = try await agent.send("items.trash", ["ids": [id]])
        let undid = try await undo(agent, trashed.result["activityId"])
        #expect(try await item(app, id)["trashedBy"] == nil)
        _ = try await undo(agent, undid.first)
        let by = try await item(app, id)["trashedBy"] as? [String: String]
        #expect(by?["clientId"] == agent.caller.id.rawValue)
    }

    @Test("undoing a restore brings back the first trasher")
    func undoRestore() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let id = try #require(try await app.notes(["restored, then not"]).first)
        _ = try await agent.send("items.trash", ["ids": [id]])
        _ = try await app.send("items.trash", ["ids": [id]])  // already in the trash
        let restored = try await app.send("items.restore", ["ids": [id]])
        _ = try await undo(app, restored.result["activityId"])
        let by = try await item(app, id)["trashedBy"] as? [String: String]
        #expect(by?["clientId"] == agent.caller.id.rawValue)
    }

    @Test("an undone activity says who undid it and when")
    func undoneSaysWho() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let id = try #require(try await app.notes(["undone by the app"]).first)
        let trashed = try await agent.send("items.trash", ["ids": [id]])
        let target = try #require(trashed.result["activityId"] as? String)
        let undoID = try #require(try await undo(app, target).first)
        let rows = try await history(app)
        let undone = try #require(rows[target])
        #expect(undone["undoneBy"] as? String == undoID)
        #expect(undone["undoneAt"] as? String == rows[undoID]?["at"] as? String)
        #expect(
            undone["undoneByClient"] as? [String: String] == [
                "clientId": h.core.store.appClientID.rawValue, "clientName": "app",
                "clientKind": "app",
            ])
    }

    @Test("a redone activity says nothing of its undo")
    func redoneSaysNothing() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let id = try #require(try await app.notes(["redone"]).first)
        let trashed = try await agent.send("items.trash", ["ids": [id]])
        let target = try #require(trashed.result["activityId"] as? String)
        _ = try await undo(agent, try await undo(agent, target).first)
        let redone = try #require(try await history(app)[target])
        #expect(redone["undoneBy"] == nil && redone["undoneAt"] == nil)
        #expect(redone["undoneByClient"] == nil)
    }

    @Test("an undo says the command and sentence it reversed")
    func undoSaysWhat() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let id = try #require(try await app.notes(["reversed"]).first)
        let trashed = try await agent.send("items.trash", ["ids": [id]])
        let target = try #require(trashed.result["activityId"] as? String)
        let undoID = try #require(try await undo(agent, target).first)
        let row = try #require(try await history(app)[undoID])
        #expect(row["command"] as? String == "history.undo")
        #expect(row["undoes"] as? String == target)
        #expect(row["undoesCommand"] as? String == "items.trash")
        #expect(row["undoesSummary"] as? String == "Moved 1 item to Trash")
        #expect(row["summary"] as? String == "Undid: Moved 1 item to Trash")
    }

    @Test("a batch undo names each reversed activity in its own undo")
    func batchUndo() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let ids = try await app.notes(["first of a batch", "second of a batch"])
        let batch = BatchID.generate()
        let trashed = try await agent.send("items.trash", ["ids": [ids[0]]], batch: batch)
        let hidden = try await agent.send("items.hide", ["ids": [ids[1]]], batch: batch)
        let done = try await app.send(
            "history.undo", ["target": ["kind": "batch", "id": batch.rawValue]])
        let created = done.result["activityIds"] as? [String] ?? []
        #expect(created.count == 2)
        let rows = try await history(app)
        var byTarget: [String: String] = [:]
        for id in created {
            let row = try #require(rows[id])
            byTarget[row["undoes"] as? String ?? ""] = row["undoesCommand"] as? String
        }
        #expect(
            byTarget == [
                trashed.result["activityId"] as? String ?? "-": "items.trash",
                hidden.result["activityId"] as? String ?? "-": "items.hide",
            ])
    }

    @Test("a deletion forever clears the copied sentence")
    func sealedCopy() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let id = try #require(try await app.notes(["deleted forever later"]).first)
        let trashed = try await agent.send("items.trash", ["ids": [id]])
        let undoID = try #require(try await undo(agent, trashed.result["activityId"]).first)
        _ = try await app.send("items.trash", ["ids": [id]])
        #expect(try await app.send("items.deleteForever", ["ids": [id]]).ok)
        let sealed = try #require(try await history(app)[undoID])
        #expect(sealed["undoesCommand"] as? String == "items.trash")
        #expect(sealed["cannotUndo"] as? String == "needs_deleted_item")
        #expect(sealed["summary"] == nil && sealed["undoesSummary"] == nil)
    }

    @Test("a hostile client name is cut on the item and the undo as on the activity")
    func hostileName() async throws {
        let h = try Harness()
        let app = try await h.session()
        // 111 UTF-16 units, then a family emoji of 11 across the cut at 120; 113 characters, so
        // the session takes it.
        let name =
            "\u{202E}\u{07}\u{200B}" + String(repeating: "\u{0430}", count: 108)
            + "👩\u{200D}👩\u{200D}👧\u{200D}👦x"
        let agent = try await h.session(.agent, name: name)
        let id = try #require(try await app.notes(["trashed by a hostile name"]).first)
        let trashed = try await agent.send("items.trash", ["ids": [id]])
        let target = try #require(trashed.result["activityId"] as? String)
        let undoID = try #require(try await undo(agent, target).first)
        _ = try await undo(app, undoID)  // redone: in the trash again, named by the agent
        let cut = try #require(
            (try await item(app, id)["trashedBy"] as? [String: String])?["clientName"])
        let rows = try await history(app)
        #expect(cut == rows[target]?["clientName"] as? String)
        #expect(cut.utf16.count == 111 && name.utf16.starts(with: cut.utf16))
        let undid = rows[undoID]?["undoneByClient"] as? [String: String]
        #expect(undid?["clientName"] == "app")
        let undo = try #require(rows[undoID])
        #expect(undo["clientName"] as? String == cut)
    }

    @Test("a page without the undo still says who undid it and when")
    func pagedUndo() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Claude Desktop")
        let id = try #require(try await app.notes(["paged"]).first)
        let trashed = try await agent.send("items.trash", ["ids": [id]])
        let target = try #require(trashed.result["activityId"] as? String)
        let undoID = try #require(try await undo(app, target).first)
        for params: [String: Any] in [
            ["limit": 1, "before": undoID], ["limit": 1, "before": undoID, "changes": true],
            ["clientId": agent.caller.id.rawValue],
        ] {
            let page = try await app.send("history.list", params)
            let rows = page.result["activities"] as? [[String: Any]] ?? []
            let row = try #require(rows.first { $0["id"] as? String == target })
            #expect(row["undoneBy"] as? String == undoID)
            #expect(row["undoneAt"] != nil)
            #expect((row["undoneByClient"] as? [String: String])?["clientKind"] == "app")
        }
    }
}
