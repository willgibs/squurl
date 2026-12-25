import Foundation
import GRDB
import Testing

@testable import SquurlStore

/// v8_tag_search: the search index carries each item's tag names, kept in step by triggers.
@Suite struct TagSearchTests {
    private func ids(_ db: Database, matching text: String) throws -> [String] {
        try String.fetchAll(
            db,
            sql: """
                SELECT id FROM items WHERE rid IN
                    (SELECT rowid FROM item_search WHERE item_search MATCH ?)
                ORDER BY id
                """, arguments: [LibraryStore.ftsQuery(text) ?? "\"\""])
    }

    private let a = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"
    private let b = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4B"

    /// On a library file left at v7_source_search: tagged rows are found by their tags'
    /// names afterwards, and tagging, untagging, renaming and deleting change that at once.
    @Test func migrationIndexesTheTagsOfExistingRows() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "old.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue, upTo: "v7_source_search")
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items
                        (id, kind, title, source_url, sha256, width, height, added_at,
                         updated_at, rev)
                    VALUES ('\(a)', 'image', 'Poster', 'https://example.org/riso', 'abc', 1, 1,
                            0, 0, 1),
                           ('\(b)', 'image', 'Other', NULL, 'def', 1, 1, 0, 0, 1);
                    INSERT INTO tags (id, name, created_at, rev)
                    VALUES ('tag_1', 'Mid Century', 0, 1), ('tag_2', 'zine', 0, 1);
                    INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    VALUES ('\(a)', 'tag_1', 'user', 0, 1);
                    INSERT INTO item_text (item_id, source, text, updated_at, rev)
                    VALUES ('\(b)', 'ocr', 'Bauhaus', 0, 1);
                    """)
        }
        #expect(try queue.read { db in try ids(db, matching: "century") }.isEmpty)
        try Schema.migrator().migrate(queue)
        try queue.write { db in
            #expect(try ids(db, matching: "century mid") == [a])
            #expect(try ids(db, matching: "poster riso") == [a])
            #expect(try ids(db, matching: "bauhaus") == [b])
            try db.execute(
                sql:
                    "INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev) VALUES (?, 'tag_2', 'user', 0, 1)",
                arguments: [b])
            #expect(try ids(db, matching: "zine") == [b])
            try db.execute(sql: "UPDATE tags SET name = 'Modernist' WHERE id = 'tag_1'")
            #expect(try ids(db, matching: "century").isEmpty)
            #expect(try ids(db, matching: "modern poster") == [a])
            try db.execute(sql: "DELETE FROM item_tags WHERE item_id = ?", arguments: [a])
            #expect(try ids(db, matching: "modernist").isEmpty)
            try db.execute(sql: "DELETE FROM tags WHERE id = 'tag_2'")
            #expect(try ids(db, matching: "zine").isEmpty)
            #expect(try ids(db, matching: "other bauhaus") == [b])
            try db.execute(
                sql: "UPDATE item_text SET text = 'Ulm' WHERE item_id = ?", arguments: [b])
            #expect(try ids(db, matching: "ulm") == [b])
            try db.execute(sql: "DELETE FROM items WHERE id = ?", arguments: [a])
            #expect(try Int.fetchOne(db, sql: "SELECT count(*) FROM item_search") == 1)
        }
    }

    @Test func queryWordsAreTheIndexsWords() {
        // Words are folded as the index folds them; marks of the five scripts go.
        #expect(LibraryStore.ftsQuery("don't Cafe\u{301}") == "\"don\"* AND \"t\"* AND \"cafe\"*")
        #expect(LibraryStore.ftsQuery("a\u{305}b ≈ π") == "\"ab\"* AND \"π\"*")
        #expect(
            LibraryStore.ftsQuery("title:x OR \"y\"*")
                == "\"title\"* AND \"x\"* AND \"or\"* AND \"y\"*")
        #expect(LibraryStore.ftsQuery("?!. \u{3000}") == nil)
        // Characters typed together are one phrase, its last word a prefix.
        #expect(
            LibraryStore.ftsQuery("東京、大阪 Tokyo東京2026")
                == "\"東 京\"* AND \"大 阪\"* AND \"tokyo 東 京 2026\"*")
        #expect(LibraryStore.ftsQuery("ＷＥＢ ｶﾞｲﾄﾞ") == "\"web\"* AND \"ガ イ ド\"*")
        // The plural and the singular of a word beside it, of the last word where several are typed
        // together. What begins with the word is found by the prefix already.
        #expect(
            LibraryStore.ftsQuery("flower berry") == "\"flower\"* AND (\"berry\"* OR \"berries\")")
        #expect(LibraryStore.ftsQuery("Flowers") == "(\"flowers\"* OR \"flower\")")
        #expect(
            LibraryStore.ftsQuery("t-shirts 東京posters")
                == "\"t\"* AND (\"shirts\"* OR \"shirt\") AND (\"東 京 posters\"* OR \"東 京 poster\")")
        #expect(
            LibraryStore.ftsQuery("women news glass")
                == "(\"women\"* OR \"woman\") AND \"news\"* AND \"glass\"*")
        #expect(LibraryStore.ftsQuery("서우") == "\"\u{1109}\u{1165}\u{110B}\u{116E}\"*")
        // Query syntax never survives: every character is part of a word or a separator.
        #expect(
            LibraryStore.ftsQuery("(a) ^b -c +d NEAR(e, 2) f AND g NOT h note:i\u{0}j\nk*")
                == "\"a\"* AND \"b\"* AND \"c\"* AND \"d\"* AND \"near\"* AND \"e\"* AND \"2\"* AND \"f\"* AND \"and\"* AND \"g\"* AND \"not\"* AND \"h\"* AND \"note\"* AND \"i\"* AND \"j\"* AND \"k\"*"
        )
        #expect(LibraryStore.ftsQuery("\"\"*:") == nil)
        // The longest text a filter takes, 500 characters: every word is kept, repeats once.
        let long = String(repeating: "a ", count: 249) + "b"
        #expect(LibraryStore.ftsQuery(long) == "\"a\"* AND \"b\"*")
        let han = String(repeating: "東", count: 500)
        #expect(LibraryStore.ftsQuery(han)?.split(separator: " ").count == 500)
        // The index reads a query's own words back as the same words.
        for text in ["Tokyo東京2026", "ภาษาไทย", "ខ្មែរ", "أَحْمَد", "서울", "Ǣsir ǿ ΚΑΦΕΣ"] {
            let words = SearchWords.words(text).map(\.text)
            #expect(SearchWords.words(words.joined(separator: " ")).map(\.text) == words)
        }
    }

    /// 50,000 items with two tags each: a search reads the index, not every item, and stays
    /// quick; renaming a tag held by 5,000 items re-indexes only those.
    private func schema(_ db: Database) throws -> [String] {
        try String.fetchAll(
            db,
            sql: """
                SELECT type || ' ' || name || ' ' || tbl_name || ' ' || ifnull(sql, '')
                FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'grdb_migrations'
                ORDER BY type, name
                """)
    }

    /// A library left at v7 with no tags, one whose v8 fails halfway, and one of 50,000 items:
    /// each ends with the schema a new library gets, and a failed v8 leaves v7 as it was.
    @Test func migrationOfOldLibraries() throws {
        let dir = try TempDir()
        let fresh = try DatabaseQueue(
            path: dir.url.appending(path: "new.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(fresh)
        let newSchema = try fresh.read(schema)

        let untagged = try DatabaseQueue(
            path: dir.url.appending(path: "untagged.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(untagged, upTo: "v7_source_search")
        try untagged.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items (id, kind, title, sha256, width, height, added_at, updated_at, rev)
                    VALUES ('\(a)', 'image', 'Poster', 'abc', 1, 1, 0, 0, 1)
                    """)
        }
        try Schema.migrator().migrate(untagged)
        #expect(try untagged.read(schema) == newSchema)
        #expect(try untagged.read { db in try ids(db, matching: "poster") } == [a])

        let broken = try DatabaseQueue(
            path: dir.url.appending(path: "broken.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(broken, upTo: "v7_source_search")
        try broken.write { db in
            try db.execute(
                sql: """
                    INSERT INTO items (id, kind, title, sha256, width, height, added_at, updated_at, rev)
                    VALUES ('\(a)', 'image', 'Poster', 'abc', 1, 1, 0, 0, 1);
                    CREATE TRIGGER item_tags_insert AFTER INSERT ON item_tags BEGIN SELECT 1; END;
                    """)
        }
        let before = try broken.read(schema)
        #expect(throws: (any Error).self) { try Schema.migrator().migrate(broken) }
        #expect(try broken.read(schema) == before)
        #expect(
            try broken.read { db in try Schema.migrator().appliedIdentifiers(db) }
                .contains("v8_tag_search") == false)
        #expect(try broken.read { db in try ids(db, matching: "poster") } == [a])
        try broken.write { db in try db.execute(sql: "DROP TRIGGER item_tags_insert") }
        try Schema.migrator().migrate(broken)
        #expect(try broken.read(schema) == newSchema)

        let big = try DatabaseQueue(
            path: dir.url.appending(path: "big.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(big, upTo: "v7_source_search")
        try big.write { db in
            try db.execute(
                sql: """
                    WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 49999)
                    INSERT INTO items (id, kind, title, sha256, width, height, added_at,
                                       updated_at, rev)
                    SELECT printf('itm_%026d', i), 'image', 'Sample ' || i, printf('%064d', i),
                           1, 1, i, i, 1 FROM n;
                    WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 19)
                    INSERT INTO tags (id, name, created_at, rev)
                    SELECT 'tag_' || i, 'kind' || i, 0, 1 FROM n;
                    INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    SELECT id, 'tag_' || (rid % 10), 'user', 0, 1 FROM items;
                    INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    SELECT id, 'tag_' || (10 + rid % 10), 'user', 0, 1 FROM items;
                    """)
        }
        let took = try ContinuousClock().measure { try Schema.migrator().migrate(big) }
        #expect(try big.read(schema) == newSchema)
        let tagged = try big.read { db in
            try Int.fetchOne(
                db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH 'kind3'")
        }
        #expect(tagged == 5000)
        print("v8_tag_search migration of 50,000 items with two tags each: \(took)")
        #expect(took < .seconds(60))
    }

    @Test func fiftyThousandItems() throws {
        let dir = try TempDir()
        let queue = try DatabaseQueue(
            path: dir.url.appending(path: "big.db").path, configuration: .searchWords)
        try Schema.migrator().migrate(queue)
        let clock = ContinuousClock()
        let fill = try clock.measure {
            try queue.write { db in
                try db.execute(
                    sql: """
                        WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 49999)
                        INSERT INTO items (id, kind, title, sha256, width, height, added_at,
                                           updated_at, rev)
                        SELECT printf('itm_%026d', i), 'image', 'Sample ' || i, printf('%064d', i),
                               1, 1, i, i, 1 FROM n;
                        WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 19)
                        INSERT INTO tags (id, name, created_at, rev)
                        SELECT 'tag_' || i, 'kind' || i, 0, 1 FROM n;
                        INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                        SELECT id, 'tag_' || (rid % 10), 'user', 0, 1 FROM items;
                        INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                        SELECT id, 'tag_' || (10 + rid % 10), 'user', 0, 1 FROM items;
                        """)
            }
        }
        let sql = """
            SELECT id FROM items WHERE rid IN
                (SELECT rowid FROM item_search WHERE item_search MATCH ?)
            ORDER BY added_at DESC, id DESC LIMIT 200
            """
        let match = try #require(LibraryStore.ftsQuery("kind3 kind13"))
        try queue.read { db in
            let plan = try Row.fetchAll(db, sql: "EXPLAIN QUERY PLAN " + sql, arguments: [match])
                .map { $0["detail"] as String }
            print("v8_tag_search plan:", plan)
            #expect(plan.contains { $0.contains("VIRTUAL TABLE INDEX") })
            #expect(!plan.contains { $0.hasPrefix("SCAN items") })
        }
        var found = 0
        let search = try clock.measure {
            found = try queue.read { db in try String.fetchAll(db, sql: sql, arguments: [match]) }
                .count
        }
        #expect(found == 200)
        let total = try queue.read { db in
            try Int.fetchOne(
                db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH ?",
                arguments: [match])
        }
        #expect(total == 5000)
        let rename = try clock.measure {
            try queue.write { db in
                try db.execute(sql: "UPDATE tags SET name = 'renamed' WHERE id = 'tag_3'")
            }
        }
        let after = try queue.read { db in
            try Int.fetchOne(
                db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH 'renamed'")
        }
        #expect(after == 5000)
        // One tag on every item: renaming it rewrites all 50,000 rows of the index.
        try queue.write { db in
            try db.execute(
                sql: """
                    INSERT INTO tags (id, name, created_at, rev) VALUES ('tag_all', 'everywhere', 0, 1);
                    INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    SELECT id, 'tag_all', 'user', 0, 1 FROM items;
                    """)
        }
        let renameAll = try clock.measure {
            try queue.write { db in
                try db.execute(sql: "UPDATE tags SET name = 'anywhere' WHERE id = 'tag_all'")
            }
        }
        let (renamedAll, oldName) = try queue.read { db in
            (
                try Int.fetchOne(
                    db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH 'anywhere'"),
                try Int.fetchOne(
                    db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH 'everywhere'"
                )
            )
        }
        #expect(renamedAll == 50000)
        #expect(oldName == 0)
        print(
            "v8_tag_search 50,000 items: fill \(fill), search \(search), rename \(rename),",
            "rename on every item \(renameAll)")
        #expect(search < .seconds(1))
        #expect(rename < .seconds(10))
        #expect(renameAll < .seconds(30))
    }
}
