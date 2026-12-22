import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// Deleting forever beside everything else that happens to a library: what goes was in the Trash
/// when the deletion was asked for, nothing left names it, and nothing else is touched.
struct DeletionHistoryTests {
    /// A random life of a small library ends as a model of it says: which items are left and where,
    /// and which activities can still be undone.
    @Test(arguments: [1, 2, 3] as [UInt64])
    func aRandomHistoryEndsAsTheModelSays(seed: UInt64) async throws {
        let life = try await Life(seed: seed)
        for _ in 0..<250 { try await life.step() }
        #expect(life.deletions > 10 && life.late > 0)
        try await life.check()
    }

    /// Empty Trash has looked at what is there, and waits for a save that is being written: what
    /// that save moves to the Trash stays in it.
    @Test func whatComesToTheTrashAfterEmptyTrashWasAskedForStays() async throws {
        let dir = try TempDir()
        let looked = DispatchSemaphore(value: 0)
        var options = TestClock().options
        options.prepare = { db in
            db.trace(options: .profile) { event in
                guard case .profile(let statement, _) = event else { return }
                if statement.sql.contains("AS journal FROM activity") { looked.signal() }
            }
        }
        let store = try LibraryStore.create(at: dir.libraryURL, name: "Test", options: options)
        let (early, late) = (try await note(store, "early"), try await note(store, "late"))
        try await store.trash([early])

        let (inside, enter) = AsyncStream.makeStream(of: Void.self)
        async let save = store.pool.write { db in
            enter.yield()
            let inTime = looked.wait(timeout: .now() + 60) == .success
            try db.execute(
                sql: "UPDATE items SET trashed_at = 1 WHERE id = ?", arguments: [late.rawValue])
            return inTime
        }
        for await _ in inside { break }
        let emptied = try await store.emptyTrash()

        #expect(try await save)
        #expect(emptied.deleted == 1)
        let left = try await store.queryLayout(ItemFilter(scope: .trash))
        #expect(left.rows.map(\.id) == [late])
    }

