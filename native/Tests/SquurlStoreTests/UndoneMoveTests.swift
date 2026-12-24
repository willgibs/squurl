import Foundation
import GRDB
import SquurlModels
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
                MovedFile(url: picture, date: nil, addedAt: clock.now, place: place)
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
