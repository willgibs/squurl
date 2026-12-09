import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// v12_activity_reads: an agent's reads in the activity record, merged within 60 seconds of the
/// store's clock, and never undone. The conformance scenarios never wait on a clock.
@Suite struct ActivityReadTests {
    let agent = ClientID.generate()
    let batch = BatchID.generate()
    var context: MutationContext {
        MutationContext(client: agent, batch: batch, clientKind: .agent, clientName: "Claude")
    }

    @Test("reads of one command less than 60 seconds apart are one activity, counted call by call")
    func merged() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let first = try await store.recordRead("items.query", items: 5, context: context)
        clock.advance(59)
        let second = try await store.recordRead("items.query", items: 3, context: context)
        #expect(first.activity == second.activity && second.batch == batch)
        let page = try await store.activities()
        #expect(page.activities.count == 1)
        let read = try #require(page.activities.first)
        #expect(read.read == API.ActivityRead(calls: 2, items: 8))
        #expect(read.summary == "Searched the library 2 times" && read.touched == nil)
        #expect(read.at == clock.now && read.clientKind == "agent" && read.clientName == "Claude")
    }

    @Test("a read 60 seconds after the last read of its command is a new activity")
    func newAfterAMinute() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        _ = try await store.recordRead("items.get", items: 1, context: context)
        clock.advance(30)
        _ = try await store.recordRead("items.media", items: 3, context: context)
        clock.advance(30)
        _ = try await store.recordRead("items.get", items: 2, context: context)
        let rows = try await store.activities().activities
        #expect(rows.map(\.kind) == ["items.get", "items.media", "items.get"])
        #expect(rows.map { $0.read?.calls } == [1, 1, 1])
    }

    @Test("reads of one command join across reads of other commands")
    func joinedAcrossOtherCommands() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        for _ in 0..<3 {
            _ = try await store.recordRead("items.query", items: 2, context: context)
            _ = try await store.recordRead("items.get", items: 1, context: context)
        }
        let rows = try await store.activities().activities
        #expect(rows.map(\.kind) == ["items.get", "items.query"])
        #expect(
            rows.map(\.read) == [
                API.ActivityRead(calls: 3, items: 3), API.ActivityRead(calls: 3, items: 6),
            ])
        #expect(rows.map(\.summary) == ["Read 3 items", "Searched the library 3 times"])
    }

    @Test("a change by the client between two reads of one command keeps them apart")
    func interrupted() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try await store.recordRead("items.media", items: 1, context: context)
        _ = try await store.recordRead("items.imageText", items: 1, context: context)
        _ = try await store.addItems([NewItem(.note("between"))], context: context)
        _ = try await store.recordRead("items.imageText", items: 1, context: context)
        _ = try await store.recordRead("items.media", items: 1, context: context)
        let rows = try await store.activities().activities
        #expect(
            rows.map(\.kind) == [
                "items.media", "items.imageText", "items.add", "items.imageText", "items.media",
            ])
        #expect(rows.map { $0.read?.calls } == [1, 1, nil, 1, 1])
    }

    @Test("another client's reads never join") func anotherClientsReads() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let other = MutationContext(
            client: ClientID.generate(), batch: BatchID.generate(), clientKind: .agent,
            clientName: "Codex")
        _ = try await store.recordRead("items.query", items: 1, context: context)
        _ = try await store.recordRead("items.query", items: 1, context: other)
        _ = try await store.recordRead("items.query", items: 1, context: context)
        _ = try await store.recordRead("items.query", items: 1, context: other)
        let rows = try await store.activities().activities
        #expect(rows.map(\.clientName) == ["Codex", "Claude"])
        #expect(
            rows.map(\.read) == Array(repeating: API.ActivityRead(calls: 2, items: 2), count: 2))
    }

    @Test("a read joins the newest read of its command whatever its batch")
    func mergedAcrossBatches() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let other = MutationContext(
            client: ClientID.generate(), batch: BatchID.generate(), clientKind: .agent,
            clientName: "Codex")
        let unnamed = MutationContext(
            client: agent, batch: BatchID.generate(), clientKind: .agent, clientName: "Claude")
        let first = try await store.recordRead("items.query", items: 2, context: context)
        let second = try await store.recordRead("items.query", items: 2, context: unnamed)
        #expect(second.activity == first.activity && second.batch == batch)
        // Another client's change and read between two reads do not end the merging.
        _ = try await store.addItems([NewItem(.note("other"))], context: other)
        _ = try await store.recordRead("items.query", items: 1, context: other)
        let third = try await store.recordRead("items.query", items: 2, context: unnamed)
        #expect(third.activity == first.activity)
        let mine = try await store.activities(client: agent).activities
        #expect(mine.map(\.read) == [API.ActivityRead(calls: 3, items: 6)])
    }

    @Test("a read that names another client's batch is refused, even one that would merge")
    func anotherClientsBatch() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let app = MutationContext(
            client: ClientID.generate(), batch: BatchID.generate(), clientKind: .app,
            clientName: "Squurl")
        _ = try await store.addItems([NewItem(.note("app"))], context: app)
        _ = try await store.recordRead("items.query", items: 1, context: context)
        let intruding = MutationContext(
            client: agent, batch: app.batch, clientKind: .agent, clientName: "Claude")
        await #expect(throws: StoreError.batchOfAnotherClient(app.batch.rawValue)) {
            try await store.recordRead("items.query", items: 1, context: intruding)
        }
        let mine = try await store.activities(client: agent).activities
        #expect(mine.map(\.read) == [API.ActivityRead(calls: 1, items: 1)])
    }

    @Test("a read is never undone; a batch's change is undone and its read kept") func noUndo()
        async throws
    {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let read = try await store.recordRead("items.get", items: 1, context: context).activity
        for target in [UndoTarget.activity(read), .batch(batch)] {
            await #expect(
                throws: StoreError.cannotUndo(activity: read.rawValue, reason: "nothing_to_undo")
            ) {
                try await store.undo(target, context: context)
            }
        }
        _ = try await store.addItems([NewItem(.note("undone"))], context: context)
        _ = try await store.recordRead("items.get", items: 1, context: context)
        let steps = try await store.undo(.batch(batch), context: context)
        #expect(steps.count == 1)
        let left = try await store.activities(batch: batch).activities
        #expect(
            left.filter { $0.read != nil }.count == 2
                && left.allSatisfy { $0.undoneBy == nil || $0.kind == "items.add" })
    }

    @Test("a read is removed after thirty days like any other activity") func thirtyDays()
        async throws
    {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let day: TimeInterval = 86_400
        _ = try await store.recordRead("items.query", items: 2, context: context)
        clock.advance(5 * day)
        let young = try await store.recordRead("items.get", items: 1, context: context)
        clock.advance(25 * day + 60)
        #expect(try store.expire().activitiesRemoved == 1)
        #expect(try await store.activities().activities.map(\.id) == [young.activity])
    }

    @Test func anOldLibraryGainsTheTwoColumns() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v11_activity_record")
        try Schema.migrator().migrate(queue)
        let columns = try queue.read { db in try db.columns(in: "activity").map(\.name) }
        #expect(columns.contains("read_calls") && columns.contains("read_items"))
    }
}
