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

    /// A large Trash goes in parts. What others save meanwhile does not wait for the end, and when
    /// one part cannot be made, everybody is told what went before it.
    @Test func aLargeTrashLetsOthersInAndTellsWhatWentWhenItStops() async throws {
        let h = try Harness()
        let app = try await h.session()
        let store = h.core.store
        try await Self.fillTrash(store)
        let (begun, begin) = AsyncStream.makeStream(of: Void.self)
        store.onWrite { begin.yield() }
        async let emptying = app.send("items.emptyTrash")
        for await _ in begun { break }
        let mine = try await app.notes(["mine"])
        let reply = try await emptying
        #expect(reply.code == "INTERNAL")

        let left = try await app.send("items.query", ["filter": ["scope": "trash"]])
        let gone = 3000 - (left.result["total"] as? Int ?? 0)
        #expect(gone > 0 && gone < 3000)
        let feed = try await app.send("sync.changes", ["limit": 10_000])
        let entries = feed.result["changes"] as? [[String: Any]] ?? []
        let ids = entries.compactMap { $0["key"] as? String }
        let saved = try #require(ids.firstIndex(of: mine[0]))
        #expect(saved > 0 && saved < ids.count - 1, "the save came in between")
        let list = try await app.send("history.list", ["limit": 5])
        let activities = list.result["activities"] as? [[String: Any]] ?? []
        let deletion = activities.filter { $0["command"] as? String == "items.emptyTrash" }
        #expect(deletion.count == 1 && deletion.first?["deleted"] as? Int == gone)

        // Though the request failed.
        let end = try #require(feed.result["cursor"] as? [String: Any])["seq"] as? Int
        #expect(try await Self.told(h, app) == end)
    }

    /// A long deletion says how far it is while it runs: the same event as at its end, by which the
    /// count and the rows are read again.
    @Test func aLongDeletionTellsWhatWentBeforeItsEnd() async throws {
        let h = try Harness()
        let app = try await h.session()
        try await Self.fillTrash(h.core.store, stuck: false)
        // Each part takes as long as a slow disk would need, until the first word of it is heard.
        let heard = Doings()
        h.core.store.onWrite { if heard.count == 0 { Thread.sleep(forTimeInterval: 0.05) } }
        async let emptying = app.send("items.emptyTrash")
        var told: [String: Any] = [:]
        for await data in app.events {
            told = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
            if told["event"] as? String == "changes" { break }
        }
        let left = try await app.send("library.info").result["trashCount"] as? Int
        heard.note()
        let reply = try await emptying
        #expect(try #require(left) > 0 && #require(left) < 3000)
        #expect(reply.result["deleted"] as? Int == 3000)
        #expect(told["activityId"] as? String == reply.result["activityId"] as? String)
        #expect(told["entities"] as? [String] == ["item"])
        await h.core.stop()
    }

    @Test func aShortDeletionTellsNothingBeforeItsEnd() {
        let start = ContinuousClock.now
        let turns = AsItGoes(from: start)
        #expect(!turns.isDue(at: start))
        #expect(!turns.isDue(at: start + .milliseconds(499)))
        #expect(turns.isDue(at: start + .milliseconds(510)))
        #expect(!turns.isDue(at: start + .milliseconds(1500)))
        #expect(turns.isDue(at: start + .milliseconds(1510)))
    }

    /// The thirty-day rules go in parts too, and nobody asked for them.
    @Test func theRulesTellWhatWentWhenTheyStop() async throws {
        let h = try Harness()
        let app = try await h.session()
        let store = h.core.store
        try await Self.fillTrash(store)
        await h.core.runExpiry()
        let left = try await app.send("items.query", ["filter": ["scope": "trash"]])
        let total = try #require(left.result["total"] as? Int)
        #expect(total > 0 && total < 3000)
        let end = Int(try await store.feedCursor().seq)
        #expect(try await Self.told(h, app) == end)
    }

    /// 3,000 notes trashed in 2020, of which the newest cannot be deleted when it is `stuck`.
    private static func fillTrash(_ store: LibraryStore, stuck: Bool = true) async throws {
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
                    INSERT INTO items (id, kind, title, width, height, added_at, updated_at,
                                       trashed_at, rev)
                    SELECT printf('itm_01K7%022d', i), 'note', 'n' || i, 1, 1, 1600000000000,
                           1600000000000, 1600000000001, 0 FROM n;
                    """)
            guard stuck else { return }
            try db.execute(
                sql: """
                    CREATE TRIGGER stuck BEFORE DELETE ON items WHEN OLD.title = 'n3000' BEGIN
                        SELECT RAISE(ABORT, 'stuck');
                    END
                    """)
        }
    }

    /// How far the feed is by the last `changes` event the app heard. Stops the core.
    private static func told(_ h: Harness, _ app: Session) async throws -> Int? {
        await h.core.stop()
        var told: Int?
        for await data in app.events {
            let event = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            guard event?["event"] as? String == "changes" else { continue }
            told = (event?["cursor"] as? [String: Any])?["seq"] as? Int
        }
        return told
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
        try await Task.sleep(for: .milliseconds(200))
        #expect(
            (try await app.send("items.get", ["ids": ids])).result["missing"] as? [String] == [],
            "nobody was there for thirty days, so the first day after them does not count")
        now.withLock { $0 += 86_400 }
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
