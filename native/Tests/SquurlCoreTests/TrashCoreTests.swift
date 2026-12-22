import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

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

    // MARK: Queued paths a pass leaves in place

    private static let line = "Left 1 queued paths in place: not an item’s own files."

    private static func queue(_ store: LibraryStore, _ path: String) async throws {
        try await store.pool.write { db in
            try db.execute(
                sql: "INSERT OR IGNORE INTO pending_removals (path, since) VALUES (?, 0)",
                arguments: [path])
        }
    }

    /// Each pass says it once, through the core's log (the store has no logger): the daily
    /// pass, the pass at open (read once) and deleting for good.
    @Test func eachPassLogsTheLineAboutRefusedPathsOnce() async throws {
        let lines = Mutex<[String]>([])
        let record: @Sendable (String) -> Void = { text in lines.withLock { $0.append(text) } }
        let stray = "originals/2026/05/not-an-item.txt"
        let h = try Harness(log: record)
        try await Self.queue(h.core.store, stray)
        await h.core.runExpiry()
        #expect(lines.withLock { $0 } == [Self.line])
        await h.core.runExpiry()
        #expect(lines.withLock { $0 }.count == 1, "the path was forgotten, so nothing is said")

        let app = try await h.session()
        let ids = try await app.notes(["kept", "gone"])
        try await app.send("items.trash", ["ids": ids])
        for (command, params) in [
            ("items.deleteForever", ["ids": [ids[0]]]), ("items.emptyTrash", [:]),
        ] as [(String, [String: Any])] {
            let before = lines.withLock { $0 }.count
            try await Self.queue(h.core.store, stray)
            let reply = try await app.send(command, params)
            #expect(reply.ok, "\(command)")
            #expect(lines.withLock { $0 }.count == before + 1, "\(command)")
        }
        #expect(lines.withLock { $0 }.allSatisfy { $0 == Self.line })

        // The pass at open: the line waits in the outcome until the host reads it, once.
        let url = h.core.store.package.root
        let path = "originals/2026/05/stray-at-open.txt"
        try await Self.queue(h.core.store, path)
        try await h.core.store.close()
        let reopened = try LibraryStore.open(at: url)
        let seen = Mutex<[String]>([])
        let opened = Core(
            store: reopened, log: { text in seen.withLock { $0.append(text) } })
        #expect(seen.withLock { $0 } == [Self.line])
        #expect(reopened.takeOpeningExpiry() == nil)
        _ = opened
    }
}
