import Foundation
import GRDB
import Testing

@testable import SquurlStore

@Suite struct SourceSearchTests {
    private func ids(_ queue: DatabaseQueue, matching query: String) throws -> [String] {
        try queue.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items WHERE rid IN
                        (SELECT rowid FROM item_search WHERE item_search MATCH ?)
                    ORDER BY id
                    """, arguments: [query])
        }
    }

    /// v7_source_search, on a library file left at v6_link_url: rows saved from a page are found
    /// by its address afterwards, new and changed rows too, and the rest is untouched.
    @Test func migrationIndexesTheSourceAddressOfExistingRows() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v6_link_url")
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items
                        (id, kind, title, source_url, source_title, sha256, width, height,
                         added_at, updated_at, rev)
                    VALUES
                    ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A', 'image', 'Poster',
                     'https://gallery.example.org/work/brutalist', 'Gallery', 'abc', 1, 1, 0, 0, 1),
                    ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4B', 'image', 'Other',
                     NULL, NULL, 'def', 1, 1, 0, 0, 1)
                    """)
        }
        #expect(try ids(queue, matching: "\"brutalist\"*").isEmpty)
        try Schema.migrator().migrate(queue)
        #expect(try ids(queue, matching: "\"brutalist\"*") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"])
        #expect(
            try ids(queue, matching: "\"gallery\" \"example\" \"org\"")
                == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"])
        #expect(try ids(queue, matching: "other") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4B"])

        try queue.write { db in
            try db.execute(
                sql: """
                    UPDATE items SET source_url = 'https://archive.example.net/swiss'
                    WHERE id = 'itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A'
                    """)
        }
        #expect(try ids(queue, matching: "\"brutalist\"*").isEmpty)
        #expect(try ids(queue, matching: "\"swiss\"*") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"])
        #expect(try ids(queue, matching: "gallery") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"])
    }
}
