import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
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

    /// What is in the Trash goes in parts, and what others write comes in between. It stays one
    /// activity, and the feed is told in the order it was written.
    @Test func othersWriteBetweenTheParts() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var items: [ItemID] = []
        for n in 0..<4 { items.append(try await note(store, "note \(n)")) }
        try await store.trash(items)
        let start = try await store.feedCursor()

        var deletion = try await store.trashDeletion()
        deletion = try await store.part(of: deletion)
        deletion = try await store.part(of: deletion)
        let mine = try await note(store, "mine")
        while !deletion.isDone { deletion = try await store.part(of: deletion) }

        let told = try await store.feedActivities(after: start.seq).activities
        #expect(told.map(\.itemIDs) == [Array(items[..<2]), [mine], Array(items[2...])])
        #expect(told[0].activity == told[2].activity)
        #expect(told.map(\.cursor.seq) == told.map(\.cursor.seq).sorted())
        #expect(told.last?.cursor == (try await store.feedCursor()))
        // Told up to a point, it goes on from there and does not begin again.
        let rest = try await store.feedActivities(after: told[1].cursor.seq).activities
        #expect(rest.map(\.itemIDs) == [Array(items[2...])])
        let deletions = try await store.activity(limit: 50).filter { $0.kind == "items.emptyTrash" }
        #expect(deletions.map(\.deleted) == [4])
    }

    /// A deletion that cannot go on leaves a library that is whole: what went is gone with its
    /// files and is counted, and the rest is still in the Trash.
    @Test func aDeletionCutShortLeavesTheRestInTheTrash() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var items: [ItemID] = []
        for n in 0..<4 { items.append(try await note(store, "note \(n)")) }
        try await store.trash(items)
        let stuck = items[2].rawValue
        try await store.pool.write { db in
            try db.execute(
                sql: """
                    CREATE TRIGGER stuck BEFORE DELETE ON items WHEN OLD.id = '\(stuck)' BEGIN
                        SELECT RAISE(ABORT, 'stuck');
                    END
                    """)
        }
        var deletion = try await store.trashDeletion()
        deletion = try await store.part(of: deletion)
        deletion = try await store.part(of: deletion)
        await #expect(throws: DatabaseError.self) { try await store.part(of: deletion) }

        let left = try await store.queryLayout(ItemFilter(scope: .trash))
        #expect(Set(left.rows.map(\.id)) == Set(items[2...]))
        let record = try await store.activity(limit: 1).first
        #expect(record?.deleted == 2 && record?.summary == "Emptied the Trash (2 items)")
        try await expectNothingNames(Set(items[..<2].map(\.rawValue)), in: store)

        try await store.pool.write { db in try db.execute(sql: "DROP TRIGGER stuck") }
        #expect(try await store.emptyTrash().deleted == 2)
        try await expectNothingNames(Set(items.map(\.rawValue)), in: store)
    }

    /// What a part does to a board is told once the part is committed. One that is about to fail
    /// has left its news already, and whoever asks for the parts before it must not get that.
    @Test func aBoardHearsOnlyOfWhatIsCommitted() async throws {
        let dir = try TempDir()
        let commits = Commits()
        var options = TestClock().options
        options.prepare = { db in db.add(transactionObserver: commits) }
        let store = try LibraryStore.create(at: dir.libraryURL, name: "Test", options: options)
        var items: [ItemID] = []
        for n in 0..<3 { items.append(try await note(store, "note \(n)")) }
        let board = try await makeBoard(store, with: items)
        func rev() async throws -> Int64? {
            try await store.pool.read { db in
                try Int64.fetchOne(
                    db, sql: "SELECT rev FROM boards WHERE id = ?", arguments: [board.rawValue])
            }
        }
        try await store.trash(items)
        let start = try await store.feedCursor()
        var deletion = try await store.trashDeletion()
        deletion = try await store.part(of: deletion)
        let first = try #require(try await store.feedActivities(after: start.seq).activities.last)
        let after = try await rev()

        commits.refuse {
            store.takeBoardChanges(of: first.activity, upTo: first.cursor.seq)
        }
        await #expect(throws: (any Error).self) { try await store.part(of: deletion) }
        let news = try #require(commits.heard)
        #expect(news.map(\.rev) == [after] && news.first?.truncated == false)
        let still = try await rev()
        #expect(still == after)

        // Two parts told together are one change, to be read again.
        commits.refuse(nil)
        while !deletion.isDone { deletion = try await store.part(of: deletion) }
        let told = store.takeBoardChanges(of: first.activity)
        let rest = try #require(told)
        let end = try await rev()
        #expect(rest.map(\.previousRev) == [after] && rest.map(\.rev) == [end])
        #expect(rest.first?.truncated == true)
        #expect(store.takeBoardChanges(of: first.activity) == nil)
    }

    /// Empty Trash deletes the items, then the boards. A board deleted takes its entries out of the
    /// feed, the emptying's last ones among them; the board in use that lost an item too hears of
    /// it all the same.
    @Test func aBoardHearsOfItAlsoWhenAnotherIsDeletedRightAfter() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let item = try await note(store, "on both")
        let inUse = try await makeBoard(store, with: [item])
        let trashed = try await makeBoard(store, with: [item])
        _ = try await store.setBoards([trashed], trashed: true)
        try await store.trash([item])
        let start = try await store.feedCursor()
        let emptied = try await store.emptyTrash()
        let end = try await store.feedCursor()
        _ = try await store.deleteBoardsForever([trashed])

        let told = try await store.feedActivities(after: start.seq).activities
        let emptying = try #require(told.first)
        #expect(emptying.activity == emptied.activity && emptying.cursor.seq < end.seq)
        let news = store.takeBoardChanges(of: emptying.activity, upTo: emptying.cursor.seq)
        #expect(news?.contains { $0.id == inUse && !$0.truncated } == true)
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
        let done = Flag()
        /// Does `work` over and over; that an item is gone by now is part of it.
        @Sendable func again(_ times: Int, _ work: @Sendable () async throws -> Void) async throws {
            for _ in 0..<times {
                do { try await work() } catch is StoreError {}
            }
        }
        var answered = 0
        // For as long as the others are at it.
        let others = Task {
            try await withThrowingTaskGroup(of: Void.self) { group in
                group.addTask { try await again(60) { try await store.trash(some()) } }
                group.addTask { try await again(30) { try await store.restore(some()) } }
                group.addTask {
                    try await again(30) {
                        let items = try await some()
                        let tag = try await store.addTag(named: "tag", to: items)
                        try await store.removeTag(tag, from: items)
                    }
                }
                try await group.waitForAll()
            }
            done.value.withLock { $0 = true }
        }
        while !done.value.withLock({ $0 }) { answered += try await store.emptyTrash().deleted }
        try await others.value
        answered += try await store.emptyTrash().deleted

        let went = try await store.pool.read { db in
            try Row.fetchAll(db, sql: "SELECT id, was_trashed FROM went")
                .map { (id: $0["id"] as String, wasTrashed: $0["was_trashed"] as Bool) }
        }
        #expect(!went.isEmpty && went.count == answered)
        #expect(!went.contains { !$0.wasTrashed })
        try await expectNothingNames(Set(went.map(\.id)), in: store)
    }
}

