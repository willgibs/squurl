import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// A move that was undone gives its room back after a day, unless a copy of the database still
/// shows what it brought.
@Suite struct UndoneMoveTests {
    private let day: TimeInterval = 86_400

    private func moved(_ store: LibraryStore, _ dir: TempDir, _ clock: TestClock) async throws -> (
        batch: BatchID, file: URL
    ) {
        let folder = dir.url.appending(path: "Given/Posters", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("a picture".utf8).write(to: folder.appending(path: "a.png"))
        let real = try #require(LibraryStore.realPath(folder.path))
        let picture = URL(fileURLWithPath: real).appending(path: "a.png")
        let note = MoveNote(
            id: "mov_1", batch: .generate(), client: store.appClientID, clientKind: "app",
            clientName: "Squurl", paths: [folder.path], into: nil, startedAt: clock.now.millis,
            move: "{}")
        let place = MovePlace(steps: [.init(name: "Posters", rank: 0)])
        let part = try await store.bringIn(
            [
                MovedFile(url: picture, date: nil, addedAt: clock.now, places: [place])
            ], of: note, noted: { _, _ in nil })
        guard case .added(let id)? = part.outcomes.first else { throw CancellationError() }
        return (note.batch, try #require(try await store.originalFileURL(for: id)))
    }

    @Test func aDayAfterItsUndoTheFilesGo() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        let move = try await moved(store, dir, clock)
        clock.advance(600)
        try await store.undo(batch: move.batch)
        clock.advance(day - 60)
        #expect(try await store.giveBackUndoneMoves() == 0)
        #expect(FileManager.default.fileExists(atPath: move.file.path), "it can still be redone")
        clock.advance(120)
        #expect(try await store.giveBackUndoneMoves() == 1)
        #expect(!FileManager.default.fileExists(atPath: move.file.path))
        #expect(
            FileManager.default.fileExists(
                atPath: dir.url.appending(path: "Given/Posters/a.png").path))
    }

