import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// v11_activity_record: an activity keeps who wrote it and what it touched.
@Suite struct ActivityRecordTests {
    /// A library made before v11_activity_record gains the three columns, and its activity reads
    /// back as it was: no kind, no stored name (the core looks it up) and nothing touched.
    @Test func anOldLibraryIsMigrated() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v10_trash")
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO activity (id, batch_id, client_id, kind, summary, at, forward,
                        inverse, rev)
                    VALUES ('act_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E',
                            'cli_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'items.trash', 'Old', 0, '[]', '[]',
                            1)
                    """)
        }
        try Schema.migrator().migrate(queue)
        try queue.read { db in
            let columns = try db.columns(in: "activity").map(\.name)
            #expect(["client_kind", "client_name", "touched"].allSatisfy(columns.contains))
            let rows = try Row.fetchAll(db, sql: "SELECT * FROM activity")
            #expect(rows.count == 1)
            let old = try #require(rows.first.map(LibraryStore.activityRecord))
            #expect(old.clientKind == nil && old.clientName == nil && old.touched == nil)
            #expect(old.kind == "items.trash" && old.summary == "Old")
        }
    }
}