private final class Flag: Sendable {
    let value = Mutex(false)
}

/// Refuses every commit while it is told to, and asks for the boards' news just before.
private final class Commits: TransactionObserver, Sendable {
    typealias Ask = @Sendable () -> [BoardChange]?
    private let state = Mutex<(ask: Ask?, heard: [BoardChange]?)>((nil, nil))

    var heard: [BoardChange]? { state.withLock { $0.heard } }
    func refuse(_ ask: Ask?) { state.withLock { $0 = (ask, nil) } }

    func observes(eventsOfKind eventKind: DatabaseEventKind) -> Bool { true }
    func databaseDidChange(with event: DatabaseEvent) {}
    func databaseWillCommit() throws {
        guard let ask = state.withLock({ $0.ask }) else { return }
        let news = ask()
        state.withLock { $0.heard = news }
        throw StoreError.invalid("no commit")
    }
    func databaseDidCommit(_ db: Database) {}
    func databaseDidRollback(_ db: Database) {}
}

private func makeBoard(_ store: LibraryStore, with items: [ItemID]) async throws -> BoardID {
    let made = try await store.createBoard { draft in
        for (n, item) in items.enumerated() {
            draft.add(
                API.BoardNode(
                    id: draft.newID(), x: Double(n) * 100, y: 0, w: 90, h: 90, z: Double(n),
                    item: .init(itemId: item)))
        }
        return ("Board", ())
    }
    return made.change.id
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
    #expect(!journals.contains { Journals.namesAny(of: gone, $0) })
    #expect(gone.isDisjoint(with: entries))
}

/// A small library that random things happen to, and a model of what they come to.
private final class Life {
    private enum Place: Hashable {
        case library
        /// Since the step with this number.
        case trash(Int)
        case gone
    }

