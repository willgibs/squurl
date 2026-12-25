import Foundation
import GRDB
import Testing

@testable import SquurlStore

/// How soon the look through a library ends when it is told to.
@Suite struct LookPatienceTests {
    /// Few and large rows are many pages and few steps. Each page can take long to come from a slow disk.
    @Test func aLookOverFewAndLargeRowsEndsToo() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let client = store.appClientID.rawValue
        try await store.pool.write { db in
            let words = String(repeating: "x", count: 3_500)
            for n in 0..<600 {
                try db.execute(
                    sql: """
                        INSERT INTO activity (id, batch_id, client_id, kind, at, forward, inverse, rev)
                        VALUES (?, ?, ?, 'items.update', 0, ?, '', 0)
                        """, arguments: ["act_\(n)", "bat_\(n)", client, words])
            }
        }
        let error = try await store.pool.unsafeRead { db in
            #expect(throws: DatabaseError.self) {
                try Patience({ false }, isOver: { true }).during(db) { try LibraryStore.check(db) }
            }
        }
        #expect(error?.resultCode == .SQLITE_INTERRUPT)
        try await store.close()
    }
}
