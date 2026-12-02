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
        #expect(first == second)
        let page = try await store.activities()
        #expect(page.activities.count == 1)
        let read = try #require(page.activities.first)
        #expect(read.read == API.ActivityRead(calls: 2, items: 8))
        #expect(read.summary == "Searched the library 2 times" && read.touched == nil)
        #expect(read.at == clock.now && read.clientKind == "agent" && read.clientName == "Claude")
    }

    @Test("a read 60 seconds after the last one is a new activity") func newAfterAMinute()
        async throws
    {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        _ = try await store.recordRead("items.get", items: 1, context: context)
        clock.advance(60)
        _ = try await store.recordRead("items.get", items: 2, context: context)
        let reads = try await store.activities().activities.map(\.read)
        #expect(
            reads == [API.ActivityRead(calls: 1, items: 2), API.ActivityRead(calls: 1, items: 1)])
    }

    @Test("a different command or a change between two reads starts a new activity")
    func interrupted() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try await store.recordRead("items.media", items: 1, context: context)
        _ = try await store.recordRead("items.imageText", items: 1, context: context)
        _ = try await store.addItems([NewItem(.note("between"))], context: context)
        _ = try await store.recordRead("items.imageText", items: 1, context: context)
        let kinds = try await store.activities().activities.map(\.kind)
        #expect(kinds == ["items.imageText", "items.add", "items.imageText", "items.media"])
    }

    @Test("a read is never undone; a batch's change is undone and its read kept") func noUndo()
        async throws
    {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let read = try await store.recordRead("items.get", items: 1, context: context)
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

    @Test func anOldLibraryGainsTheTwoColumns() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(path: dir.url.appending(path: "old.db").path)
        try Schema.migrator().migrate(queue, upTo: "v11_activity_record")
        try Schema.migrator().migrate(queue)
        let columns = try queue.read { db in try db.columns(in: "activity").map(\.name) }
        #expect(columns.contains("read_calls") && columns.contains("read_items"))
    }
}