    /// Emptying, trashing, putting back and tagging, all at once.
    @Test func onlyWhatIsInTheTrashGoesWhileOthersMoveThingsInAndOut() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        for n in 0..<120 { _ = try await note(store, "note \(n)") }
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    CREATE TABLE went (id TEXT, was_trashed INTEGER);
                    CREATE TRIGGER went AFTER DELETE ON items BEGIN
                        INSERT INTO went VALUES (OLD.id, OLD.trashed_at IS NOT NULL);
                    END;
                    """)
        }
        @Sendable func some() async throws -> [ItemID] {
            try await store.pool.read { db in
                try String.fetchAll(db, sql: "SELECT id FROM items ORDER BY random() LIMIT 3")
            }.map(ItemID.init(unchecked:))
        }
        /// Does `work` over and over; that an item is gone by now is part of it.
        @Sendable func again(_ times: Int, _ work: @Sendable () async throws -> Void) async throws {
            for _ in 0..<times {
                do { try await work() } catch is StoreError {}
            }
        }
        // Only the first answers with how many it deleted.
        let answered = try await withThrowingTaskGroup(of: Int.self) { group in
            group.addTask {
                var deleted = 0
                for _ in 0..<25 { deleted += try await store.emptyTrash().deleted }
                return deleted
            }
            group.addTask {
                try await again(40) { try await store.trash(some()) }
                return 0
            }
            group.addTask {
                try await again(40) { try await store.restore(some()) }
                return 0
            }
            group.addTask {
                try await again(40) {
                    let items = try await some()
                    let tag = try await store.addTag(named: "tag", to: items)
                    try await store.removeTag(tag, from: items)
                }
                return 0
            }
            return try await group.reduce(0, +)
        }

        let went = try await store.pool.read { db in
            try Row.fetchAll(db, sql: "SELECT id, was_trashed FROM went")
                .map { (id: $0["id"] as String, wasTrashed: $0["was_trashed"] as Bool) }
        }
        #expect(!went.isEmpty && went.count == answered)
        #expect(!went.contains { !$0.wasTrashed })
        try await expectNothingNames(Set(went.map(\.id)), in: store)
    }
}

private func note(_ store: LibraryStore, _ text: String) async throws -> ItemID {
    let (outcomes, _) = try await store.addItems([NewItem(.note(text))])
    guard case .added(let id)? = outcomes.first else { throw StoreError.invalid("not added") }
    return id
}

/// No activity, and no entry of the change feed but the one that says so, names a deleted item.
private func expectNothingNames(_ gone: Set<String>, in store: LibraryStore) async throws {
    let (journals, entries) = try await store.pool.read { db in
        (
            try String.fetchAll(
                db, sql: "SELECT forward || inverse || coalesce(summary, '') FROM activity"),
            try String.fetchAll(
                db, sql: "SELECT entity_id FROM changes WHERE entity = 'items' AND op != 'delete'")
        )
    }
    #expect(!journals.contains { LibraryStore.namesAny(of: gone, $0) })
    #expect(gone.isDisjoint(with: entries))
}

/// A small library that random things happen to, and a model of what they come to.
private final class Life {
    private enum Place { case library, trash, gone }

    private let dir: TempDir
    private let store: LibraryStore
    private var numbers: Numbers
    private let collection: CollectionID
    /// Every item there ever was, by its number.
    private var items: [(id: ItemID, place: Place)] = []
    private var cover: Int?
    /// The items each activity names, but for deletions.
    private var named: [String: Set<Int>] = [:]
    private var seen = 0
    private(set) var deletions = 0
    /// How many items came to the Trash between a deletion's look and the deletion.
    private(set) var late = 0

    init(seed: UInt64) async throws {
        dir = try TempDir()
        store = try makeStore(dir)
        numbers = Numbers(state: seed)
        collection = try await store.createCollection(named: "Cover")
        try await record([])
    }

    /// Some of the items at `place`, at least one if there is one.
    private func some(_ place: Place) -> [Int] {
        let there = items.indices.filter { items[$0].place == place }
        return Array(there.shuffled(using: &numbers).prefix(Int.random(in: 1...4, using: &numbers)))
    }

    private func ids(_ numbers: [Int]) -> [ItemID] { numbers.map { items[$0].id } }

    /// Notes that the activities made since the last call name `items`.
    private func record(_ items: Set<Int>) async throws {
        let after = seen
        let new = try await store.pool.read { db in
            try Row.fetchAll(
                db, sql: "SELECT rowid AS n, id, kind FROM activity WHERE rowid > ? ORDER BY rowid",
                arguments: [after]
            ).map { (n: $0["n"] as Int, id: $0["id"] as String, kind: $0["kind"] as String) }
        }
        for activity in new where activity.kind != "items.emptyTrash" {
            named[activity.id] = items
        }
        seen = new.last?.n ?? seen
    }

    func step() async throws {
        if Int.random(in: 0..<8, using: &numbers) == 0 {
            try await empty()
        } else {
            try await live()
        }
    }

    private func live() async throws {
        switch Int.random(in: 0..<10, using: &numbers) {
        case 0..<3:
            items.append((try await note(store, "note \(items.count)"), .library))
            try await record([items.count - 1])
        case 3:
            guard let one = some(.library).first else { return }
            _ = try await store.updateItemDetails(
                items[one].id, ItemDetailsPatch(title: .set("title \(seen)")))
            try await record([one])
        case 4:
            // A tag that is taken away again: only the journals remember whose it was.
            let some = some(.library) + some(.trash)
            guard !some.isEmpty else { return }
            let tag = try await store.addTag(named: "tag \(seen)", to: ids(some))
            try await store.removeTag(tag, from: ids(some))
            try await record(Set(some))
        case 5:
            guard let one = some(.library).first, one != cover else { return }
            _ = try await store.updateCollection(
                collection, CollectionPatch(cover: .set(items[one].id)))
            try await record(Set([one, cover].compactMap(\.self)))
            cover = one
        case 6..<9:
            let some = some(.library)
            guard !some.isEmpty else { return }
            try await store.trash(ids(some))
            for one in some { items[one].place = .trash }
            try await record(Set(some))
        default:
            let some = some(.trash)
            guard !some.isEmpty else { return }
            try await store.restore(ids(some))
            for one in some { items[one].place = .library }
            try await record(Set(some))
        }
    }

    /// Empties the Trash, with a few other things done between its look and the deletion.
    private func empty() async throws {
        let looked = Set(items.indices.filter { items[$0].place == .trash })
        let outcome = try await store.emptyTrash {
            for _ in 0..<Int.random(in: 0...3, using: &numbers) { try await live() }
        }
        let there = Set(items.indices.filter { items[$0].place == .trash })
        #expect(outcome.deleted == looked.intersection(there).count)
        #expect(Set(outcome.notInTrash) == Set(ids(Array(there.subtracting(looked)))))
        for one in looked.intersection(there) {
            items[one].place = .gone
            if cover == one { cover = nil }
        }
        deletions += 1
        late += there.subtracting(looked).count
        try await record([])
    }

    func check() async throws {
        let (left, sealed) = try await store.pool.read { db in
            let rows = try Row.fetchAll(
                db, sql: "SELECT id, trashed_at IS NOT NULL AS trashed FROM items")
            // Why an activity can no longer be undone; nothing for one that can and has its journal.
            let activities = try Row.fetchAll(
                db,
                sql: """
                    SELECT id, coalesce(cannot_undo, iif(forward = '[]', 'emptied', '')) AS why
                    FROM activity
                    """)
            return (
                Dictionary(
                    uniqueKeysWithValues: rows.map { ($0["id"] as String, $0["trashed"] as Bool) }),
                Dictionary(
                    uniqueKeysWithValues: activities.map {
                        ($0["id"] as String, $0["why"] as String)
                    }
                )
            )
        }
        let expected = items.filter { $0.place != .gone }
            .map { ($0.id.rawValue, $0.place == .trash) }
        #expect(left == Dictionary(uniqueKeysWithValues: expected))

        let gone = Set(items.indices.filter { items[$0].place == .gone })
        for (activity, names) in named {
            let why = names.isDisjoint(with: gone) ? "" : "needs_deleted_item"
            #expect(sealed[activity] == why)
        }
        try await expectNothingNames(Set(gone.map { items[$0].id.rawValue }), in: store)
    }
}

extension LibraryStore {
    /// Empty Trash as `emptyTrash()` goes about it, with something done between its look at what
    /// is there and the deletion.
    func emptyTrash(meanwhile: () async throws -> Void) async throws -> DeletionOutcome {
        let choose: Choice = { db in
            let ids = try String.fetchAll(
                db, sql: "SELECT id FROM items WHERE trashed_at IS NOT NULL ORDER BY id")
            return (ids, [], [])
        }
        let named = try await pool.read { db in try Self.naming(db, choose(db).items) }
        try await meanwhile()
        let body = deletion(kind: "items.emptyTrash", nil, choose)
        return try await pool.write { db in try body(db, named) }
    }
}

/// Numbers that are the same for the same seed (SplitMix64).
private struct Numbers: RandomNumberGenerator {
    var state: UInt64
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}
