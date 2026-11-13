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
}
