import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// The scratch table of `items.matches` (`temp.item_match`, one for each reader connection) is
/// empty after every call, also after one that failed part-way.
@Suite struct ItemMatchTableTests {
    @Test func aCallThatFailsPartWayLeavesTheTableEmpty() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        var ids: [ItemID] = []
        for seed: UInt8 in [1, 2] {
            guard
                case .added(let id) = try await store.addItem(
                    fromFile: dir.png("p\(seed).png", seed: seed))
            else { throw StoreError.unknownTable("no add") }
            ids.append(id)
        }
        // Calls follow one another, so each read takes the same reader connection.
        let rows = {
            try await store.pool.read { db in
                try Int.fetchOne(db, sql: "SELECT count(*) FROM temp.item_match")
            }
        }
        #expect(try await store.textMatches("p1", ids: ids).count == 2)
        #expect(try await rows() == 0)
        // A row already where the second item's file name goes (1 * 9 columns + 3): the next
        // call fails part-way, after the first item's rows went in.
        try await store.pool.read { db in
            try db.execute(sql: "INSERT INTO temp.item_match (rowid, text) VALUES (12, 'p')")
        }
        await #expect(throws: DatabaseError.self) {
            try await store.textMatches("p1", ids: ids)
        }
        #expect(try await rows() == 0)
        #expect(try await store.textMatches("p1", ids: ids).count == 2)
    }
}
