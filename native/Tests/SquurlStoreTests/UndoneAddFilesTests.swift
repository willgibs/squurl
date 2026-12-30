import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// Undoing an add keeps its files for a redo. Once no kept activity could bring the item back,
/// they leave the library folder; every other file stays.
@Suite struct UndoneAddFilesTests {
    private let day: TimeInterval = 86_400
    private let files = FileManager.default

    /// A saved picture: the item, its two places in the library and the activity that added it.
    private struct Saved {
        var id: ItemID
        var original: URL
        var derived: URL
        var add: ActivityID
    }

    private func save(_ store: LibraryStore, _ dir: TempDir, seed: UInt8) async throws -> Saved {
        let source = try dir.png("p\(seed).png", seed: seed)
        guard case .added(let id) = try await store.addItem(fromFile: source) else {
            throw StoreError.invalid("no add")
        }
        let derived = store.package.root.appending(
            path: LibraryStore.derivedFolder(of: id.rawValue))
        try files.createDirectory(at: derived, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: derived.appending(path: "thumb256.heic"))
        return Saved(
            id: id, original: try #require(try await store.originalFileURL(for: id)),
            derived: derived, add: try #require(try await store.activity(limit: 1).first?.id))
    }

    /// Whether both of its places are there; nil when only one is.
    private func there(_ saved: Saved) -> Bool? {
        let places = [saved.original, saved.derived].map { files.fileExists(atPath: $0.path) }
        return places[0] == places[1] ? places[0] : nil
    }

    private func reopen(_ store: LibraryStore, _ dir: TempDir, _ clock: TestClock) async throws
        -> LibraryStore
    {
        try await store.close()
        return try LibraryStore.open(at: dir.libraryURL, options: clock.options)
    }

    // MARK: What goes

    @Test func anUndoneAddsFilesGoOnceItCannotBeRedone() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let undone = try await save(store, dir, seed: 1)
        let kept = try await save(store, dir, seed: 2)
        try await store.undo(undone.add)
        clock.advance(30 * day - 60)
        #expect(try store.expire().activitiesRemoved == 0)
        #expect(there(undone) == true, "it can still be redone")
        clock.advance(120)
        let outcome = try store.expire()
        #expect(there(undone) == false)
        #expect(outcome.pendingRemovals == 0 && outcome.refusedRemovals == 0)
        #expect(there(kept) == true, "its add is as old, and it is in the library")
    }

    /// A drop of many pictures, undone in one go, with the library closed for a month since.
    @Test func aWholeUndoneDropGoesWhenTheLibraryOpens() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let sources = try (1...5).map { try dir.png("d\($0).png", seed: UInt8($0)) }
        let (outcomes, activity) = try await store.addItems(sources.map { NewItem(.file($0)) })
        var originals: [URL] = []
        for case .added(let id) in outcomes {
            originals.append(try #require(try await store.originalFileURL(for: id)))
        }
        #expect(originals.count == 5)
        try await store.undo(try #require(activity))
        #expect(originals.allSatisfy { files.fileExists(atPath: $0.path) })
        clock.advance(31 * day)
        let reopened = try await reopen(store, dir, clock)
        // The first day after so many without a change deletes nothing.
        clock.advance(day)
        _ = try await reopened.runThirtyDayRules()
        #expect(originals.allSatisfy { !files.fileExists(atPath: $0.path) })
        // What the person dropped is theirs, wherever it lies.
        #expect(sources.allSatisfy { files.fileExists(atPath: $0.path) })
        try await reopened.close()
    }

    /// Edited in Finder after it was saved, then undone: the row and the journal name the same
    /// path, whatever it holds.
    @Test func anUndoneAddWhoseOriginalWasReplacedGoesToo() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let undone = try await save(store, dir, seed: 1)
        try Data("edited".utf8).write(to: undone.original)
        try await store.readOriginal(undone.id)
        try await store.undo(undone.add)
        clock.advance(31 * day)
        try store.expire()
        #expect(there(undone) == false)
    }

    /// Its place on a board neither keeps the files nor goes with them, and what was done to the
    /// place since brings back neither.
    @Test func aPlaceOnABoardOutlivesTheFiles() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let saved = try await save(store, dir, seed: 1)
        let node = API.BoardNode(
            id: NodeID(unchecked: "nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"), x: 5, y: 6, w: 70, h: 80, z: 1,
            item: API.BoardNodeItem(itemId: saved.id))
        let (board, _, _) = try await store.createBoard { draft in
            draft.add(node)
            return ("Wall", ())
        }
        func place() async throws -> API.BoardNode? {
            try await store.board(board.id)?.nodes.first
        }
        let undo = try #require(try await store.undo(saved.add))
        #expect(try await place()?.item == API.BoardNodeItem())
        clock.advance(29 * day)
        try store.expire()
        try await store.undo(undo)
        #expect(try await place() == node && there(saved) == true)