    /// Which files nothing names any more is for a whole database to say. A move that is taken back
    /// goes on by itself as the library opens, and asks for this at its end.
    @Test func nothingGoesBeforeTheLibraryWasLookedThrough() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        var store = try makeStore(dir, clock: clock)
        let move = try await moved(store, dir, clock)
        try await store.undo(batch: move.batch)
        try await store.close()
        clock.advance(2 * day)
        store = try LookTests.opened(dir, clock)
        #expect(!store.isLookedThrough)
        #expect(try await store.giveBackUndoneMoves() == 0)
        #expect(FileManager.default.fileExists(atPath: move.file.path))
        #expect(store.lookThrough() == .passed)
        #expect(try await store.giveBackUndoneMoves() == 1)
        #expect(!FileManager.default.fileExists(atPath: move.file.path))
        try await store.close()
    }

    @Test func aMoveThatWasRedoneKeepsItsFiles() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        let move = try await moved(store, dir, clock)
        let undos = try await store.undo(batch: move.batch)
        try await store.undo(try #require(undos.first))
        clock.advance(3 * day)
        #expect(try await store.giveBackUndoneMoves() == 0)
        #expect(FileManager.default.fileExists(atPath: move.file.path))
    }

    @Test func aCopyMadeInBetweenKeepsTheFiles() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        let move = try await moved(store, dir, clock)
        clock.advance(600)
        try store.snapshotIfDue(at: clock.now)
        clock.advance(600)
        try await store.undo(batch: move.batch)
        clock.advance(2 * day)
        #expect(try await store.giveBackUndoneMoves() == 0)
        #expect(FileManager.default.fileExists(atPath: move.file.path))
    }

    /// Undone, done again, and undone once more by undoing what did it again, as Command-Z does.
    private func undoneAgain(
        _ store: LibraryStore, _ batch: BatchID, _ clock: TestClock, after: TimeInterval
    ) async throws -> ActivityID {
        let undo = try #require(try await store.undo(batch: batch).first)
        clock.advance(600)
        let redo = try #require(try await store.undo(undo))
        clock.advance(after)
        return try #require(try await store.undo(redo))
    }

    @Test func theDayBeginsWithItsLastUndo() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        let move = try await moved(store, dir, clock)
        let last = try await undoneAgain(store, move.batch, clock, after: 2 * day)
        clock.advance(day - 60)
        #expect(try await store.giveBackUndoneMoves() == 0)
        #expect(FileManager.default.fileExists(atPath: move.file.path), "it can still be redone")
        try await store.undo(last)
        #expect(try await store.counts().library == 1)
        let once = try #require(
            try await store.activity(limit: 1).first { $0.undoes == last }
        ).id
        try await store.undo(once)
        clock.advance(day + 60)
        #expect(try await store.giveBackUndoneMoves() == 1)
        #expect(!FileManager.default.fileExists(atPath: move.file.path))
        // Nor can any of them bring it back without its file.
        for one in try await store.activity(limit: 100) where one.undoneBy == nil {
            await #expect(throws: StoreError.self) { try await store.undo(one.id) }
        }
        #expect(try await store.counts().library == 0)
    }

    @Test func aCopyMadeWhileItWasDoneAgainKeepsTheFiles() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        let move = try await moved(store, dir, clock)
        let undo = try #require(try await store.undo(batch: move.batch).first)
        clock.advance(600)
        let redo = try #require(try await store.undo(undo))
        clock.advance(3600)
        try store.snapshotIfDue(at: clock.now)
        clock.advance(3600)
        try await store.undo(redo)
        clock.advance(2 * day)
        #expect(try await store.giveBackUndoneMoves() == 0)
        #expect(FileManager.default.fileExists(atPath: move.file.path))
    }

    /// A copy gets its name once it is whole and checked, which takes seconds: one that is being made
    /// of the library as it was before the undo is waited for.
    @Test func aCopyThatIsBeingMadeKeepsTheFiles() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        let move = try await moved(store, dir, clock)
        clock.advance(3600)
        let (isWritten, wrote) = AsyncStream.makeStream(of: Void.self)
        let isGone = DispatchSemaphore(value: 0)
        store.copies.willCheck.withLock {
            $0 = {
                wrote.finish()
                _ = isGone.wait(timeout: .now() + 60)
            }
        }
        let copying = Task.detached { try store.snapshot() }
        for await _ in isWritten {}
        // As a large one goes, which gives its room back at once.
        let context = MutationContext(client: store.appClientID)
        let look = try await store.lookThroughMove(move.batch, force: false)
        var note = MoveNote(
            id: "mov_1", batch: move.batch, client: store.appClientID, clientKind: "app",
            clientName: "Squurl", paths: [], into: nil, startedAt: 0, move: "{}")
        note.state = .goingBack
        note.back = .init(context, force: false, total: look.items)
        note = try await store.beginTakingBack(note, look).note
        _ = try await store.takeBack(look.parts[0], of: note, isLast: true)
        #expect(try await store.counts().library == 0)
        let giving = Task { try await store.giveBackUndoneMoves() }
        try await Task.sleep(for: .milliseconds(200))
        isGone.signal()
        let copy = try await copying.value
        #expect(try await giving.value == 0)
        #expect(try store.snapshots().map(\.url.lastPathComponent) == [copy.url.lastPathComponent])
        #expect(FileManager.default.fileExists(atPath: move.file.path))
    }

    /// Edited outside Squurl, its original is somebody's work, and nowhere else.
    @Test func aPictureThatWasEditedSinceIsAChange() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        let move = try await moved(store, dir, clock)
        let id = try #require(try await store.queryLayout(ItemFilter(), limit: 1).rows.first).id
        try Data("a picture, and a circle on it".utf8).write(to: move.file)
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        await #expect(throws: StoreError.self) { try await store.undo(batch: move.batch) }
        await #expect(throws: StoreError.self) {
            _ = try await store.lookThroughMove(move.batch, force: true)
        }
        #expect(FileManager.default.fileExists(atPath: move.file.path))
        // As it was: nothing of anybody's is in it.
        try Data("a picture".utf8).write(to: move.file)
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        try await store.undo(batch: move.batch)
        #expect(try await store.counts().library == 0)
    }

    /// The library is put back to a day on which the move was undone, though it had been done again
    /// since: the copy made of what that replaced still shows its pictures, and can be put back too.
    @Test func whatARestoreReplacedKeepsTheFiles() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        var store = try makeStore(dir, clock: clock)
        let move = try await moved(store, dir, clock)
        clock.advance(3600)
        let undos = try await store.undo(batch: move.batch)
        clock.advance(3600)
        try store.snapshotIfDue(at: clock.now)
        let copy = try #require(try store.snapshots().first)
        clock.advance(3600)
        try await store.undo(try #require(undos.first))
        clock.advance(3600)
        try await store.close()
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now)
        store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await store.counts().library == 0)
        clock.advance(2 * day)
        #expect(try await store.giveBackUndoneMoves() == 0)
        #expect(FileManager.default.fileExists(atPath: move.file.path))
    }
}
