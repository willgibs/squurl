import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// Regression tests for defects found in review.
@Suite struct ReviewTests {
    /// A deleted item's `rid` can be reused by a later insert, so a redo that reinserted the
    /// old `rid` failed on the primary key and could never be applied.
    @Test func redoSurvivesRowidReuse() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        _ = try await store.addItem(fromFile: try dir.png("a.png", seed: 1))
        let second = try await store.addItem(fromFile: try dir.png("b.png", seed: 2)).itemID
        let add = try #require(try await store.activity().first { $0.kind == "items.add" })
        let removal = try #require(try await store.undo(add.id))
        #expect(try await store.items([second]).isEmpty)
        // Takes the rowid the removed item had.
        _ = try await store.addItem(fromFile: try dir.png("c.png", seed: 3))
        try await store.undo(removal)
        #expect(try await store.items([second]).count == 1)
        #expect(try await store.queryLayout(ItemFilter(text: "b")).total == 1)
    }

    /// Redoing an add after the same file was added again hits the unique hash. That is a
    /// conflict the client can show, not a raw SQLite error.
    @Test func redoOverAUniqueClashIsAConflict() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let file = try dir.png("a.png", seed: 1)
        _ = try await store.addItem(fromFile: file)
        let add = try #require(try await store.activity().first)
        let removal = try #require(try await store.undo(add.id))
        guard case .added = try await store.addItem(fromFile: file) else {
            Issue.record("expected a fresh add")
            return
        }
        await #expect(throws: StoreError.undoConflict("items row clashes with a newer row")) {
            try await store.undo(removal)
        }
        #expect(try await store.queryLayout().total == 1)
    }

    /// A package whose database went missing (moved, eaten by a sync client) must not open as
    /// an empty library that then writes over the user's history.
    @Test func refusesToOpenWhenTheDatabaseIsMissing() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        _ = try await store.addItem(fromFile: try dir.png("a.png"))
        let snapshot = try store.snapshot()
        try store.close()
        let database = store.package.databaseURL
        for suffix in ["", "-wal", "-shm"] {
            try? FileManager.default.removeItem(at: URL(filePath: database.path + suffix))
        }
        #expect(throws: StoreError.self) {
            try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        }
        #expect(!FileManager.default.fileExists(atPath: database.path))
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: snapshot, now: clock.now)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await restored.queryLayout().total == 1)
        try restored.close()
    }

    /// A damaged database is reported as an integrity failure (so the app offers a restore),
    /// and the restore itself must work even though the damaged file cannot be snapshotted.
    @Test func restoresOverACorruptDatabase() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        _ = try await store.addItem(fromFile: try dir.png("a.png"))
        let snapshot = try store.snapshot()
        try store.close()
        let database = store.package.databaseURL
        try Data(repeating: 0x5A, count: 64 * 1024).write(to: database)
        // GRDB keeps the WAL after close; drop it so the damage is not masked.
        for suffix in ["-wal", "-shm"] {
            try? FileManager.default.removeItem(at: URL(filePath: database.path + suffix))
        }
        #expect(throws: StoreError.integrityCheckFailed(["file is not a database"])) {
            try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        }
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: snapshot, now: clock.now)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await restored.queryLayout().total == 1)
        // The damaged file is kept beside the snapshots, not thrown away.
        let kept = try FileManager.default.contentsOfDirectory(
            atPath: store.package.snapshotsURL.path)
        #expect(kept.contains { $0.contains("prerestore") })
        try restored.close()
    }
}
