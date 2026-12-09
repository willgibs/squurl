import Foundation
import GRDB
import Testing

@testable import SquurlStore

/// v13_who_and_twins on a library made before it (contract 0.16.0).
@Suite struct WhoAndTwinsMigrationTests {
    @Test("an item trashed before this version has no trashedBy")
    func olderTrashKeepsNoTrasher() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v12_activity_reads")
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items (id, kind, added_at, updated_at, trashed_at, rev)
                    VALUES ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'note', 1, 2, 2, 1)
                    """)
        }
        try Schema.migrator().migrate(queue)
        let (items, activity, row) = try queue.read { db in
            (
                try db.columns(in: "items").map(\.name), try db.columns(in: "activity").map(\.name),
                try Row.fetchOne(db, sql: "SELECT * FROM items")
            )
        }
        #expect(Set(["trashed_by", "trashed_by_name", "trashed_by_kind"]).isSubset(of: items))
        #expect(Set(["undoes_command", "undoes_summary"]).isSubset(of: activity))
        let record = LibraryStore.itemRecord(try #require(row))
        #expect(record.trashedAt != nil && record.trashedBy == nil)
    }
}
