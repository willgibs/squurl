import Foundation
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// An undo reads what it will put back before it takes the writer. What others do in between must
/// not be undone twice, overwritten or left half undone.
@Suite struct UndoMeanwhileTests {
    /// Three items that one action trashed in three calls, a minute apart, and an agent.
    private struct Trashed {
        let dir: TempDir
        let clock = TestClock()
        let store: LibraryStore
        let agent = ClientID.generate()
        let action: MutationContext
        var items: [ItemID] = []
        var parts: [ActivityID] = []

        init() async throws {
            dir = try TempDir()
            store = try makeStore(dir, clock: clock)
            action = MutationContext(client: store.appClientID)
            try await store.registerClient(
                id: agent, name: "Agent", kind: .agent, scopes: ["read", "organize"])
            for seed in 1...3 {
                let file = try dir.png("\(seed).png", seed: UInt8(seed))
                items.append(try await store.addItem(fromFile: file).itemID)
            }
            for item in items {
                clock.advance(60)
                try await store.trash([item], context: action)
                parts.append(try #require(try await store.activity(limit: 1).first?.id))
            }
        }

        var batch: UndoTarget { .batch(action.batch) }

        func inTrash() async throws -> [Bool] {
            let records = try await store.items(items)
            return items.map { id in records.first { $0.id == id }?.trashedAt != nil }
        }
        func undone() async throws -> [Bool] {
            let log = try await store.activity()
            return parts.map { id in log.first { $0.id == id }?.undoneBy != nil }
        }
        func count() async throws -> Int { try await store.activity(limit: 1000).count }
    }

    @Test("one part undone by someone else meanwhile is not undone twice, and the rest is undone")
    func aPartUndoneMeanwhile() async throws {
        let t = try await Trashed()
        let journals = try await t.store.journals(of: t.batch)
        try await t.store.undo(t.parts[1], context: MutationContext(client: t.agent))
        let steps = try await t.store.undo(journals, context: nil)
        #expect(steps.map(\.undone) == [t.parts[2], t.parts[0]])
        #expect(try await t.inTrash() == [false, false, false])
        #expect(try await t.undone() == [true, true, true])
    }

    @Test("a single activity undone by someone else meanwhile is refused as undone already")
    func theOneUndoneMeanwhile() async throws {
        let t = try await Trashed()
        let journals = try await t.store.journals(of: .activity(t.parts[0]))
        try await t.store.undo(t.parts[0], context: MutationContext(client: t.agent))
        let before = try await t.count()
        await #expect(throws: StoreError.alreadyUndone(t.parts[0].rawValue)) {
            try await t.store.undo(journals, context: nil)
        }
        #expect(try await t.count() == before)
    }

    @Test("an item an agent changes meanwhile refuses the undo, and nothing of it is done")
    func anItemChangedMeanwhile() async throws {
        let t = try await Trashed()
        let journals = try await t.store.journals(of: t.batch)
        // The first part's, which the undo reaches last.
        try await t.store.restore([t.items[0]], context: MutationContext(client: t.agent))
        let before = try await t.count()
        await #expect { try await t.store.undo(journals, context: nil) } throws: {
            guard case .undoConflict = $0 as? StoreError else { return false }
            return true
        }
        #expect(try await t.inTrash() == [false, true, true])
        #expect(try await t.undone() == [false, false, false])
        #expect(try await t.count() == before)
    }

    @Test("an added item an agent edits meanwhile is not taken away by the undo of the add")
    func anAddedItemEditedMeanwhile() async throws {
        let t = try await Trashed()
        let add = MutationContext(client: t.store.appClientID)
        var added: [ItemID] = []
        for seed in 4...5 {
            let file = try t.dir.png("\(seed).png", seed: UInt8(seed))
            added.append(try await t.store.addItem(fromFile: file, context: add).itemID)
        }
        let journals = try await t.store.journals(of: .batch(add.batch))
        try await t.store.updateItem(
            added[0], ItemDetailsPatch(title: .set("Mine")),
            context: MutationContext(client: t.agent))
        await #expect { try await t.store.undo(journals, context: nil) } throws: {
            $0 as? StoreError
                == .undoChanged(table: "items", id: added[0].rawValue, column: "title")
        }
        #expect(try await t.store.items(added).count == 2)
    }

    @Test("a part whose record is removed after thirty days meanwhile refuses the undo whole")
    func aPartPrunedMeanwhile() async throws {
        let t = try await Trashed()
        let journals = try await t.store.journals(of: t.batch)
        // The first part is thirty days old now, and the other two are not quite.
        let keeps = TimeInterval(LibraryStore.activityKeepDays) * 86_400
        let cutoff = t.clock.now.addingTimeInterval(-90).millis
        t.clock.advance(keeps - 90)
        let gone = try await t.store.pool.write { db in
            try LibraryStore.pruneActivity(db, before: cutoff)
        }
        #expect(gone > 0)
        #expect(try await t.store.activity().map(\.id) == [t.parts[2], t.parts[1]])
        await #expect(throws: StoreError.notFound(t.parts[0].rawValue)) {
            try await t.store.undo(journals, context: nil)
        }
        #expect(try await t.inTrash() == [true, true, true])
        #expect(try await t.count() == 2)
    }

    @Test("a part that joins the batch meanwhile is undone with it, first of all")
    func aPartJoinedMeanwhile() async throws {
        let t = try await Trashed()
        try await t.store.undo(t.parts[2])
        let journals = try await t.store.journals(of: t.batch)
        try await t.store.trash([t.items[2]], context: t.action)
        let joined = try #require(try await t.store.activity(limit: 1).first?.id)
        let steps = try await t.store.undo(journals, context: nil)
        #expect(steps.map(\.undone) == [joined, t.parts[1], t.parts[0]])
        #expect(try await t.inTrash() == [false, false, false])
    }

    @Test("an item deleted forever meanwhile refuses the undo whole")
    func anItemDeletedForeverMeanwhile() async throws {
        let t = try await Trashed()
        let journals = try await t.store.journals(of: t.batch)
        _ = try await t.store.deleteForever([t.items[0]])
        await #expect { try await t.store.undo(journals, context: nil) } throws: {
            guard case .cannotUndo(let activity, _) = $0 as? StoreError else { return false }
            return activity == t.parts[0].rawValue
        }
        let left = try await t.store.items(Array(t.items.dropFirst()))
        #expect(left.count == 2 && left.allSatisfy { $0.trashedAt != nil })
    }
}
