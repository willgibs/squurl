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
}