    private let dir: TempDir
    private let clock = TestClock()
    private let store: LibraryStore
    private var numbers: Numbers
    private let collection: CollectionID
    /// Every item there ever was, by its number.
    private var items: [(id: ItemID, place: Place)] = []
    private var cover: Int?
    /// The items each activity names, but for deletions.
    private var named: [String: Set<Int>] = [:]
    private var seen = 0
    private var steps = 0
    private(set) var deletions = 0
    /// How many items were in the Trash when it had been emptied.
    private(set) var late = 0

    init(seed: UInt64) async throws {
        dir = try TempDir()
        store = try makeStore(dir, clock: clock)
        numbers = Numbers(state: seed)
        collection = try await store.createCollection(named: "Cover")
        try await record([])
    }

    private func trashed() -> [Int] {
        items.indices.filter { if case .trash = items[$0].place { true } else { false } }
    }

    /// Some of the items in the library or in the Trash, at least one if there is one.
    private func some(_ there: [Int]) -> [Int] {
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
        steps += 1
        clock.advance(1)
        let library = items.indices.filter { items[$0].place == .library }
        let trash = trashed()
        switch Int.random(in: 0..<10, using: &numbers) {
        case 0..<3:
            items.append((try await note(store, "note \(items.count)"), .library))
            try await record([items.count - 1])
        case 3:
            guard let one = some(library).first else { return }
            _ = try await store.updateItemDetails(
                items[one].id, ItemDetailsPatch(title: .set("title \(seen)")))
            try await record([one])
        case 4:
            // A tag that is taken away again: only the journals remember whose it was.
            let some = some(library) + some(trash)
            guard !some.isEmpty else { return }
            let tag = try await store.addTag(named: "tag \(seen)", to: ids(some))
            try await store.removeTag(tag, from: ids(some))
            try await record(Set(some))
        case 5:
            guard let one = some(library).first, one != cover else { return }
            _ = try await store.updateCollection(
                collection, CollectionPatch(cover: .set(items[one].id)))
            try await record(Set([one, cover].compactMap(\.self)))
            cover = one
        case 6..<9:
            let some = some(library)
            guard !some.isEmpty else { return }
            try await store.trash(ids(some))
            for one in some { items[one].place = .trash(steps) }
            try await record(Set(some))
        default:
            let some = some(trash)
            guard !some.isEmpty else { return }
            try await store.restore(ids(some))
            for one in some { items[one].place = .library }
            try await record(Set(some))
        }
    }

    /// Empties the Trash, one item in each part, with other things done after the look and between
    /// the parts.
    private func empty() async throws {
        func others() async throws {
            for _ in 0..<Int.random(in: 0...2, using: &numbers) { try await live() }
        }
        // As they lie in the Trash now, in the order they go.
        var left = trashed().map { (item: $0, place: items[$0].place) }
            .sorted { items[$0.item].id.rawValue < items[$1.item].id.rawValue }[...]
        var kept: Set<Int> = []
        var gone = 0
        var deletion = try await store.trashDeletion()
        try await others()
        while !deletion.isDone {
            deletion = try await store.part(of: deletion)
            let next = left.popFirst()
            let (item, place) = try #require(next)
            if items[item].place == place {
                items[item].place = .gone
                if cover == item { cover = nil }
                gone += 1
            } else {
                kept.insert(item)
            }
            #expect(deletion.outcome.deleted == gone)
            try await others()
        }
        #expect(left.isEmpty && Set(deletion.outcome.notInTrash) == Set(ids(Array(kept))))
        if let id = deletion.outcome.activity {
            let activity = try #require(try await store.activityRecord(id))
            #expect(activity.deleted == gone && activity.touched?.items == gone)
            #expect(activity.summary == ActivitySentence.deleted("items.emptyTrash", gone))
        }
        deletions += 1
        late += trashed().count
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
            .map { ($0.id.rawValue, $0.place != .library) }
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
    /// Empty Trash up to its look at what is there, to go on with one item at a time.
    func trashDeletion() async throws -> Deletion {
        try await Self.fileWork {
            try Deletion(self, kind: "items.emptyTrash", context: nil, partTime: .zero) { db in
                (try Self.trashed(db, before: .max), [], [])
            }
        }
    }

    func part(of deletion: Deletion) async throws -> Deletion {
        try await Self.fileWork {
            var deletion = deletion
            try deletion.deletePart()
            return deletion
        }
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
