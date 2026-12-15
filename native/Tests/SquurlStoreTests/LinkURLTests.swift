import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// A link keeps its own address (`items.url`) apart from where it was found (`source_url`).
@Suite struct LinkURLTests {
    @Test func aLinkAddedWithItsPageKeepsBothAddresses() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let page = ItemDetails(sourceURL: "https://example.com/gallery")
        let (outcomes, _) = try await store.addItems([
            NewItem(.url("https://example.com/shot"), details: page),
            NewItem(.url("https://example.com/alone")),
            NewItem(.note("not a link")),
        ])
        let ids = outcomes.compactMap { outcome -> ItemID? in
            if case .added(let id) = outcome { id } else { nil }
        }
        #expect(ids.count == 3)
        let records = try await store.items(ids)
        #expect(
            records.map(\.url) == ["https://example.com/shot", "https://example.com/alone", nil])
        #expect(
            records.map(\.sourceURL) == [
                "https://example.com/gallery", "https://example.com/alone", nil,
            ])
        try await store.close()
    }

    /// v6_link_url, on a library file left at v5_bus: every link gets its address from what the
    /// store held. The duplicate key always has it; without one, only source_url is left.
    @Test func migrationRecoversTheAddressOfExistingLinks() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v5_bus")
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items
                        (id, kind, source_url, content_key, sha256, width, height,
                         added_at, updated_at, rev)
                    VALUES
                    ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A', 'url', 'https://example.com/page',
                     'url:https://example.com/shot', NULL, 1, 1, 0, 0, 1),
                    ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4B', 'url', 'https://example.com/alone',
                     'url:https://example.com/alone', NULL, 1, 1, 0, 0, 1),
                    ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4C', 'post', 'https://example.com/post',
                     NULL, NULL, 1, 1, 0, 0, 1),
                    ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4D', 'url', NULL, NULL, NULL, 1, 1, 0, 0, 1),
                    ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E', 'image', 'https://example.com/found',
                     NULL, 'abc', 1, 1, 0, 0, 1);
                    """)
        }
        try Schema.migrator().migrate(queue)
        let urls = try queue.read { db in
            try Row.fetchAll(db, sql: "SELECT url FROM items ORDER BY id").map {
                $0["url"] as String?
            }
        }
        #expect(
            urls == [
                "https://example.com/shot", "https://example.com/alone", "https://example.com/post",
                nil, nil,
            ])

        // The search index holds the address of every link it already had, and of new ones.
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items
                        (id, kind, url, source_url, content_key, width, height,
                         added_at, updated_at, rev)
                    VALUES ('itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F', 'url', 'https://example.com/fresh',
                        'https://example.com/page', 'url:https://example.com/fresh', 1, 1, 0, 0, 1)
                    """)
        }
        let found = try queue.read { db in
            try ["shot", "fresh", "post"].map { word in
                try String.fetchAll(
                    db,
                    sql: """
                        SELECT id FROM items WHERE rid IN
                            (SELECT rowid FROM item_search WHERE item_search MATCH ?)
                        """, arguments: ["\"\(word)\"*"])
            }
        }
        #expect(
            found == [
                ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"], ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F"],
                ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4C"],
            ])

        // A row put back from a journal written before the column (no url) reads its address
        // from the duplicate key.
        let restored = try queue.write { db in
            try db.execute(
                sql: "UPDATE items SET url = NULL WHERE id = 'itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A'")
            return try Row.fetchOne(
                db, sql: "SELECT * FROM items WHERE id = 'itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A'")
        }
        #expect(LibraryStore.itemRecord(try #require(restored)).url == "https://example.com/shot")
    }
}
