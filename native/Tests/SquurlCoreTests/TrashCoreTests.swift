import Foundation
import SquurlCore
import SquurlModels
import SquurlStore
import Synchronization
import Testing

/// The core's side of deleting forever: the scope, and the daily run of the thirty-day rules.
@Suite struct TrashCoreTests {
    @Test func noAgentCanDeleteForever() async throws {
        let harness = try Harness()
        let app = try await harness.session()
        let agent = try await harness.session(.agent)
        let ids = try await app.notes(["kept"])
        try await app.send("items.trash", ["ids": ids])
        for (command, params) in [
            ("items.deleteForever", ["ids": ids]), ("items.emptyTrash", [:]),
        ] as [(String, [String: Any])] {
            let reply = try await agent.send(command, params)
            #expect(reply.code == "SCOPE_DENIED", "\(command)")
        }
        let deleted = try await app.send("items.deleteForever", ["ids": ids])
        #expect(deleted.result["deleted"] as? Int == 1)
        let undo = try await app.send(
            "history.undo",
            ["target": ["kind": "activity", "id": deleted.result["activityId"] as? String ?? ""]])
        #expect(undo.code == "CONFLICT" && undo.reason == "deleted_forever")
    }

    @Test func theRulesRunOnceADayWhileTheLibraryIsOpen() async throws {
        let dir = try TempDir()
        let now = Mutex(Date(timeIntervalSince1970: 1_794_000_000))
        let store = try LibraryStore.create(
            at: dir.url.appending(path: "Test.squurllibrary"), name: "Test",
            options: LibraryStore.OpenOptions(dailySnapshot: false, clock: { now.withLock { $0 } }))
        // A "day" of 50 ms, so the check runs many times during the test.
        let core = Core(store: store, expiryInterval: .milliseconds(50))
        try await core.start()
        let app = try await core.openSession(
            id: store.appClientID, name: "app", kind: .app, scopes: Harness.allScopes)
        let ids = try await app.notes(["old"])
        try await app.send("items.trash", ["ids": ids])
        try await Task.sleep(for: .milliseconds(200))
        #expect(
            (try await app.send("items.get", ["ids": ids])).result["missing"] as? [String] == [])
        now.withLock { $0 += 31 * 86_400 }
        var missing: [String] = []
        for _ in 0..<500 where missing.isEmpty {
            try await Task.sleep(for: .milliseconds(20))
            missing =
                (try await app.send("items.get", ["ids": ids])).result["missing"] as? [String] ?? []
        }
        #expect(missing == ids)
        let list = try await app.send("history.list", ["limit": 1])
        let newest = (list.result["activities"] as? [[String: Any]])?.first
        #expect(newest?["command"] as? String == "trash.expire")
        #expect(newest?["deleted"] as? Int == 1)
        await core.stop()
    }
}
