import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// Hardening decisions taken after the first review.
@Suite struct HardeningTests {
    /// Only one store may have a library open; restore needs it closed.
    @Test func aLibraryIsOpenedExclusively() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let snapshot = try store.snapshot()
        #expect(throws: StoreError.libraryLocked) {
            try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        }
        #expect(throws: StoreError.libraryLocked) {
            try LibraryStore.restore(libraryAt: dir.libraryURL, from: snapshot, now: clock.now)
        }
        try store.close()
        let again = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        try again.close()
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: snapshot, now: clock.now)
        try LibraryStore.open(at: dir.libraryURL, options: clock.options).close()
    }

    /// A restore rewinds the change feed, so cursors from before it must be refused.
    @Test func restoreExpiresFeedCursors() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        _ = try await store.addItem(fromFile: try dir.png("a.png", seed: 1))
        let snapshot = try store.snapshot()
        _ = try await store.addItem(fromFile: try dir.png("b.png", seed: 2))
        let before = try await store.changes().cursor
        #expect(try await store.changes(after: before).changes.isEmpty)
        let token = before.token
        #expect(FeedCursor(token: token) == before)
        try store.close()

        try LibraryStore.restore(libraryAt: dir.libraryURL, from: snapshot, now: clock.now)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        await #expect(throws: StoreError.cursorExpired) {
            try await restored.changes(after: before)
        }
        let fresh = try await restored.changes()
        #expect(fresh.cursor.epoch != before.epoch)
        #expect(try await restored.changes(after: fresh.cursor).changes.isEmpty)
        #expect(try await restored.feedCursor() == fresh.cursor)
        try restored.close()
    }
}
