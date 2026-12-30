import Foundation
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

@Suite struct ReorderTests {
    @Test func reorderIsOneActivityAndOneUndo() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let a = try await store.createCollection(named: "A")
        let b = try await store.createCollection(named: "B")
        let c = try await store.createCollection(named: "C")
        let child = try await store.createCollection(named: "Inside", parent: a)
        let names = { try await store.collections().filter { $0.parentID == nil }.map(\.name) }

        let activity = try #require(try await store.reorderCollections(under: nil, [c, a, b]))
        #expect(try await names() == ["C", "A", "B"])
        #expect(try await store.reorderCollections(under: nil, [c, a, b]) == nil)
        #expect(try await store.reorderCollections(under: a, [child]) == nil)

        // Not exactly the level: missing, extra, a child, or a duplicate.
        for ids in [[c, a], [c, a, b, child], [c, a, a, b]] {
            await #expect(throws: StoreError.self) {
                try await store.reorderCollections(under: nil, ids)
            }
        }
        await #expect(throws: StoreError.self) {
            try await store.reorderCollections(under: .generate(), [child])
        }
        #expect(try await names() == ["C", "A", "B"])

        _ = try await store.undo(activity)
        #expect(try await names() == ["A", "B", "C"])
    }
}