        try await store.undo(saved.add)
        let removal = try await store.editBoard(board.id, command: "boards.applyOps") {
            $0.remove(node.id)
        }
        try await store.undo(try #require(removal.activity))
        clock.advance(31 * day)
        _ = try await store.editBoard(board.id, command: "boards.applyOps") { draft in
            var moved = draft.thing(node.id)!
            moved.x = 50
            draft.put(moved)
        }
        try store.expire()
        #expect(there(saved) == false)
        var empty = node
        (empty.x, empty.item) = (50, API.BoardNodeItem())
        #expect(try await place() == empty)
        let move = try #require(try await store.activity(limit: 1).first)
        try await store.undo(move.id)
        #expect(try await place()?.x == 5 && there(saved) == false)
    }

    // MARK: What stays

    @Test func aRedoneAddKeepsItsFilesForGood() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let saved = try await save(store, dir, seed: 1)
        let undo = try #require(try await store.undo(saved.add))
        clock.advance(29 * day)
        try store.expire()
        try await store.undo(undo)
        for _ in 0..<4 {
            clock.advance(15 * day)
            try store.expire()
            #expect(there(saved) == true)
        }
        #expect(try await store.items([saved.id]).count == 1)
    }

    /// The add's own activity goes first; the younger undo still names the picture until it is
    /// thirty days old itself.
    @Test func aKeptActivityThatNamesItKeepsItsFiles() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let saved = try await save(store, dir, seed: 1)
        clock.advance(20 * day)
        try await store.undo(saved.add)
        clock.advance(11 * day)
        #expect(try store.expire().activitiesRemoved == 1)
        #expect(there(saved) == true)
        clock.advance(20 * day)
        #expect(try store.expire().activitiesRemoved == 1)
        #expect(there(saved) == false)
    }

    /// Undone, redone and undone again: thirty days from the last time.
    @Test func undoneAgainItStaysThirtyDaysMore() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let saved = try await save(store, dir, seed: 1)
        let undo = try #require(try await store.undo(saved.add))
        clock.advance(10 * day)
        let redo = try #require(try await store.undo(undo))
        clock.advance(10 * day)
        let again = try #require(try await store.undo(redo))
        clock.advance(9 * day)
        try store.expire()
        #expect(there(saved) == true)
        try await store.undo(again)
        #expect(try await store.items([saved.id]).count == 1, "still redoable, with its file")
        try await store.undo(try #require(try await store.activity(limit: 1).first?.id))
        clock.advance(29 * day)
        try store.expire()
        #expect(there(saved) == true)
        clock.advance(2 * day)
        try store.expire()
        #expect(there(saved) == false)
    }

    /// Saved after the copy that was restored: the library has no row for it, and the copy made
    /// as the restore replaced the library does.
    @Test func afterARestoreWhatWasSavedSinceTheBackupStays() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let before = try await save(store, dir, seed: 1)
        clock.advance(day)
        let backup = try store.snapshot()
        clock.advance(day)
        let since = try await save(store, dir, seed: 2)
        try await store.close()
        clock.advance(day)
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: backup, now: clock.now)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await restored.items([since.id]).isEmpty)
        for _ in 0..<3 {
            clock.advance(31 * day)
            try restored.expire()
            #expect(there(before) == true && there(since) == true)
        }
        // Undoing the restore finds it whole.
        let replaced = try #require(try restored.snapshots().first { $0.reason == .prerestore })
        try await restored.close()
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: replaced, now: clock.now)
        let back = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await back.originalFileURL(for: since.id) != nil)
        try await back.close()
    }

    /// The backup was made while an add was undone, and the person redid it afterwards. In the
    /// restored library that add is an undone one and grows old, but the picture was in the
    /// library that was replaced, and undoing the restore needs its file.
    @Test func afterARestoreWhatWasRedoneSinceTheBackupStays() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let redone = try await save(store, dir, seed: 1)
        let never = try await save(store, dir, seed: 2)
        let undo = try #require(try await store.undo(redone.add))
        try await store.undo(never.add)
        clock.advance(day)
        let backup = try store.snapshot()
        clock.advance(day)
        try await store.undo(undo)
        try await store.close()
        clock.advance(day)
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: backup, now: clock.now)
        clock.advance(31 * day)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        // The first day after so many without a change deletes nothing.
        clock.advance(day)
        _ = try await restored.runThirtyDayRules()
        #expect(there(redone) == true)
        #expect(there(never) == false, "undone in both, so nothing needs it")
        try await restored.close()
    }

    /// A copy that cannot be read might name anything undone before it was made.
    @Test func afterARestoreWithACopyThatCannotBeReadNothingOlderGoes() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let undone = try await save(store, dir, seed: 1)
        try await store.undo(undone.add)
        clock.advance(day)
        let backup = try store.snapshot()
        try await store.close()
        clock.advance(day)
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: backup, now: clock.now)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        let copy = try #require(try restored.snapshots().first { $0.reason == .prerestore })
        try Data("not a database".utf8).write(to: copy.url)
        // Added and undone after that copy was made: nothing in it can name this one.
        clock.advance(60)
        let later = try await save(restored, dir, seed: 2)
        try await restored.undo(later.add)
        clock.advance(31 * day)
        try restored.expire()
        #expect(there(undone) == true)
        #expect(there(later) == false)
        try await restored.close()
    }

    /// A damaged copy can answer all the same: here its index over the items has lost the entry of
    /// a picture it has. Nothing it says is taken.
    @Test func afterARestoreWithADamagedCopyThatAnswersNothingOlderGoes() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let redone = try await save(store, dir, seed: 1)
        let undo = try #require(try await store.undo(redone.add))
        clock.advance(day)
        let backup = try store.snapshot()
        clock.advance(day)
        try await store.undo(undo)
        try await store.close()
        clock.advance(day)
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: backup, now: clock.now)
        let copy = try #require(
            try LibraryStore.snapshots(libraryAt: dir.libraryURL).first { $0.reason == .prerestore }
        )
        try damage(copy.url, losing: redone.id)
        clock.advance(31 * day)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        // The first day after so many without a change deletes nothing.
        clock.advance(day)
        _ = try await restored.runThirtyDayRules()
        #expect(there(redone) == true)
        try await restored.close()
    }

    /// Takes `id` out of the index over the items' ids, and spoils a table nothing here reads.
    private func damage(_ database: URL, losing id: ItemID) throws {
        let queue = try DatabaseQueue(path: database.path, configuration: .searchWords)
        let (size, index, other) = try queue.read { db in
            let page = "SELECT rootpage FROM sqlite_schema WHERE"
            return (
                try #require(try Int.fetchOne(db, sql: "PRAGMA page_size")),
                try #require(
                    try Int.fetchOne(
                        db, sql: "\(page) type = 'index' AND tbl_name = 'items' AND sql IS NULL")),
                try #require(try Int.fetchOne(db, sql: "\(page) name = 'item_colors'"))
            )
        }
        try queue.close()
        var bytes = try Data(contentsOf: database)
        let entry = try #require(
            bytes.range(
                of: Data(id.rawValue.utf8), in: (index - 1) * size..<index * size))
        bytes[entry.lowerBound + 10] ^= 1
        bytes.replaceSubrange(
            (other - 1) * size..<other * size, with: Data(repeating: 0xAA, count: size))
        try bytes.write(to: database)
    }

    /// There is no sweep: a file no activity being removed names is left alone, whatever it is.
    @Test func filesNoRemovedActivityNamesAreLeftAlone() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let undone = try await save(store, dir, seed: 1)
        try await store.undo(undone.add)
        let month = undone.original.deletingLastPathComponent()
        let stranger = month.appending(path: "poster--\(ItemID.generate().rawValue).png")
        let own = month.appending(path: "my notes.txt")
        for url in [stranger, own] { try Data("keep".utf8).write(to: url) }
        clock.advance(31 * day)
        try store.expire()
        #expect(there(undone) == false)
        #expect([stranger, own].allSatisfy { files.fileExists(atPath: $0.path) })
    }

    /// A journal whose picture names another one's file: that file stays, whether the other is in
    /// the library or undone and still redoable.
    @Test(arguments: [true, false])
    func aJournalNamingAnotherItemsFileDoesNotTakeIt(inTheLibrary: Bool) async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let forged = try await save(store, dir, seed: 1)
        let undo = try #require(try await store.undo(forged.add))
        clock.advance(10 * day)
        let other = try await save(store, dir, seed: 2)
        if !inTheLibrary { try await store.undo(other.add) }
        // As the journal writes a path: every slash escaped.
        let path = { (url: URL) in url.pathComponents.suffix(4).joined(separator: "\\/") }
        let (from, to) = (path(forged.original), path(other.original))
        try await store.pool.write { db in
            for id in [forged.add, undo] {
                try db.execute(
                    sql: """
                        UPDATE activity SET forward = replace(forward, ?1, ?2),
                            inverse = replace(inverse, ?1, ?2)
                        WHERE id = ?3 AND instr(forward || inverse, ?1) > 0
                        """, arguments: [from, to, id.rawValue])
                #expect(db.changesCount == 1)
            }
        }
        clock.advance(21 * day)
        try store.expire()
        #expect(there(other) == true)
        #expect(files.fileExists(atPath: forged.original.path), "no journal names it now")
    }

    /// A journal that cannot be read names nothing, and stops neither the pass nor the library.
    @Test func aDamagedJournalRemovesNothing() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let broken = try await save(store, dir, seed: 1)
        let undo = try #require(try await store.undo(broken.add))
        try await store.pool.write { db in
            for id in [broken.add, undo] {
                try db.execute(
                    sql: "UPDATE activity SET forward = '[{', inverse = 'x' WHERE id = ?",
                    arguments: [id.rawValue])
            }
        }
        clock.advance(31 * day)
        let reopened = try await reopen(store, dir, clock)
        // The first day after so many without a change deletes nothing.
        clock.advance(day)
        _ = try await reopened.runThirtyDayRules()
        #expect(there(broken) == true)
        #expect(try await reopened.activity().isEmpty)
        try await reopened.close()
    }
}
