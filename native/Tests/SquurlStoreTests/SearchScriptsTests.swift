import Foundation
import GRDB
import Testing

@testable import SquurlStore

/// v14_search_scripts and the `squurl` tokenizer (contract 0.21.0): words are found in every
/// script, the index of an older library is rebuilt whole or not at all, and every connection
/// that checks a library can read the index.
@Suite struct SearchScriptsTests {
    private let notes = [
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A": "新東京タワー",
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4B": "ภาษาไทย",
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4C": "أَحْمَد Ёжик",
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4D": "Café Crème",
        "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E": "東京、大阪",
    ]

    /// A library as the build before this one left it: the index built by `unicode61`, the
    /// migration not applied, and notes in several scripts.
    private func olderLibrary(_ dir: TempDir) throws {
        try makeStore(dir).close()
        let path = dir.libraryURL.appending(path: "squurl.db").path
        let queue = try DatabaseQueue(path: path, configuration: .searchWords)
        try queue.write { db in
            for trigger in [
                "item_tags_insert", "item_tags_delete", "item_tags_update", "tags_rename_search",
            ] {
                try db.execute(sql: "DROP TRIGGER \(trigger)")
            }
            try Schema.buildItemSearch(db, tokenizer: "unicode61 remove_diacritics 2")
            try db.execute(
                sql: "DELETE FROM grdb_migrations WHERE identifier = 'v14_search_scripts'")
            for (id, note) in notes {
                try db.execute(
                    sql: """
                        INSERT INTO items (id, kind, note, added_at, updated_at, rev)
                        VALUES (?, 'note', ?, 0, 0, 1)
                        """, arguments: [id, note])
            }
        }
        try queue.close()
    }

    private func found(_ store: LibraryStore, _ text: String) async throws -> [String] {
        try await store.queryLayout(ItemFilter(text: text)).rows.map(\.id.rawValue).sorted()
    }

    @Test func migrationIndexesEveryScript() async throws {
        let dir = try TempDir()
        try olderLibrary(dir)
        let store = try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        #expect(try store.snapshots().map(\.reason) == [.premigration])
        let tokenizer = try await store.pool.read { db in
            try String.fetchOne(db, sql: "SELECT sql FROM sqlite_master WHERE name = 'item_search'")
        }
        #expect(tokenizer?.contains("tokenize = 'squurl'") == true)
        #expect(try await found(store, "タワー") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"])
        #expect(try await found(store, "ไทย") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4B"])
        #expect(try await found(store, "احمد ежик") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4C"])
        #expect(try await found(store, "creme") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4D"])
        #expect(try await found(store, "京タ") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4A"])
        #expect(try await found(store, "東タ").isEmpty)
        // A separator in the item does not part two such characters.
        #expect(try await found(store, "京大") == ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"])
        #expect(try await found(store, "大東").isEmpty)
        // The triggers the migration left keep the index in step.
        try await store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET note = 'ไทย' WHERE id = 'itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4D'")
        }
        #expect(try await found(store, "ไทย").count == 2)
        // The library checks whole on the pool and on a copy opened on its own.
        let check = try await store.pool.read { db in
            try String.fetchAll(db, sql: "PRAGMA quick_check")
        }
        #expect(check == ["ok"])
        let copy = try store.snapshot()
        #expect(LibraryStore.snapshotPassesCheck(copy))
        try store.close()
    }

    /// A rebuild that fails part-way (here: a connection without the tokenizer, so creating the
    /// new table fails after the old one was dropped) leaves the database as it was.
    @Test func aFailedRebuildChangesNothing() throws {
        let dir = try TempDir()
        try olderLibrary(dir)
        let path = dir.libraryURL.appending(path: "squurl.db").path
        let queue = try DatabaseQueue(path: path)
        #expect(throws: DatabaseError.self) { try Schema.migrator().migrate(queue) }
        try queue.read { db in
            #expect(try !Schema.migrator().appliedIdentifiers(db).contains("v14_search_scripts"))
            let sql = try String.fetchOne(
                db, sql: "SELECT sql FROM sqlite_master WHERE name = 'item_search'")
            #expect(sql?.contains("unicode61") == true)
            #expect(try Int.fetchOne(db, sql: "SELECT count(*) FROM item_search") == notes.count)
            let triggers = try Int.fetchOne(
                db,
                sql:
                    "SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%item_search%'"
            )
            #expect(triggers == 10)
            #expect(try String.fetchAll(db, sql: "PRAGMA quick_check") == ["ok"])
        }
        try queue.close()
    }

    /// Without the tokenizer a connection cannot search a library built with it (why every
    /// opening registers it; plain SQLite 3.51 also fails `PRAGMA quick_check` without it, with
    /// "SQL logic error"); with it, the library checks whole.
    @Test func aConnectionNeedsTheTokenizer() throws {
        let dir = try TempDir()
        try makeStore(dir).close()
        let path = dir.libraryURL.appending(path: "squurl.db").path
        let bare = try DatabaseQueue(path: path)
        #expect(throws: DatabaseError.self) {
            try bare.read { db in
                try Int.fetchOne(
                    db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH 'a'")
            }
        }
        try bare.close()
        let registered = try DatabaseQueue(path: path, configuration: .searchWords)
        #expect(
            try registered.read { db in try String.fetchAll(db, sql: "PRAGMA quick_check") } == [
                "ok"
            ])
        try registered.close()
    }

    /// The rule's edges, through the C function itself.
    @Test func edgesOfTheTokenizer() {
        let words = { (text: String) in SearchWords.words(text).map(\.text) }
        #expect(words("") == [])
        #expect(words("\u{301}abc") == ["abc"])  // A mark at the start of a text.
        #expect(words("\u{301} \u{E48} \u{640}") == [])  // Lone marks and a lone tatweel.
        #expect(words("𠀋𠀌 a😀b") == ["𠀋", "𠀌", "a", "b"])  // Surrogate pairs.
        #expect(words("ΚΑΦΕΣ ǣ ǿ İ") == ["καφεσ", "æ", "ø", "i"])
        #expect(words("كتـاب नमस्ते") == ["كتاب", "नमस्ते"])
        #expect(words("ｶﾞ１") == ["ガ", "1"])
        let long = String(repeating: "あ", count: 500)
        let read = SearchWords.words(long)
        #expect(read.count == 500 && read.dropFirst().allSatisfy(\.joined) && !read[0].joined)
        #expect(words(String(repeating: "é", count: 500)) == [String(repeating: "e", count: 500)])
        #expect(SearchWords.phrases("東京、大阪 東京") == ["東 京", "大 阪"])
    }
}
